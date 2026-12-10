<?php
declare(strict_types=1);
require __DIR__.'/../../support-stars-core.php';
function need(bool $condition, string $msg):void {if(!$condition) throw new RuntimeException($msg);}
$db = stars_db(':memory:');
$config = ['accept_new'=>true,'support_admin_id'=>999];
$calls=[];
$api=function($method,$payload)use(&$calls){$calls[]=[$method,$payload];};
$msg=['from'=>['id'=>201],'chat'=>['id'=>201,'type'=>'private']];
$start=['update_id'=>1,'message'=>$msg+['text'=>'/start support_100']];
stars_handle($start,$db,$config,$api);
stars_handle($start,$db,$config,$api);
need(count($calls)===1 && $calls[0][0]==='sendInvoice','one invoice');
$invoice=$calls[0][1];
need($invoice['currency']==='XTR'&&$invoice['prices'][0]['amount']===100,'currency and minimum');
stars_handle(['update_id'=>2,'message'=>$msg+['text'=>'/start support_99000']],$db,$config,$api);
need($calls[1][1]['prices'][0]['amount']===99000,'custom large amount');
stars_handle(['update_id'=>3,'message'=>$msg+['text'=>'/start support_0']],$db,$config,$api);
need($calls[2][0]!=='sendInvoice','reject outside range');
$p=['currency'=>'XTR','invoice_payload'=>$invoice['payload'],'total_amount'=>100];
$bad=['id'=>'invalid','from'=>['id'=>202]]+$p;
stars_handle(['pre_checkout_query'=>$bad],$db,$config,$api);
need($calls[3][1]['ok']===false,'wrong buyer refused');
$good=['id'=>'correct','from'=>['id'=>201]]+$p;
stars_handle(['pre_checkout_query'=>$good],$db,$config,$api);
need($calls[4][1]['ok']===true,'approve correct purchase');
need($db->query('SELECT COUNT(*) FROM donations WHERE paid IS NOT NULL')->fetchColumn()===0,'not paid at checkout');
$payment=['message'=>$msg+['successful_payment'=>$p+['telegram_payment_charge_id'=>'fixture']]];
stars_handle($payment,$db,$config,$api);
stars_handle($payment,$db,$config,$api);
need($db->query('SELECT COUNT(*) FROM donations WHERE paid IS NOT NULL')->fetchColumn()===1,'record once');
need(count($calls)===6&&$calls[5][0]==='sendMessage','one thank you');
stars_handle(['message'=>$msg+['text'=>'/paysupport']],$db,$config,$api);
need(str_contains($calls[6][1]['text'],'/support')&&!str_contains($calls[6][1]['text'],'https://t.me/'),'private support');
stars_handle(['update_id'=>4,'message'=>$msg+['text'=>'/support Вопрос об оплате']],$db,$config,$api);
need($calls[7][1]['chat_id']===999&&$calls[8][1]['chat_id']===201,'relay and acknowledge');
$id=$db->query('SELECT id FROM support_tickets')->fetchColumn();
stars_handle(['message'=>$msg+['text'=>'/answer '.$id.' Не админ']],$db,$config,$api);
need(count($calls)===9,'only owner can reply');
$admin=['from'=>['id'=>999],'chat'=>['id'=>999,'type'=>'private']];
stars_handle(['message'=>$admin+['text'=>'/answer '.$id.' Ответ']],$db,$config,$api);
need($calls[9][1]['chat_id']===201 && str_contains($calls[9][1]['text'],'Ответ'),'answer through the bot');
foreach (['1'=>1,'6'=>6,'7'=>7,'00137'=>137,'99000'=>99000] as $input=>$result) {
    need(stars_parse_amount((string)$input)===$result,'exact custom amount');
}
foreach (['0','-1','1.5','9223372036854775808'] as $badAmount) {
    need(stars_parse_amount($badAmount)===null,'reject invalid/overflowing amount');
}
foreach ([6,7] as $n) {
    stars_handle(['update_id'=>10+$n,'message'=>$msg+['text'=>'/start support_'.$n]],$db,$config,$api);
    need($calls[array_key_last($calls)][1]['prices'][0]['amount']===$n,'exact small invoice');
}
$rejectAmount=function($method,$payload)use($api){
    if($method==='sendInvoice')throw new StarsInvoiceAmountRejected('fixture');
    $api($method,$payload);
};
stars_handle(['update_id'=>19,'message'=>$msg+['text'=>'/start support_999999']],$db,$config,$rejectAmount);
need(str_contains($calls[array_key_last($calls)][1]['text'],'не принял эту сумму'),'provider rejects without rounding');
echo "PASS Stars minimum/maximum, ownership, checkout, once-only receipt and support\n";

$menuDb=stars_db(':memory:');
$menuCalls=[];
$menuApi=function($method,$payload)use(&$menuCalls){$menuCalls[]=[$method,$payload];};
$simulate=function($id,$text,$as=501,$type='private')use($menuDb,$config,$menuApi){
    stars_handle(['update_id'=>$id,'message'=>['from'=>['id'=>$as],'chat'=>['id'=>$as,'type'=>$type],'text'=>$text]],$menuDb,$config,$menuApi);
};
$simulate(201,'/start');
need($menuCalls[0][1]['reply_markup']['keyboard'][0][0]['web_app']['url']==='https://historyflota.dpdns.org/','open canonical HIStory');
$simulate(202,'/donate');
need($menuCalls[1][1]['reply_markup']['keyboard'][2][0]['text']==='Своя сумма','custom choice present');
$simulate(203,'250 ⭐');
need($menuCalls[2][0]==='sendInvoice'&&$menuCalls[2][1]['prices'][0]['amount']===250,'preset amount');
$simulate(204,'7');
need(count($menuCalls)===3,'no spontaneous invoice from a number');
$simulate(205,'Своя сумма');
$simulate(206,'1.5');
need($menuCalls[4][0]==='sendMessage','no invoice for decimal');
$simulate(207,'99 000');
need($menuCalls[5][0]==='sendInvoice'&&$menuCalls[5][1]['prices'][0]['amount']===99000,'exact grouped custom amount');
$simulate(208,'/donate 7');
need($menuCalls[6][0]==='sendInvoice'&&$menuCalls[6][1]['prices'][0]['amount']===7,'exact command amount');
$simulate(209,'Назад');
need(isset($menuCalls[7][1]['reply_markup']['keyboard'][0][0]['web_app']),'back to home');
$simulate(210,'/donate',501,'group');
need(count($menuCalls)===8,'no automated payment menu in group');
echo "PASS native HIStory start, donate presets, custom and direct commands\n";
