<?php
declare(strict_types=1);
// Only webhook entry point calls this file, with an authenticated update.
require_once __DIR__.'/support-stars-storage.php';

const STARS_INVOICE_TTL = 86400;
const STARS_INVOICE_WINDOW = 60;
const STARS_INVOICE_LIMIT = 5;
const STARS_TICKET_WINDOW = 300;
const STARS_TICKET_LIMIT = 3;
const STARS_CUSTOM_AMOUNT_TTL = 900;

final class StarsInvoiceAmountRejected extends RuntimeException {}
function stars_parse_amount(string $input): ?int {
    if (!preg_match('/\A[0-9]+\z/',$input)) return null;
    $value=ltrim($input,'0');
    $max=(string)PHP_INT_MAX;
    if ($value===''||strlen($value)>strlen($max)||
        (strlen($value)===strlen($max)&&strcmp($value,$max)>0)) return null;
    return (int)$value;
}
function stars_api(string $token, string $method, array $params, ?string $diagnostics=null): void {
    $curl = curl_init('https://api.telegram.org/bot'.$token.'/'.$method);
    curl_setopt_array($curl, [CURLOPT_POST=>true, CURLOPT_RETURNTRANSFER=>true,
        CURLOPT_POSTFIELDS=>json_encode($params,JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
        CURLOPT_HTTPHEADER=>['Content-Type: application/json'], CURLOPT_FOLLOWLOCATION=>false,
        CURLOPT_IPRESOLVE=>CURL_IPRESOLVE_V4,CURLOPT_CONNECTTIMEOUT_MS=>2300,CURLOPT_TIMEOUT_MS=>6200]);
    $body = curl_exec($curl);
    $errno=curl_errno($curl);
    $http=(int)curl_getinfo($curl,CURLINFO_RESPONSE_CODE);
    curl_close($curl);
    $response = is_string($body)?json_decode($body,true):null;
    if (($response['ok']??false)!==true) {
        if ($diagnostics!==null) @file_put_contents($diagnostics,json_encode([
            'method'=>$method,'errno'=>$errno,'http'=>$http,'api_code'=>(int)($response['error_code']??0),
            'kind'=>is_string($response['description']??null)&&preg_match('/(?:chat not found|invoice|currency|price|timeout|bot was blocked)/i',$response['description'],$m)?strtolower($m[0]):null
        ]),LOCK_EX);
        if ($method==='sendInvoice' && $http===400 && is_string($response['description']??null) &&
            preg_match('/(?:invalid\s+prices|amount|price|STARS_INVOICE_INVALID)/i',$response['description'])) {
            throw new StarsInvoiceAmountRejected('Telegram rejected this invoice amount');
        }
        throw new RuntimeException('Telegram method failed');
    }
}
function stars_payment_matches(array $payment): bool {
    $n=$payment['total_amount']??null;
    return ($payment['currency']??null)==='XTR' && is_int($n) && $n>=1 &&
        is_string($payment['invoice_payload']??null) &&
        preg_match('/\Asupport:[a-f0-9]{48}\z/',$payment['invoice_payload'])===1;
}
function stars_chat_keyboard(bool $donations): array {
    $rows=$donations
        ? [[['text'=>'100 ⭐'],['text'=>'250 ⭐']],[['text'=>'500 ⭐'],['text'=>'1 000 ⭐']],
           [['text'=>'Своя сумма']],[['text'=>'Назад'],['text'=>'Помощь с оплатой']]]
        : [[['text'=>'Открыть HIStory','web_app'=>['url'=>'https://historyflota.dpdns.org/']]],
           [['text'=>'Поддержать проект'],['text'=>'Помощь с оплатой']]];
    return ['keyboard'=>$rows,'resize_keyboard'=>true,'is_persistent'=>true,
        'input_field_placeholder'=>$donations?'Выбери сумму или напиши /donate 7':'Выбери действие'];
}
function stars_chat_amount(string $input): ?int {
    $input=trim($input);
    if(preg_match('/\A[0-9]{1,3}(?:[ \x{00a0}\x{202f}][0-9]{3})+\z/u',$input)){
        $input=preg_replace('/[ \x{00a0}\x{202f}]/u','',$input);
    }
    return stars_parse_amount($input);
}
function stars_handle(array $update, PDO $db, array $config, callable $api): void {
    $store = new StarsStorage($db);
    $clock=static fn():int=>time();
    $q=$update['pre_checkout_query']??null;
    if (is_array($q)) {
        $qid=$q['id']??null;
        $uid=$q['from']['id']??null;
        if(!is_string($qid)||$qid===''||!is_int($uid)) return;
        $ok=false;
        if (stars_payment_matches($q)) {
            $ok=$store->reserveCheckout($q['invoice_payload'],$uid,$q['total_amount'],$qid,STARS_INVOICE_TTL,$clock);
        }
        $reply=['pre_checkout_query_id'=>$qid,'ok'=>$ok];
        if(!$ok) $reply['error_message']='Этот счёт недоступен. Создайте новый через кнопку поддержки.';
        $api('answerPreCheckoutQuery',$reply);
        return;
    }
    $m=$update['message']??[];
    $uid=$m['from']['id']??null;
    if(!is_int($uid)||$uid<1||($m['chat']['type']??'')!=='private'||($m['chat']['id']??null)!==$uid||
        ($m['from']['is_bot']??false)) return;
    $p=$m['successful_payment']??null;
    if(is_array($p)){
        $charge=$p['telegram_payment_charge_id']??null;
        if(!stars_payment_matches($p)||!is_string($charge)||strlen($charge)<1||strlen($charge)>256) return;
        $paid=$store->recordPayment($p['invoice_payload'],$uid,$p['total_amount'],$charge,$clock);
        if($paid){
            try{$api('sendMessage',['chat_id'=>$uid,'text'=>'Спасибо за поддержку HIStory! Звёзды получены.']);}
            catch(Throwable){error_log('HIStory support: receipt message not delivered');}
        }
        return;
    }
    $txt=$m['text']??'';
    if(!is_string($txt))return;
    $txt=trim($txt);
    if ($txt==='Помощь с оплатой'||preg_match('/\A\/paysupport(?:@history_three_years_bot)?\z/i',$txt)) {
        $store->clearCustomAmount($uid);
        $api('sendMessage',['chat_id'=>$uid,'text'=>"Помощь с оплатой HIStory: напиши /support и свой вопрос одним сообщением.
".
            "Пример: /support Звёзды списались, а подтверждения нет.
".
            "Сообщение получит команда HIStory. Не указывай пароли, коды или данные карты."]);
        return;
    }
    $admin=$config['support_admin_id']??null;
    if (is_int($admin)&&$admin>0&&preg_match('/\A\/support(?:@history_three_years_bot)?\s+(.+)\z/isu',$txt,$mSupport)) {
        $body=trim($mSupport[1]);
        if($body===''||strlen($body)>1600){
            $api('sendMessage',['chat_id'=>$uid,'text'=>'Сократи вопрос и отправь его снова через /support.']);
            return;
        }
        if(!is_int($update['update_id']??null))return;
        $ticket=$store->createTicket($uid,$update['update_id'],STARS_TICKET_WINDOW,STARS_TICKET_LIMIT,
            $clock,static fn():string=>bin2hex(random_bytes(6)));
        if(!$ticket)return;
        $api('sendMessage',['chat_id'=>$admin,'text'=>"HIStory · Обращение $ticket
".$body."

Ответить: /answer $ticket текст",
            'link_preview_options'=>['is_disabled'=>true]]);
        $api('sendMessage',['chat_id'=>$uid,'text'=>"Обращение $ticket передано команде HIStory. Ответ придёт сюда."]);
        return;
    }
    if ($uid===$admin && preg_match('/\A\/answer(?:@history_three_years_bot)? ([a-f0-9]{12})\s+(.+)\z/isu',$txt,$mAnswer)) {
        $answer=trim($mAnswer[2]);
        $receiver=$store->ticketRecipient($mAnswer[1]);
        if($receiver!==null&&$answer!==''&&strlen($answer)<=1600){
            $api('sendMessage',['chat_id'=>$receiver,'text'=>"Ответ команды HIStory · {$mAnswer[1]}
".$answer,
                'link_preview_options'=>['is_disabled'=>true]]);
            $api('sendMessage',['chat_id'=>$admin,'text'=>'Ответ отправлен от имени бота.']);
        }
        return;
    }
    if($txt==='Назад'||preg_match('/\A\/(?:start|open|help|menu)(?:@history_three_years_bot)?\z/i',$txt)){
        $store->clearCustomAmount($uid);
        $api('sendMessage',['chat_id'=>$uid,'text'=>"Это HIStory. Открой читалку или поддержи проект прямо здесь.\n".
            "Команды: /open — читать, /donate — поддержать, /paysupport — помощь с оплатой.",
            'reply_markup'=>stars_chat_keyboard(false)]);
        return;
    }
    $donateMenu=$txt==='Поддержать проект'||preg_match('/\A\/donate(?:@history_three_years_bot)?\z/i',$txt);
    $askCustom=$txt==='Своя сумма';
    if($donateMenu||$askCustom){
        if(!($config['accept_new']??false)){
            $api('sendMessage',['chat_id'=>$uid,'text'=>'Поддержка сейчас недоступна. Чтение работает как обычно.']);
            return;
        }
        $store->pruneCustomAmounts($clock());
        if($askCustom){
            $store->rememberCustomAmount($uid,$clock()+STARS_CUSTOM_AMOUNT_TTL);
            $prompt='Напиши, сколько звёзд хочешь отправить. Например, 7 или 99 000. Списание только после отдельного подтверждения в Telegram.';
        }else{
            $store->clearCustomAmount($uid);
            $prompt="Выбери готовую сумму или нажми «Своя сумма». Можно сразу написать /donate 7.\n".
                'Это добровольная поддержка, а не покупка главы.';
        }
        $api('sendMessage',['chat_id'=>$uid,'text'=>$prompt,'reply_markup'=>stars_chat_keyboard(true)]);
        return;
    }
    if(!($config['accept_new']??false))return;
    $presets=['100 ⭐'=>'100','250 ⭐'=>'250','500 ⭐'=>'500','1 000 ⭐'=>'1000'];
    $input=$presets[$txt]??null;
    if($input===null&&preg_match('/\A\/start(?:@history_three_years_bot)? support_([^\s]{1,48})\z/i',$txt,$match))$input=$match[1];
    if($input===null&&preg_match('/\A\/donate(?:@history_three_years_bot)?\s+([^\r\n]{1,64})\z/iu',$txt,$match))$input=$match[1];
    if($input===null&&!str_starts_with($txt,'/')&&
        $store->hasCustomAmount($uid,$clock()))$input=$txt;
    if($input===null)return;
    $amount=stars_chat_amount($input);
    if($amount===null){
        $api('sendMessage',['chat_id'=>$uid,'text'=>'Введи целое число от 1 ⭐. Например, 7. Звёзды пока не списаны.']);
        return;
    }
    if(!is_int($update['update_id']??null))return;
    $store->clearCustomAmount($uid);
    $id=$store->createInvoice($uid,$amount,$update['update_id'],STARS_INVOICE_TTL,STARS_INVOICE_WINDOW,STARS_INVOICE_LIMIT,
        $clock,static fn():string=>'support:'.bin2hex(random_bytes(24)));
    if(!$id)return;
    try {
        $api('sendInvoice',['chat_id'=>$uid,'title'=>'Поддержка HIStory',
            'description'=>'Добровольная поддержка проекта. Доступ к главам не меняется.','payload'=>$id,'currency'=>'XTR',
            'provider_token'=>'','prices'=>[['label'=>'Поддержка HIStory','amount'=>$amount]],'start_parameter'=>'support_'.$amount]);
    } catch (StarsInvoiceAmountRejected) {
        $api('sendMessage',['chat_id'=>$uid,'text'=>'Telegram не принял эту сумму для одного счёта. Выбери другую сумму через /donate. Звёзды не списаны.']);
    }
}
