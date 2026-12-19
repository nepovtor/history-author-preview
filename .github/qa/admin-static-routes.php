<?php
declare(strict_types=1);
define('HISTORY_ADMIN_APP',true);
require dirname(__DIR__,2).'/admin/server.php';
function ensure(bool $b):void {if(!$b)throw new RuntimeException('Unexpected routing state');}
$root=$argv[1];$web=$root.'/public_html';$target=$root.'/private_html/reader';$release=$target.'/releases/test';
mkdir($web.'/assets',0700,true);
mkdir($release.'/content',0700,true);
mkdir($root.'/queue',0700);
file_put_contents($root.'/queue/publication-queue.json',json_encode(['heartbeat'=>time(),'job'=>null,'releases'=>[]],JSON_THROW_ON_ERROR));chmod($root.'/queue/publication-queue.json',0600);
symlink('releases/test',$target.'/current');
$paths=['content','index.html','chapter-2.html','manifest.webmanifest','offline-assets.json','app.js','content.js','offline.js','reader-analytics.js','storage.js','styles.css','sw.js'];
foreach($paths as $name){
    if($name!=='content')file_put_contents($release.'/'.$name,'verified reader fixture');
    symlink($target.'/current/'.$name,$web.'/'.$name);
}
$config=['private_root'=>$root.'/queue','publication'=>['mode'=>'cli','enabled'=>true,'static_assets_dir'=>$web.'/assets','target_root'=>$target]];
ensure(history_admin_queue_ready($config));
// A Git checkout replaces a link with a regular file, even when bytes match.
unlink($web.'/index.html');
copy($release.'/index.html',$web.'/index.html');
ensure(!history_admin_queue_ready($config));
unlink($web.'/index.html');
symlink($target.'/current/index.html',$web.'/index.html');
ensure(history_admin_queue_ready($config));
unlink($web.'/content');
symlink($release.'/content',$web.'/content');
ensure(!history_admin_queue_ready($config));
unset($config['publication']['static_assets_dir']);
ensure(history_admin_queue_ready($config));
echo "Static routing guard refuses a stale public checkout; independent queue mode unchanged.\n";
