<?php
declare(strict_types=1);
require_once __DIR__.'/editorial-repository.php';
require_once __DIR__.'/editorial-publication-bot.php';

function editorial_questions(): array {
    return [
        'Какой сценой ты хочешь открыть вторую главу? Где и когда это происходит, кто рядом, что читатель должен почувствовать?',
        'Какие события обязательно должны войти во вторую главу и в каком порядке они происходят?',
        'Какой момент в этой главе для тебя главный? Какие слова или детали важно сохранить дословно?',
        'Что нужно сверить перед иллюстрированием: места, форму, технику, имена? Есть ли детали, которые нельзя публиковать?',
        'На какой сцене или мысли лучше закончить главу? Что должно остаться у читателя после финала?',
    ];
}
// Keep the established entry point and the SQL helper used by existing fixtures.
function editorial_db(string $path):PDO {return HistoryEditorialRepository::connect($path);}
function editorial_query(PDO $db,string $sql,array $args=[]):PDOStatement {return HistoryEditorialRepository::query($db,$sql,$args);}

function editorial_call(string $token,string $method,array $params=[]):array|bool {
    $ch=curl_init('https://api.telegram.org/bot'.$token.'/'.$method);
    $document=$method==='sendDocument'?($params['publication_document']??null):null;
    $fields=null;
    if(is_array($document)){
        unset($params['publication_document']);
        foreach($params as $key=>$value)$params[$key]=is_bool($value)?($value?'true':'false'):(string)$value;
        $params['document']=new CURLStringFile($document['bytes'],$document['filename'],$document['mime']);
        $fields=$params;
    }
    curl_setopt_array($ch,[CURLOPT_IPRESOLVE=>CURL_IPRESOLVE_V4,CURLOPT_POST=>true,
        CURLOPT_HTTPHEADER=>$fields===null?['Content-Type: application/json']:[],
        CURLOPT_POSTFIELDS=>$fields??json_encode($params?:new stdClass(),JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE),
        CURLOPT_RETURNTRANSFER=>true,CURLOPT_FOLLOWLOCATION=>false,CURLOPT_CONNECTTIMEOUT_MS=>2000,CURLOPT_TIMEOUT_MS=>$fields===null?5000:12000]);
    $raw=curl_exec($ch);
    curl_close($ch);
    $response=is_string($raw)?json_decode($raw,true):null;
    if(($response['ok']??false)!==true)throw new RuntimeException('Telegram method failed');
    return $response['result'];
}
function editorial_bank(PDO|HistoryEditorialRepository $storage):array {
    $repo=$storage instanceof PDO?new HistoryEditorialRepository($storage):$storage;
    return $repo->questions()?:editorial_questions();
}
function editorial_prompt(array $q,int $step):string {
    return isset($q[$step-1])?"Вопрос $step из ".count($q).":\n".$q[$step-1].(count($q)>24?"\n\nНе помнишь? /skip":"")
        :'Спасибо! Ответы сохранены и доступны редактору. Они не публикуются.';
}
function editorial_welcome(array $q):string {
    return "Это закрытая анкета по второй главе HIStory. Ответы видит редактор, они не публикуются. Присылать весь текст главы не обязательно.\n\n".editorial_prompt($q,1);
}
function editorial_save_questions(PDO|HistoryEditorialRepository $storage,array $new):string {
    $repo=$storage instanceof PDO?new HistoryEditorialRepository($storage):$storage;
    return $repo->atomic(function()use($repo,$new){
        $old=editorial_bank($repo);
        if($old===$new||array_slice($old,-count($new))===$new)return 'Этот набор уже сохранён.';
        $active=$repo->user('author')!==null;
        $next=$active?array_merge($old,$new):$new;
        if(count($next)>120)return 'Не сохранено: в анкете может быть не более 120 вопросов.';
        $repo->replaceQuestions($next);
        return $active?'Добавил вопросов: '.count($new).'. Предыдущие вопросы и ответы сохранены.':'Сохранил вопросов: '.count($next).'.';
    });
}
function editorial_remove_author(PDO|HistoryEditorialRepository $storage,int $updateId):?string {
    $repo=$storage instanceof PDO?new HistoryEditorialRepository($storage):$storage;
    return $repo->atomic(function()use($repo,$updateId){
        if(!$repo->markUpdate($updateId))return null;
        $repo->clearInvite();
        if(!$repo->removeRole('author'))return 'Активного автора нет. Старые приглашения недействительны.';
        $archived=$repo->archiveCurrentAnswers(editorial_bank($repo));
        return 'Доступ предыдущего автора отключён. Старые приглашения недействительны.'.($archived?' Его ответы сохранены: /archive.':' Сохранённых ответов не было.');
    });
}
function editorial_handle(PDO $db,array $cfg,array $update,callable $send,?callable $publicationFactory=null,?callable $readPublicationUpload=null,?callable $issueAdminCode=null):void {
    $m=$update['message']??[];
    $uid=$m['from']['id']??null;
    if(!is_int($uid)||$uid<1||($m['chat']['type']??'')!=='private'||($m['chat']['id']??null)!==$uid||($m['from']['is_bot']??false))return;
    if(!is_int($update['update_id']??null))return;
    $txt=is_string($m['text']??null)?trim($m['text']):'';
    $txt=preg_replace('/\A(\/[a-z_]+)@history_editorial_bot(?=\s|\z)/i','$1',$txt);
    $notice=static function(int $recipient,string $text,bool $protect=false)use($send):void{
        $send('sendMessage',['chat_id'=>$recipient,'text'=>$text,'protect_content'=>$protect,
            'link_preview_options'=>['is_disabled'=>true]]);
    };
    $repo=new HistoryEditorialRepository($db);
    $role=$repo->role($uid);
    if(preg_match('/\A\/start admin_([a-f0-9]{48})\z/',$txt,$login)){
        if(!in_array($role,['owner','author'],true)||$issueAdminCode===null)return;
        $code=$issueAdminCode($uid,$role,$login[1]);
        $notice($uid,$code===null
            ?'Запрос на вход не найден или истёк. Начни заново со страницы редакции HIStory.'
            :"Код входа в редакцию HIStory: ".$code."\n\nВведи его только в той вкладке HIStory, где ты сам начал вход. Никому не пересылай код. Если вход не запрашивал, ничего не делай.",true);
        return;
    }
    $questions=editorial_bank($repo);
    $owner=$repo->user('owner');
    if(!$role&&preg_match('/\A\/start (owner|author)_([A-Za-z0-9_-]{32})\z/',$txt,$key)){
        $claimed=$repo->atomic(function()use($repo,$cfg,$uid,$key){
            $which=$key[1];
            if($repo->user($which)!==null)return false;
            $digest=hash('sha256',$key[2]);
            if($which==='owner'){
                if(!hash_equals($cfg['owner_digest'],$digest))return false;
            }else{
                $invite=$repo->invite();
                if(!$invite||(int)$invite['expires']<=time()||!hash_equals($invite['digest'],$digest))return false;
                $repo->clearInvite();
            }
            $repo->addRole($which,$uid);
            return $which;
        });
        if($claimed==='owner'){
            $notice($uid,"Ты подключён как редактор HIStory.\n/invite — одноразовая ссылка для автора\n/answers — ответы автора\n/questions — список вопросов\n/preview — как выглядит первое сообщение автора".($publicationFactory===null?'':"\n/publishing — публикация глав"));
        }elseif($claimed==='author'){
            $notice($uid,editorial_welcome($questions),true);
        }else $notice($uid,'Ссылка недействительна или уже использована. Попроси редактора прислать новую.');
        return;
    }
    if($role==='owner'){
        $caption=$m['caption']??null;
        $publicationText=isset($m['document'])&&is_string($caption)?trim($caption):$txt;
        $publicationText=preg_replace('/\A(\/[a-z_]+)@history_editorial_bot(?=\s|\z)/i','$1',$publicationText);
        if(editorial_publication_handle($repo,$uid,$update['update_id'],$publicationText,$m['document']??null,$send,$publicationFactory,$readPublicationUpload))return;
        if($txt==='/removeauthor'){
            $result=editorial_remove_author($repo,$update['update_id']);
            if($result!==null)$notice($uid,$result,true);
        }elseif($txt==='/authorstatus'){
            $author=$repo->user('author')!==null;
            $invite=(int)($repo->invite()['expires']??0)>time();
            $notice($uid,($author?'Автор подключён.':'Активного автора нет.').($invite?' Есть действующее приглашение.':' Активных приглашений нет.'),true);
        }elseif(preg_match('/\A\/archive(?: ([1-9][0-9]{0,5})(?: ([1-9][0-9]?))?)?\z/',$txt,$match)){
            $batch=(int)($match[1]??$repo->latestBatch());
            $page=(int)($match[2]??1);
            $cnt=$repo->archiveCount($batch);
            if(!$cnt){$notice($uid,'Сохранённых ответов в архиве нет.',true);return;}
            $rows=$repo->archive($batch,$page);
            $notice($uid,"Архив $batch: записей $cnt. Страница $page. Другие страницы: /archive $batch 2",true);
            foreach($rows as $row)$notice($uid,$row['step'].'. '.$row['question']."\n\n".($row['body']===''?'Пропущен.':'Ответ: '.$row['body']),true);
        }elseif($txt==='/invite'){
            $author=$repo->user('author')!==null;
            if($author){$notice($uid,'Автор уже подключён. Его ответы: /answers.');return;}
            $key=rtrim(strtr(base64_encode(random_bytes(24)),'+/','-_'),'=');
            $repo->saveInvite(hash('sha256',$key),time()+86400);
            $notice($uid,"Личная ссылка для автора второй главы. Одноразовая, действует 24 часа. Перешли её только автору.\n".
                'https://t.me/history_editorial_bot?start=author_'.$key);
        }elseif($txt==='/preview'){
            $notice($uid,editorial_welcome($questions),true);
        }elseif(preg_match('/\A\/setquestions(?:\s|\z)/u',$txt)){
            $lines=explode("\n",$txt);
            array_shift($lines);
            $new=array_values(array_filter(array_map('trim',$lines),static fn($q)=>$q!==''));
            if(!$new||count($new)>30||array_filter($new,static fn($q)=>strlen($q)>800)){
                $notice($uid,"Пришли одним сообщением: /setquestions на первой строке, до 30 коротких вопросов ниже, по одному на строку.",true);
                return;
            }
            $notice($uid,editorial_save_questions($repo,$new)."\n/preview — первое сообщение, /questions — все вопросы.",true);
        }elseif(preg_match('/\A\/answers(?: ([1-9][0-9]?))?\z/',$txt,$pageMatch)){
            $page=(int)($pageMatch[1]??1);
            $answered=$repo->answerCount(false);
            $skipped=$repo->answerCount(true);
            $rows=$repo->answers($page);
            $summary='Ответы: '.$answered.' из '.count($questions).'.'.($skipped?" Пропущено: $skipped.":'');
            if($answered+$skipped>10)$summary.=" Страница $page. Другие страницы: /answers 2, /answers 3 и т. д.";
            $notice($uid,$summary,true);
            foreach($rows as $row)$notice($uid,editorial_prompt($questions,(int)$row['step']).($row['body']===''?"\n\nПропущен.":"\n\nОтвет: ".$row['body']),true);
        }elseif(preg_match('/\A\/questions(?: ([1-9][0-9]?))?\z/',$txt,$pageMatch)){
            $list=[];
            $page=(int)($pageMatch[1]??1);
            $offset=($page-1)*20;
            if(count($questions)>24)$list[]='Всего '.count($questions).' вопросов. Страница '.$page.' из '.(int)ceil(count($questions)/20).'. Другие страницы: /questions 2, /questions 3 и т. д.';
            $shown=count($questions)>24?array_slice($questions,$offset,20,true):$questions;
            foreach($shown as $i=>$q){
                $line=($i+1).'. '.$q;
                if(strlen(implode("\n\n",$list))+strlen($line)>3500){
                    $notice($uid,implode("\n\n",$list),true);
                    $list=[];
                }
                $list[]=$line;
            }
            if($list)$notice($uid,implode("\n\n",$list),true);
        }else $notice($uid,"Редакция HIStory\n/invite — пригласить автора\n/answers — посмотреть ответы\n/questions — список вопросов\n/preview — как выглядит первое сообщение автора".($publicationFactory===null?'':"\n/publishing — публикация глав"));
        return;
    }
    if($role!=='author'){
        if(str_starts_with($txt,'/start'))$notice($uid,'Это закрытый редакторский бот HIStory. Для анкеты нужна личная ссылка от редактора.');
        return;
    }
    $step=$repo->nextAnswerStep();
    if($txt==='/start'||$txt==='/question'||str_starts_with($txt,'/start ')){
        $notice($uid,editorial_prompt($questions,$step),true);return;
    }
    if(!isset($questions[$step-1])){
        $notice($uid,'Анкета уже заполнена. Спасибо!',true);return;
    }
    $skip=$txt==='/skip';
    if(!$skip&&($txt===''||str_starts_with($txt,'/')||strlen($txt)>3000)){
        $notice($uid,'Пришли ответ на текущий вопрос одним коротким текстовым сообщением. /question покажет вопрос снова.',true);return;
    }
    $next=$repo->atomic(function()use($repo,$txt,$update,$questions,$skip,$uid){
        if($repo->role($uid)!=='author'||!$repo->markUpdate($update['update_id']))return null;
        $step=$repo->nextAnswerStep();
        if(!isset($questions[$step-1]))return null;
        $repo->addAnswer($step,$skip?'':$txt,time());
        return $step+1;
    });
    if(!$next)return;
    $notice($uid,($skip?"Вопрос пропущен.":"Ответ записан.")."\n\n".editorial_prompt($questions,$next),true);
    if($owner&&!isset($questions[$next-1])){
        try{$notice((int)$owner,'Автор завершил анкету по второй главе. Посмотреть: /answers.',true);}
        catch(Throwable){error_log('HIStory editorial: completion notice not delivered');}
    }
}
