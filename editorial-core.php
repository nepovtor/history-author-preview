<?php
declare(strict_types=1);

function editorial_questions(): array {
    return [
        'Какой сценой ты хочешь открыть вторую главу? Где и когда это происходит, кто рядом, что читатель должен почувствовать?',
        'Какие события обязательно должны войти во вторую главу и в каком порядке они происходят?',
        'Какой момент в этой главе для тебя главный? Какие слова или детали важно сохранить дословно?',
        'Что нужно сверить перед иллюстрированием: места, форму, технику, имена? Есть ли детали, которые нельзя публиковать?',
        'На какой сцене или мысли лучше закончить главу? Что должно остаться у читателя после финала?',
    ];
}
function editorial_db(string $path):PDO {
    $db=new PDO('sqlite:'.$path,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
    $db->exec('PRAGMA busy_timeout=1000');
    $db->exec("CREATE TABLE IF NOT EXISTS editorial_roles (role TEXT PRIMARY KEY, uid INTEGER UNIQUE NOT NULL);
        CREATE TABLE IF NOT EXISTS editorial_invite (singleton INTEGER PRIMARY KEY CHECK(singleton=1), digest TEXT NOT NULL, expires INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS editorial_answers (step INTEGER PRIMARY KEY, body TEXT NOT NULL, received INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS editorial_updates (id INTEGER PRIMARY KEY)");
    return $db;
}
function editorial_query(PDO $db,string $sql,array $args=[]):PDOStatement {
    $q=$db->prepare($sql);
    $q->execute($args);
    return $q;
}
function editorial_atomic(PDO $db, callable $cb):mixed {
    $db->exec('BEGIN IMMEDIATE');
    try {$result=$cb();$db->exec('COMMIT');return $result;}
    catch(Throwable $e){$db->exec('ROLLBACK');throw $e;}
}
function editorial_call(string $token,string $method,array $params=[]):array|bool {
    $ch=curl_init('https://api.telegram.org/bot'.$token.'/'.$method);
    curl_setopt_array($ch,[CURLOPT_IPRESOLVE=>CURL_IPRESOLVE_V4,CURLOPT_POST=>true,
        CURLOPT_HTTPHEADER=>['Content-Type: application/json'],CURLOPT_POSTFIELDS=>json_encode($params?:new stdClass(),JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE),
        CURLOPT_RETURNTRANSFER=>true,CURLOPT_FOLLOWLOCATION=>false,CURLOPT_CONNECTTIMEOUT_MS=>2000,CURLOPT_TIMEOUT_MS=>5000]);
    $raw=curl_exec($ch);
    curl_close($ch);
    $response=is_string($raw)?json_decode($raw,true):null;
    if(($response['ok']??false)!==true)throw new RuntimeException('Telegram method failed');
    return $response['result'];
}
function editorial_prompt(int $step):string {
    $q=editorial_questions();
    return isset($q[$step-1])?"Вопрос $step из ".count($q).":\n".$q[$step-1]
        :'Спасибо! Ответы сохранены и доступны редактору. Они не публикуются.';
}
function editorial_handle(PDO $db,array $cfg,array $update,callable $send):void {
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
    $role=editorial_query($db,'SELECT role FROM editorial_roles WHERE uid=?',[$uid])->fetchColumn();
    $owner=editorial_query($db,"SELECT uid FROM editorial_roles WHERE role='owner'")->fetchColumn();
    if(!$role&&preg_match('/\A\/start (owner|author)_([A-Za-z0-9_-]{32})\z/',$txt,$key)){
        $claimed=editorial_atomic($db,function()use($db,$cfg,$uid,$key){
            $which=$key[1];
            if(editorial_query($db,'SELECT 1 FROM editorial_roles WHERE role=?',[$which])->fetchColumn())return false;
            $digest=hash('sha256',$key[2]);
            if($which==='owner'){
                if(!hash_equals($cfg['owner_digest'],$digest))return false;
            }else{
                $invite=editorial_query($db,'SELECT digest,expires FROM editorial_invite WHERE singleton=1')->fetch(PDO::FETCH_ASSOC);
                if(!$invite||(int)$invite['expires']<=time()||!hash_equals($invite['digest'],$digest))return false;
                editorial_query($db,'DELETE FROM editorial_invite WHERE singleton=1');
            }
            editorial_query($db,'INSERT INTO editorial_roles(role,uid) VALUES(?,?)',[$which,$uid]);
            return $which;
        });
        if($claimed==='owner'){
            $notice($uid,"Ты подключён как редактор HIStory.\n/invite — одноразовая ссылка для автора\n/answers — ответы автора\n/questions — список вопросов");
        }elseif($claimed==='author'){
            $notice($uid,"Это закрытая анкета по второй главе HIStory. Ответы видит редактор, они не публикуются. Присылать весь текст главы не обязательно.\n\n".editorial_prompt(1),true);
        }else $notice($uid,'Ссылка недействительна или уже использована. Попроси редактора прислать новую.');
        return;
    }
    if($role==='owner'){
        if($txt==='/invite'){
            $author=editorial_query($db,"SELECT 1 FROM editorial_roles WHERE role='author'")->fetchColumn();
            if($author){$notice($uid,'Автор уже подключён. Его ответы: /answers.');return;}
            $key=rtrim(strtr(base64_encode(random_bytes(24)),'+/','-_'),'=');
            editorial_query($db,'INSERT INTO editorial_invite(singleton,digest,expires) VALUES(1,?,?)
                ON CONFLICT(singleton) DO UPDATE SET digest=excluded.digest,expires=excluded.expires',[hash('sha256',$key),time()+86400]);
            $notice($uid,"Личная ссылка для автора второй главы. Одноразовая, действует 24 часа. Перешли её только автору.\n".
                'https://t.me/history_editorial_bot?start=author_'.$key);
        }elseif($txt==='/answers'){
            $rows=editorial_query($db,'SELECT step,body FROM editorial_answers ORDER BY step')->fetchAll(PDO::FETCH_ASSOC);
            $notice($uid,'Ответы: '.count($rows).' из '.count(editorial_questions()).'.',true);
            foreach($rows as $row)$notice($uid,editorial_prompt((int)$row['step'])."\n\nОтвет: ".$row['body'],true);
        }elseif($txt==='/questions'){
            $list=[];
            foreach(editorial_questions() as $i=>$q)$list[]=($i+1).'. '.$q;
            $notice($uid,implode("\n\n",$list),true);
        }else $notice($uid,"Редакция HIStory\n/invite — пригласить автора\n/answers — посмотреть ответы\n/questions — список вопросов");
        return;
    }
    if($role!=='author'){
        if(str_starts_with($txt,'/start'))$notice($uid,'Это закрытый редакторский бот HIStory. Для анкеты нужна личная ссылка от редактора.');
        return;
    }
    $step=1+(int)editorial_query($db,'SELECT COALESCE(MAX(step),0) FROM editorial_answers')->fetchColumn();
    if($txt==='/start'||$txt==='/question'||str_starts_with($txt,'/start ')){
        $notice($uid,editorial_prompt($step),true);return;
    }
    if(!isset(editorial_questions()[$step-1])){
        $notice($uid,'Анкета уже заполнена. Спасибо!',true);return;
    }
    if($txt===''||str_starts_with($txt,'/')||strlen($txt)>3000){
        $notice($uid,'Пришли ответ на текущий вопрос одним коротким текстовым сообщением. /question покажет вопрос снова.',true);return;
    }
    $next=editorial_atomic($db,function()use($db,$txt,$update){
        $q=editorial_query($db,'INSERT OR IGNORE INTO editorial_updates(id) VALUES(?)',[$update['update_id']]);
        if(!$q->rowCount())return null;
        $step=1+(int)editorial_query($db,'SELECT COALESCE(MAX(step),0) FROM editorial_answers')->fetchColumn();
        if(!isset(editorial_questions()[$step-1]))return null;
        editorial_query($db,'INSERT INTO editorial_answers(step,body,received) VALUES(?,?,?)',[$step,$txt,time()]);
        return $step+1;
    });
    if(!$next)return;
    $notice($uid,"Ответ записан.\n\n".editorial_prompt($next),true);
    if($owner&&!isset(editorial_questions()[$next-1])){
        try{$notice((int)$owner,'Автор ответил на все вопросы второй главы. Посмотреть: /answers.',true);}
        catch(Throwable){error_log('HIStory editorial: completion notice not delivered');}
    }
}
