<?php
declare(strict_types=1);
// Combined local browser fixture only. Not installed on hosting.
if(PHP_SAPI!=='cli-server'||($_SERVER['REMOTE_ADDR']??'')!=='127.0.0.1'){
    http_response_code(404);exit;
}
$fixture=getenv('HISTORY_WORKER_FIXTURE');
if(!is_string($fixture)||realpath($fixture)!==$fixture||!str_starts_with(basename($fixture),'history-worker-fixture-')){
    http_response_code(404);exit;
}
$path=explode('?',$_SERVER['REQUEST_URI']??'',2)[0];
if($path==='/history-admin.php'||in_array($path,['/admin/admin.js','/admin/display-settings.js','/admin/image-editor.js','/admin/admin.css','/admin/image-editor.css'],true))
    return false;
require dirname(__DIR__,2).'/ops/reader-delivery.php';
HistoryReaderDelivery::serve($fixture.'/reader',$fixture.'/publication',dirname(__DIR__,2));
