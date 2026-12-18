<?php
declare(strict_types=1);
if(!defined('HISTORY_ADMIN_APP')){http_response_code(404);exit;}

const HISTORY_ADMIN_IMAGE_LIMIT=5242880;
const HISTORY_ADMIN_ART_QUOTA=268435456;

function history_admin_validate_webp(string $bytes):void {
    $size=strlen($bytes);
    if($size<25||$size>HISTORY_ADMIN_IMAGE_LIMIT||substr($bytes,0,4)!=='RIFF'||substr($bytes,8,4)!=='WEBP'||
        unpack('V',substr($bytes,4,4))[1]!==$size-8)throw new InvalidArgumentException('Нужен статичный кадр WebP до 5 МБ.');
    $offset=12;$pictures=0;$chunks=[];
    while($offset+8<=$size){
        $chunk=substr($bytes,$offset,4);
        $length=unpack('V',substr($bytes,$offset+4,4))[1];
        if(!in_array($chunk,['VP8X','VP8 ','VP8L','ALPH'],true)||isset($chunks[$chunk])||$length<1||
            $offset+8+$length+($length%2)>$size)throw new InvalidArgumentException('Кадр должен быть статичным и без метаданных.');
        $chunks[$chunk]=true;
        if($chunk==='VP8X'&&($offset!==12||$length!==10||(ord($bytes[$offset+8])&~0x10)!==0))throw new InvalidArgumentException('Кадр должен быть статичным и без метаданных.');
        if($chunk==='VP8 '||$chunk==='VP8L')++$pictures;
        $offset+=8+$length+($length%2);
    }
    if($offset!==$size||$pictures!==1)throw new InvalidArgumentException('Повреждённый файл изображения.');
    $meta=@getimagesizefromstring($bytes);
    if(!is_array($meta)||$meta[2]!==IMAGETYPE_WEBP||$meta[0]<200||$meta[1]<200||$meta[0]>2048||$meta[1]>2048||
        abs($meta[0]*4-$meta[1]*3)>4)throw new InvalidArgumentException('Кадр должен иметь вертикальные пропорции 3:4.');
}
function history_admin_art_directory(string $directory):string {
    $root=rtrim((string)($_SERVER['DOCUMENT_ROOT']??''),'/');
    $doc=$root===''?false:realpath($root);
    if($directory===''||$directory[0]!=='/'||realpath($directory)!==$directory||!is_dir($directory)||$directory==='/'||
        (fileperms($directory)&0077)!==0||($doc!==false&&($directory===$doc||str_starts_with($directory,$doc.'/'))))
        throw new RuntimeException('Закрытая папка кадров не настроена.');
    return $directory;
}
function history_admin_art_name(string $name):bool {return preg_match('/\Ahistory-admin-[a-f0-9]{32}\.webp\z/D',$name)===1;}
function history_admin_store_image(string $directory,array $file):array {
    $dir=history_admin_art_directory($directory);
    $temp=$file['tmp_name']??null;
    if(($file['error']??null)!==UPLOAD_ERR_OK||!is_string($temp)||!is_uploaded_file($temp))
        throw new InvalidArgumentException('Не удалось получить кадр. Попробуй ещё раз.');
    $bytes=@file_get_contents($temp,false,null,0,HISTORY_ADMIN_IMAGE_LIMIT+1);
    if(!is_string($bytes))throw new InvalidArgumentException('Не удалось прочитать кадр.');
    history_admin_validate_webp($bytes);
    $digest=hash('sha256',$bytes);
    $name='history-admin-'.substr($digest,0,32).'.webp';
    $out=$dir.'/'.$name;
    $lockPath=$dir.'/.admin-art.lock';
    if(is_link($lockPath))throw new RuntimeException('Не удалось открыть закрытое хранилище кадров.');
    $lock=@fopen($lockPath,'c');
    if($lock===false)throw new RuntimeException('Не удалось открыть закрытое хранилище кадров.');
    chmod($lockPath,0600);
    try{
        if(!flock($lock,LOCK_EX))throw new RuntimeException('Не удалось открыть закрытое хранилище кадров.');
        if(file_exists($out)||is_link($out)){
            if(!is_file($out)||is_link($out)||hash_file('sha256',$out)!==$digest)throw new RuntimeException('Кадр по этому адресу не совпадает.');
        }else{
            $total=strlen($bytes);
            foreach(new FilesystemIterator($dir,FilesystemIterator::SKIP_DOTS) as $entry){
                if($entry->isFile()&&!$entry->isLink()&&history_admin_art_name($entry->getFilename()))$total+=$entry->getSize();
                if($total>HISTORY_ADMIN_ART_QUOTA)throw new RuntimeException('Закрытое хранилище кадров заполнено.');
            }
            $pending=$dir.'/.image-'.bin2hex(random_bytes(16));
            $handle=@fopen($pending,'xb');
            if($handle===false)throw new RuntimeException('Не удалось сохранить кадр.');
            try{
                if(!chmod($pending,0600)||fwrite($handle,$bytes)!==strlen($bytes)||!fflush($handle))throw new RuntimeException('Не удалось сохранить кадр.');
                fclose($handle);$handle=null;
                if(!@rename($pending,$out))throw new RuntimeException('Не удалось сохранить кадр.');
            }finally{if(is_resource($handle))fclose($handle);if(is_file($pending))@unlink($pending);}
        }
    }finally{flock($lock,LOCK_UN);fclose($lock);}
    return ['path'=>'assets/'.$name,'url'=>'?image='.rawurlencode($name)];
}
function history_admin_serve_image(string $directory,string $name):never {
    $dir=history_admin_art_directory($directory);
    $file=$dir.'/'.$name;
    if(!history_admin_art_name($name)||realpath($file)!==$file||!is_file($file)){
        http_response_code(404);exit;
    }
    header('Content-Type: image/webp');
    header('Content-Length: '.filesize($file));
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');
    readfile($file);exit;
}
