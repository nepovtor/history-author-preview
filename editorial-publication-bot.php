<?php
declare(strict_types=1);

// Presentation and Telegram transport for publication only. Never touches questionnaire data.
const HISTORY_EDITORIAL_PACK_LIMIT = 524288;

function editorial_publication_download(string $token,string $fileId,int $limit):string {
    $meta=editorial_call($token,'getFile',['file_id'=>$fileId]);
    $path=is_array($meta)?($meta['file_path']??null):null;
    $size=is_array($meta)?($meta['file_size']??null):null;
    if(!is_string($path)||strlen($path)>256||!preg_match('~\A(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?\z~D',$path)||
        ($size!==null&&(!is_int($size)||$size<1||$size>$limit)))throw new RuntimeException('Unexpected Telegram attachment');
    $body='';
    $ch=curl_init('https://api.telegram.org/file/bot'.$token.'/'.$path);
    curl_setopt_array($ch,[CURLOPT_IPRESOLVE=>CURL_IPRESOLVE_V4,CURLOPT_FOLLOWLOCATION=>false,
        CURLOPT_CONNECTTIMEOUT_MS=>2500,CURLOPT_TIMEOUT_MS=>12000,CURLOPT_RETURNTRANSFER=>true,
        CURLOPT_WRITEFUNCTION=>static function($ch,string $chunk)use(&$body,$limit):int{
            if(strlen($body)+strlen($chunk)>$limit)return 0;
            $body.=$chunk;
            return strlen($chunk);
        }]);
    $success=curl_exec($ch);
    $code=curl_getinfo($ch,CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    if($success===false||$code!==200||$body===''||($size!==null&&$size!==strlen($body)))throw new RuntimeException('Telegram attachment unavailable');
    return $body;
}

function editorial_publication_help():string {
    return "Публикация HIStory\n".
        "/draft ВЕРСИЯ — подпись к JSON-файлу с вычитанным читательским текстом\n".
        "/review ВЕРСИЯ — закрытый предпросмотр и контрольная сумма\n".
        "/approve ВЕРСИЯ SHA256 — подтвердить просмотренный черновик\n".
        "/publish ВЕРСИЯ SHA256 — выпустить подтверждённую версию\n".
        "/rollback ВЕРСИЯ SHA256 — вернуть ранее опубликованную версию\n".
        "/release — текущая версия и список версий для отката\n".
        "/baseline — подготовить исходную версию перед первым выпуском";
}

function editorial_publication_read_pack(mixed $document,?callable $readUpload):array {
    if(!is_array($document)||$readUpload===null)throw new InvalidArgumentException('JSON document required');
    $name=$document['file_name']??null;
    $id=$document['file_id']??null;
    $size=$document['file_size']??null;
    $mime=$document['mime_type']??null;
    if(!is_string($name)||!preg_match('/\.json\z/i',$name)||strlen($name)>250||
        !is_string($id)||!preg_match('/\A[A-Za-z0-9_-]{1,512}\z/',$id)||
        !is_int($size)||$size<2||$size>HISTORY_EDITORIAL_PACK_LIMIT||
        !in_array($mime,[null,'application/json','text/plain','application/octet-stream'],true))throw new InvalidArgumentException('Invalid JSON attachment');
    $body=$readUpload($id,HISTORY_EDITORIAL_PACK_LIMIT);
    if(!is_string($body)||strlen($body)!==$size)throw new InvalidArgumentException('Invalid attachment size');
    $pack=json_decode($body,true,64,JSON_THROW_ON_ERROR);
    if(!is_array($pack)||array_is_list($pack)||!isset($pack['index'],$pack['editions'],$pack['compatibility']))throw new InvalidArgumentException('Invalid reader pack');
    return $pack;
}

function editorial_publication_record(array $record):string {
    $labels=['draft'=>'черновик','previewed'=>'просмотрена','approved'=>'подтверждена','published'=>'опубликована'];
    return $record['version'].' · '.($labels[$record['state']]??$record['state'])."\nSHA256 ".$record['digest'];
}

function editorial_publication_handle(
    PDO $db,int $uid,int $updateId,string $command,mixed $document,
    callable $send,?callable $factory,?callable $readUpload
):bool {
    if(!preg_match('/\A\/(draft|review|approve|publish|rollback|release|baseline|publishing)(?:\s|\z)/',$command))return false;
    $notice=static fn(string $text)=>$send('sendMessage',['chat_id'=>$uid,'text'=>$text,
        'protect_content'=>true,'link_preview_options'=>['is_disabled'=>true]]);
    // Deduplicate operations before I/O. A new command can safely recheck status after any interruption.
    if(!editorial_query($db,'INSERT OR IGNORE INTO editorial_updates(id) VALUES(?)',[$updateId])->rowCount())return true;
    try{
        $publication=$factory===null?null:$factory();
        if($publication===null){$notice('Публикация ещё не подключена. Анкета автора продолжает работать.');return true;}
        $owner=(string)$uid;
        $version='([a-z0-9][a-z0-9-]{0,47})';
        $digest='([a-f0-9]{64})';
        if($command==='/publishing')$notice(editorial_publication_help());
        elseif($command==='/release'){
            $state=$publication->status($owner);
            $text=$state['active']===null?'Ничего не опубликовано через бота.':'Сейчас опубликовано: '.editorial_publication_record($state['active']);
            foreach(array_slice($state['versions'],0,12) as $record)$text.="\n\n".editorial_publication_record($record);
            $notice($text);
        }elseif($command==='/baseline'){
            $record=$publication->baseline($owner);
            $notice("Текущая исходная версия подготовлена. Сайт не изменён.\n".editorial_publication_record($record)."\nСначала /review ".$record['version']);
        }elseif(preg_match('~\A/draft '.$version.'\z~D',$command,$match)){
            $pack=editorial_publication_read_pack($document,$readUpload);
            $record=$publication->begin($match[1],$pack,$owner);
            $notice("Черновик сохранён в закрытой редакции.\n".editorial_publication_record($record)."\nДля просмотра: /review ".$record['version']);
        }elseif(preg_match('~\A/review '.$version.'\z~D',$command,$match)){
            $record=$publication->preview($match[1],$owner);
            $exact=json_encode($record['pack'],JSON_PRETTY_PRINT|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR);
            $send('sendDocument',['chat_id'=>$uid,'protect_content'=>true,'caption'=>
                "Закрытый предпросмотр. Сайт не изменён.\n".editorial_publication_record($record).
                "\nПосле проверки: /approve ".$record['version'].' '.$record['digest'],
                'publication_document'=>['bytes'=>$exact."\n",'filename'=>'history-'.$record['version'].'.json','mime'=>'application/json']]);
        }elseif(preg_match('~\A/(approve|publish|rollback) '.$version.' '.$digest.'\z~D',$command,$match)){
            $verb=$match[1];
            $record=match($verb){
                'approve'=>$publication->approve($match[2],$match[3],$owner),
                'publish'=>$publication->publish($match[2],$match[3],$owner),
                'rollback'=>$publication->rollback($match[2],$match[3],$owner),
            };
            $notice(match($verb){
                'approve'=>"Версия подтверждена. Сайт пока не изменён.\n".editorial_publication_record($record).
                    "\nЧтобы выпустить именно её: /publish ".$record['version'].' '.$record['digest'],
                'publish'=>"Версия опубликована.\n".editorial_publication_record($record),
                'rollback'=>"Предыдущая версия восстановлена.\n".editorial_publication_record($record),
            });
        }else $notice(editorial_publication_help());
    }catch(InvalidArgumentException|JsonException){
        $notice('Команда или JSON не приняты. Проверь имя версии, контрольную сумму и формат файла. Для черновика приложи JSON до 512 КБ.');
    }catch(Throwable){
        // No server paths, validator output, or rejected content in Telegram or system logs.
        error_log('HIStory editorial: publication command failed');
        $notice('Операция публикации не подтверждена. Проверь /release. Для выпуска нужен просмотр и подтверждение именно этой версии; откат возможен только к совместимой опубликованной версии.');
    }
    return true;
}
