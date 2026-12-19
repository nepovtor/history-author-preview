<?php
declare(strict_types=1);
// Local single-app fixture; no HTTP, credentials, production config or cron.
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
umask(0077);
$source=dirname(__DIR__,2);
$_SERVER['DOCUMENT_ROOT']=$source;
require $source.'/editorial-publication.php';

function must(bool $condition,string $message):void {
    if(!$condition)throw new RuntimeException($message);
}
function rejects(callable $fn,string $message):void {
    try{$fn();}catch(Throwable){return;}
    throw new RuntimeException($message);
}
function deltree(string $dir):void {
    if(is_link($dir)||!is_dir($dir))throw new RuntimeException('Fixture cleanup refused');
    foreach(new FilesystemIterator($dir) as $entry){
        if($entry->isDir()&&!$entry->isLink())deltree($entry->getPathname());
        else unlink($entry->getPathname());
    }
    rmdir($dir);
}
$node=$argv[1]??'/usr/bin/node';
$fixture=sys_get_temp_dir().'/history-static-'.bin2hex(random_bytes(8));
mkdir($fixture,0700);
try{
    $public=$fixture.'/public_html';$private=$fixture.'/private_html';
    foreach([$public,$private,$public.'/assets',$public.'/ui',$public.'/icons',
        $private.'/state',$private.'/reader',$private.'/approved'] as $dir)mkdir($dir,0700);
    chmod($private.'/reader',0711);
    foreach(['assets','ui','icons'] as $dir)foreach(new FilesystemIterator($source.'/'.$dir) as $file){
        if($file->isFile()&&!$file->isLink())must(copy($file->getPathname(),$public.'/'.$dir.'/'.$file->getFilename()),'Copy fixture artwork');
    }
    $script=['app.js','content.js','offline.js','reader-analytics.js','storage.js','styles.css'];
    foreach($script as $name)must(copy($source.'/'.$name,$public.'/'.$name),'Copy fixture shell');
    $owner='101';
    $config=['enabled'=>true,'owner_id'=>$owner,'node'=>$node,'private_root'=>$private.'/state',
        'target_root'=>$private.'/reader','approved_art_dir'=>$private.'/approved','static_assets_dir'=>$public.'/assets'];
    $svc=new HistoryPublication($config);
    $svc->baseline($owner);$zero=$svc->preview('baseline',$owner);
    $svc->approve('baseline',$zero['digest'],$owner);
    $svc->publish('baseline',$zero['digest'],$owner);
    $pointer=readlink($private.'/reader/current');
    $sealed=$private.'/reader/'.$pointer;
    foreach([$private.'/reader/releases',$sealed,$sealed.'/content'] as $dir)
        must((fileperms($dir)&0777)===0711,'Only sealed shell and content need traversal');
    foreach([$private.'/state',$private.'/approved',$sealed.'/assets'] as $dir)
        must((fileperms($dir)&0777)===0700,'Private state and private asset copies must stay closed');
    foreach($script as $name){
        unlink($public.'/'.$name);
        must(symlink($private.'/reader/current/'.$name,$public.'/'.$name),'Use managed shell pointer');
    }
    must(symlink($private.'/reader/current/content',$public.'/content'),'Use managed content pointer');
    $chapter=$public.'/content/chapter-2.json';
    $before=file_get_contents($chapter);
    // Use existing public fixture WebPs as strictly vetted byte samples.
    $uploads=[];
    foreach(['ch2-02.webp','ch2-03.webp'] as $old){
        $bytes=file_get_contents($source.'/assets/'.$old);
        $hash=hash('sha256',$bytes);$name='history-admin-'.substr($hash,0,32).'.webp';
        file_put_contents($private.'/approved/'.$name,$bytes);
        $uploads[$name]=$hash;
    }
    $names=array_keys($uploads);
    $draft=$zero['pack'];
    $chapter2=$draft->editions->{'chapter-2.json'}->parts[0];
    $chapter2->frames->{'0'}->src='assets/'.$names[0];
    $chapter2->frames->{'1'}->src='assets/'.$names[1];
    $svc->begin('two-uploads',(array)$draft,$owner);
    $edition=$svc->preview('two-uploads',$owner);
    foreach($names as $name)must(!file_exists($public.'/assets/'.$name),'Preview leaked a private image');
    rejects(fn()=>$svc->publish('two-uploads',$edition['digest'],$owner),'Publication without approval');
    $svc->approve('two-uploads',$edition['digest'],$owner);
    foreach($names as $name)must(!file_exists($public.'/assets/'.$name),'Approval leaked a private image');
    $collision=$public.'/assets/'.$names[1];
    file_put_contents($collision,'fixture nonmatching content');
    rejects(fn()=>$svc->publish('two-uploads',$edition['digest'],$owner),'A collision did not block release');
    must(!file_exists($public.'/assets/'.$names[0]),'Initial collision left partially published bytes');
    must(file_get_contents($collision)==='fixture nonmatching content','An existing file was clobbered');
    must(readlink($private.'/reader/current')===$pointer,'Pointer moved despite conflict');
    unlink($collision);
    must(symlink($private.'/approved/'.$names[1],$collision),'Prepare otherwise-matching symbolic link');
    rejects(fn()=>$svc->publish('two-uploads',$edition['digest'],$owner),'An existing symlink was accepted');
    must(is_link($collision)&&!file_exists($public.'/assets/'.$names[0]),'Symlink was changed or another image leaked');
    unlink($collision);
    unlink($public.'/app.js');
    file_put_contents($public.'/app.js','fixture unexpected runtime');
    rejects(fn()=>$svc->publish('two-uploads',$edition['digest'],$owner),'Version-tagged source changed unnoticed');
    unlink($public.'/app.js');
    must(symlink($private.'/reader/current/app.js',$public.'/app.js'),'Restore shell pointer');
    // A copy with a valid WebP payload but misleading name can be reviewed;
    // publication must verify the address against the entire checked digest.
    $bad='history-admin-'.str_repeat('f',32).'.webp';
    copy($source.'/assets/ch2-02.webp',$private.'/approved/'.$bad);
    $chapter2->frames->{'0'}->src='assets/'.$bad;
    $svc->begin('misnamed',(array)$draft,$owner);$badRelease=$svc->preview('misnamed',$owner);
    $svc->approve('misnamed',$badRelease['digest'],$owner);
    rejects(fn()=>$svc->publish('misnamed',$badRelease['digest'],$owner),'Digest/address mismatch was not blocked');
    must(!file_exists($public.'/assets/'.$bad),'Misnamed upload leaked');
    must(readlink($private.'/reader/current')===$pointer,'Pointer moved on invalid address');
    must(file_get_contents($chapter)===$before,'Preflight errors changed current chapter');
    $svc->publish('two-uploads',$edition['digest'],$owner);
    $after=file_get_contents($chapter);
    foreach($uploads as $name=>$hash){
        $path=$public.'/assets/'.$name;
        must(hash_file('sha256',$path)===$hash,'Public artwork is not the checked bytes');
        must((fileperms($path)&0777)===0644&&!is_link($path),'Artwork must be regular and readable');
        must(str_contains($after,$name),'Published reader does not reference its artwork');
    }
    $svc->publish('two-uploads',$edition['digest'],$owner); // exact preexisting bytes are idempotent
    $svc->rollback('baseline',$zero['digest'],$owner);
    must(file_get_contents($chapter)===$before,'Canonical chapter did not roll back');
    foreach($uploads as $name=>$hash)
        must(hash_file('sha256',$public.'/assets/'.$name)===$hash,'Rollback removed bytes needed by prior readers');
    must(hash_file('sha256',$public.'/assets/map-v1.jpg')===hash_file('sha256',$source.'/assets/map-v1.jpg'),'Legacy asset modified');
    echo "PASS static publication: no draft leakage, malformed digest/collision refusal, verified public bytes, pointer switch and retained images on rollback\n";
}finally{deltree($fixture);}
