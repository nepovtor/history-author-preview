<?php
declare(strict_types=1);
ini_set('display_errors','0');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
function editorial_end(int $code):never {http_response_code($code);exit;}
if(($_SERVER['HTTP_HOST']??'')!=='historyflota.dpdns.org'||($_SERVER['REQUEST_METHOD']??'')!=='POST')editorial_end(404);
$private=dirname(__DIR__).'/private_html/history-editorial';
$cfg=json_decode((string)@file_get_contents($private.'/config.json'),true);
$given=$_SERVER['HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN']??'';
if(!is_array($cfg)||!is_string($cfg['secret']??null))editorial_end(503);
if(!is_string($given)||strlen($given)>128||!hash_equals($cfg['secret'],$given))editorial_end(403);
if(($cfg['bot']??'')!=='history_editorial_bot'||!preg_match('/\A[0-9]+:[A-Za-z0-9_-]+\z/',$cfg['token']??'')||
    !preg_match('/\A[a-f0-9]{64}\z/',$cfg['owner_digest']??''))editorial_end(503);
$raw=file_get_contents('php://input',false,null,0,131073);
if(!is_string($raw)||strlen($raw)>131072)editorial_end(400);
$update=json_decode($raw,true);
if(!is_array($update))editorial_end(400);
umask(0077);
require __DIR__.'/editorial-core.php';
try{
    $publicationCfg=$cfg['publication']??null;
    $publicationFactory=is_array($publicationCfg)&&($publicationCfg['enabled']??false)===true
        ?static function()use($publicationCfg){
            require_once __DIR__.'/editorial-publication.php';
            return new HistoryPublication($publicationCfg);
        }:null;
    editorial_handle(editorial_db($private.'/responses.sqlite3'),$cfg,$update,
        static fn($method,$params)=>editorial_call($cfg['token'],$method,$params),
        $publicationFactory,static fn(string $fileId,int $limit)=>editorial_publication_download($cfg['token'],$fileId,$limit),
        static function(int $uid,string $role,string $challenge):?string{
            define('HISTORY_ADMIN_APP',true);
            require_once __DIR__.'/admin/server.php';
            try{$admin=history_admin_config();}
            catch(Throwable){return null;}
            return history_admin_tg_issue($admin,$uid,$role,$challenge);
        });
}catch(Throwable){error_log('HIStory editorial: update failed');editorial_end(503);}
editorial_end(200);
