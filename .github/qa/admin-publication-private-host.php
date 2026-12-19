<?php
declare(strict_types=1);
// One-shot CLI host capability test. Input/output are disposable synthetic files.
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
umask(0077);
define('HISTORY_ADMIN_APP',true);
$code=dirname(__DIR__,2);
$_SERVER['DOCUMENT_ROOT']=$code;
require $code.'/admin/server.php';
function verify_fixture(bool $result,string $label):void {
    if(!$result)throw new RuntimeException($label);
}
try {
    verify_fixture($argc===4,'Expected three arguments: empty private fixture root, absolute Node and PHP executables');
    $tmp=history_admin_private_path($argv[1],true);
    verify_fixture((bool)preg_match('/\Ahistory-worker-fixture-[a-zA-Z0-9]{6,16}\z/D',basename($tmp)),
        'Refusing a non-fixture directory');
    verify_fixture(!(new FilesystemIterator($tmp,FilesystemIterator::SKIP_DOTS))->valid(),'Fixture directory is not empty');
    $node=$argv[2];$php=$argv[3];
    verify_fixture(str_starts_with($php,'/')&&is_file($php)&&is_executable($php),'Invalid fixture PHP executable');
    verify_fixture(history_admin_can_node($node)&&function_exists('symlink')&&function_exists('readlink'),
        'Required PHP CLI or Node capabilities not available');
    $config=$tmp.'/admin-fixture.json';
    $target=history_admin_mkdir($tmp.'/reader');
    $staging=history_admin_mkdir($tmp.'/publication');
    $settings=['enabled'=>true,'private_root'=>$tmp,'password_hash'=>password_hash(bin2hex(random_bytes(24)),PASSWORD_DEFAULT),
        'node'=>$node,'publication'=>['enabled'=>true,'mode'=>'cli','owner_id'=>'1','node'=>$node,
            'private_root'=>$staging,'target_root'=>$target]];
    history_admin_write($config,history_admin_encode($settings));
    putenv('HISTORY_ADMIN_CONFIG='.$config);
    $cfg=history_admin_config();
    $actor=['role'=>'owner','method'=>'password','uid'=>0,'fingerprint'=>history_admin_session_fingerprint($cfg),'permissions'=>null];
    $run=static function()use($code,$config,$php):void{
        $command=[$php,$code.'/ops/admin-publication-worker.php'];
        $proc=proc_open($command,[0=>['file','/dev/null','r'],1=>['file','/dev/null','w'],2=>['file','/dev/null','w']],
            $unused,$code,['PATH'=>'/usr/bin:/bin','HISTORY_ADMIN_CONFIG'=>$config,'LANG'=>'C.UTF-8'],['bypass_shell'=>true]);
        verify_fixture(is_resource($proc)&&proc_close($proc)===0,'Separate CLI worker failed');
    };
    $invoke=static function(string $action,array $payload)use($cfg,$actor,$run):void{
        $submitted=history_admin_queue_submit($cfg,$actor,$action,history_admin_release_payload($action,(object)$payload));
        verify_fixture(history_admin_queue_job($cfg,$submitted['job'],$actor)['status']==='queued','Request was not queued');
        $run();
        verify_fixture(history_admin_queue_job($cfg,$submitted['job'],$actor)['status']==='done','Worker did not complete '.$action);
    };
    $lookup=static function(string $version)use($cfg):array{
        foreach(history_admin_queue_read($cfg)['releases']['versions'] as $release)
            if($release['version']===$version)return ['release'=>$version,'digest'=>$release['digest'],'confirm'=>true];
        throw new RuntimeException('Missing release');
    };
    $run();
    $invoke('baseline',['confirm'=>true]);
    $version=history_admin_draft($cfg,static fn(object $draft)=>$draft->version);
    $invoke('review',['release'=>'baseline','version'=>$version]);
    $base=$lookup('baseline');
    $invoke('approve',$base);$invoke('publish',$base);
    $file=$target.'/current/content/chapter-2.json';
    $before=history_admin_read($file,HISTORY_ADMIN_LIMIT);
    $text='Одноразовый тест PHP/Node: временный текст, не глава.';
    $version=history_admin_draft($cfg,static function(object $draft,string $draftFile)use($text):string{
        $parts=$draft->pack->editions->{'chapter-2.json'}->parts;
        $parts[count($parts)-1]->text[0]=$text;
        $draft->version=bin2hex(random_bytes(16));
        history_admin_write($draftFile,history_admin_encode($draft));
        return $draft->version;
    });
    $invoke('review',['release'=>'fixture-only','version'=>$version]);
    $edition=$lookup('fixture-only');$invoke('approve',$edition);
    verify_fixture(history_admin_read($file,HISTORY_ADMIN_LIMIT)===$before,'Approval must not switch the edition');
    $invoke('publish',$edition);
    verify_fixture(str_contains(history_admin_read($file,HISTORY_ADMIN_LIMIT),$text),'Separate CLI did not publish');
    $invoke('rollback',$base);
    verify_fixture(history_admin_read($file,HISTORY_ADMIN_LIMIT)===$before,'Rollback did not restore the original bytes');
    echo "PASS private fixture: separate CLI, Node build, atomic publish pointer and exact rollback\n";
}catch(Throwable $e){
    // All expected assertions are fixed labels; exceptions can contain operator paths.
    fwrite(STDERR,"Private HIStory worker fixture failed. Verify isolated paths and PHP CLI/Node capabilities.\n");
    exit(1);
}
