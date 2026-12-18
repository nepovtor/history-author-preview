<?php
declare(strict_types=1);
// No Telegram calls: feed the editorial handler an isolated fixture update.
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
umask(0077);
define('HISTORY_ADMIN_APP',true);
require __DIR__.'/../../admin/server.php';
require __DIR__.'/../../editorial-core.php';
$admin=history_admin_config();
if(($admin['allow_loopback_http']??false)!==true)exit(1);
$db=editorial_db(':memory:');
$repo=new HistoryEditorialRepository($db);
$repo->addRole('owner',101);
$repo->addRole('author',103);
$uid=(int)$argv[1];
$update=['update_id'=>1,'message'=>['from'=>['id'=>$uid,'is_bot'=>($argv[4]??'')==='bot'],
    'chat'=>['id'=>$uid,'type'=>$argv[2]],'text'=>'/start admin_'.$argv[3]]];
editorial_handle($db,[],$update,static function($method,$data){
    if($method!=='sendMessage'||$data['protect_content']!==true||$data['chat_id']!==101)
        throw new RuntimeException('Unexpected fixture destination');
    if(preg_match('/Код входа в редакцию HIStory: ([0-9]{8})/u',$data['text'],$m))echo $m[1];
},null,null,static fn(int $id,string $challenge):?string=>history_admin_tg_issue($admin,$id,$challenge));
