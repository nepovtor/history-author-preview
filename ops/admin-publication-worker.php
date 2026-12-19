<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
umask(0077);
// Cron may start from the application parent. Directory isolation uses the actual code root.
$_SERVER['DOCUMENT_ROOT']=dirname(__DIR__);
define('HISTORY_ADMIN_APP',true);
require dirname(__DIR__).'/admin/server.php';
try{
    if($argc!==1)throw new RuntimeException('The worker takes no arguments');
    history_admin_queue_work(history_admin_config());
}catch(Throwable){
    fwrite(STDERR,"HIStory publication worker unavailable. Check private configuration and application privileges.\n");
    exit(1);
}
