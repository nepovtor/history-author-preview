<?php
declare(strict_types=1);
if(!defined('HISTORY_ADMIN_APP')){http_response_code(404);exit;}

require_once __DIR__.'/telegram-login.php';
require_once __DIR__.'/permissions.php';
require_once __DIR__.'/publication-queue.php';

const HISTORY_ADMIN_LIMIT=524288;
final class HistoryAdminError extends RuntimeException {
    public function __construct(public readonly int $status, string $code){parent::__construct($code);}
}
function history_admin_beneath(string $path,string $dir):bool {
    return $path===$dir||str_starts_with($path,rtrim($dir,'/').'/');
}
function history_admin_private_path(mixed $path,bool $directory):string {
    $document=realpath($_SERVER['DOCUMENT_ROOT']??'')?:dirname(__DIR__);
    $code=dirname(__DIR__);
    if(!is_string($path)||$path===''||$path[0]!=='/'||realpath($path)!==$path
        ||!($directory?is_dir($path):is_file($path))
        ||history_admin_beneath($path,$document)||history_admin_beneath($path,$code)
        ||((fileperms($path)&0077)!==0))
        throw new RuntimeException('Invalid private location');
    return $path;
}
function history_admin_read(string $path,int $limit):string {
    if(is_link($path))throw new RuntimeException('Unsafe document');
    $raw=@file_get_contents($path,false,null,0,$limit+1);
    if(!is_string($raw)||strlen($raw)>$limit)throw new RuntimeException('Invalid document');
    return $raw;
}
function history_admin_config():array {
    $location=getenv('HISTORY_ADMIN_CONFIG');
    if($location===false){
        // Conventional Cloudways private configuration. An explicitly set
        // variable, even empty or invalid, never falls back to this location.
        $site=dirname(__DIR__);$parent=dirname($site);
        if(basename($site)==='public_html'&&realpath($site)===$site&&realpath($parent)===$parent)
            $location=$parent.'/private_html/history-admin/config.json';
    }
    $path=history_admin_private_path($location,false);
    $cfg=json_decode(history_admin_read($path,16384),true,24,JSON_THROW_ON_ERROR);
    if(!is_array($cfg)||($cfg['enabled']??false)!==true
        ||!is_string($cfg['password_hash']??null)||password_get_info($cfg['password_hash'])['algo']===null)
        throw new RuntimeException('Admin unavailable');
    $cfg['private_root']=history_admin_private_path($cfg['private_root']??null,true);
    $explicit=$cfg['approved_art_dir']??null;
    $pubArt=$cfg['publication']['approved_art_dir']??null;
    if($explicit!==null&&$pubArt!==null&&$explicit!==$pubArt)throw new RuntimeException('Mismatched art location');
    $cfg['approved_art_dir']=$explicit??$pubArt??history_admin_mkdir($cfg['private_root'].'/art');
    history_admin_private_path($cfg['approved_art_dir'],true);
    if(is_array($cfg['publication']??null))$cfg['publication']['approved_art_dir']=$cfg['approved_art_dir'];
    return $cfg;
}
function history_admin_mkdir(string $dir):string {
    if((!is_dir($dir)&&!@mkdir($dir,0700)&&!is_dir($dir))||realpath($dir)!==$dir||(fileperms($dir)&0077)!==0)
        throw new RuntimeException('Private directory unavailable');
    return $dir;
}
function history_admin_secure_transport(array $cfg):bool {
    if(in_array(strtolower((string)($_SERVER['HTTPS']??'')),['on','1'],true))return true;
    if(PHP_SAPI==='cli-server'&&($cfg['allow_loopback_http']??false)===true
        &&in_array($_SERVER['REMOTE_ADDR']??'',['127.0.0.1','::1'],true)
        &&preg_match('/\A(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?\z/i',$_SERVER['HTTP_HOST']??'')===1)
        return false;
    throw new HistoryAdminError(403,'https_required');
}
function history_admin_session(array $cfg,bool $secure):void {
    session_save_path(history_admin_mkdir($cfg['private_root'].'/sessions'));
    ini_set('session.use_strict_mode','1');ini_set('session.use_only_cookies','1');ini_set('session.use_trans_sid','0');
    session_name($secure?'__Secure-HIStoryAdmin':'HIStoryAdminFixture');
    $scope=dirname($_SERVER['SCRIPT_NAME']??'/history-admin.php');
    session_set_cookie_params(['lifetime'=>0,'path'=>rtrim($scope,'/').'/','secure'=>$secure,'httponly'=>true,'samesite'=>'Strict']);
    if(!session_start())throw new RuntimeException('Session unavailable');
    $now=time();
    $telegram=($_SESSION['login_method']??null)==='telegram';
    $settings=$telegram?history_admin_tg_config($cfg):null;
    if(isset($_SESSION['admin'])){
        $uid=(int)($_SESSION['telegram_uid']??0);
        $role=$_SESSION['role']??'owner';
        $expired=$now-($_SESSION['issued']??0)>43200||$now-($_SESSION['seen']??0)>1800;
        $valid=!$expired&&(!$telegram||($settings!==null&&history_admin_tg_subject($cfg,$settings,$uid)===$role));
        if(!$valid||$_SESSION['admin']!==history_admin_session_fingerprint($cfg,$settings,$uid,$role)){
            $_SESSION=[];session_regenerate_id(true);
        }
    }
    if(isset($_SESSION['admin']))$_SESSION['seen']=$now;
    $_SESSION['csrf']??=bin2hex(random_bytes(32));
}
function history_admin_authenticated():bool {return isset($_SESSION['admin']);}
function history_admin_role():?string {return history_admin_authenticated()?($_SESSION['role']??'owner'):null;}
function history_admin_require_owner():void {
    if(history_admin_role()!=='owner')throw new HistoryAdminError(403,'owner_only');
}
function history_admin_csrf(mixed $token):void {
    if(!is_string($token)||strlen($token)!==64||!hash_equals($_SESSION['csrf']??'',$token))
        throw new HistoryAdminError(403,'csrf');
}
function history_admin_login(array $cfg,mixed $guess):void {
    if(!is_string($guess)||strlen($guess)>1024||$guess==='')throw new HistoryAdminError(401,'login_failed');
    $file=$cfg['private_root'].'/login.sqlite3';
    if(is_link($file))throw new RuntimeException('Unsafe throttling database');
    $db=new PDO('sqlite:'.$file,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
    $db->exec('PRAGMA busy_timeout=1000');
    $db->exec('CREATE TABLE IF NOT EXISTS login_failures (bucket TEXT NOT NULL, stamp INTEGER NOT NULL)');
    $db->exec('CREATE INDEX IF NOT EXISTS login_failures_stamp ON login_failures(stamp)');
    $key=hash_hmac('sha256',(string)($_SERVER['REMOTE_ADDR']??''),$cfg['password_hash']);
    $db->exec('BEGIN IMMEDIATE');
    try{
        $t=time();$q=$db->prepare('DELETE FROM login_failures WHERE stamp <= ?');$q->execute([$t-900]);
        $q=$db->prepare('SELECT count(*) FROM login_failures WHERE bucket=?');$q->execute([$key]);
        $blocked=((int)$q->fetchColumn()>=8||(int)$db->query('SELECT count(*) FROM login_failures')->fetchColumn()>=60);
        $ok=!$blocked&&password_verify($guess,$cfg['password_hash']);
        if(!$blocked&&!$ok){
            $q=$db->prepare('INSERT INTO login_failures VALUES(?,?)');$q->execute([$key,$t]);
        }
        if($ok){$q=$db->prepare('DELETE FROM login_failures WHERE bucket=?');$q->execute([$key]);}
        $db->exec('COMMIT');
    }catch(Throwable $e){$db->exec('ROLLBACK');throw $e;}
    if($blocked)throw new HistoryAdminError(429,'login_throttled');
    if(!$ok)throw new HistoryAdminError(401,'login_failed');
    history_admin_grant_session($cfg);
}
function history_admin_session_fingerprint(array $cfg,?array $telegram=null,int $uid=0,string $role='owner'):string {
    if($telegram===null)return hash('sha256',$cfg['password_hash']);
    $epoch=$role==='author'?history_admin_author_permissions($cfg)['access_epoch']:'';
    return hash_hmac('sha256','telegram-session:'.$uid.':'.$role.':'.$epoch.':'.$cfg['password_hash'],$telegram['key']);
}
function history_admin_grant_session(array $cfg,?array $telegram=null,int $uid=0,string $role='owner'):void {
    if(!session_regenerate_id(true))throw new RuntimeException('Session rotation failed');
    $_SESSION=['admin'=>history_admin_session_fingerprint($cfg,$telegram,$uid,$role),'issued'=>time(),'seen'=>time(),
        'csrf'=>bin2hex(random_bytes(32)),'login_method'=>$telegram===null?'password':'telegram','role'=>$role,'telegram_uid'=>$uid];
}
function history_admin_logout():void {
    $opts=session_get_cookie_params();
    setcookie(session_name(),'', ['expires'=>time()-86400,'path'=>$opts['path'],'secure'=>$opts['secure'],
        'httponly'=>true,'samesite'=>'Strict']);
    $_SESSION=[];session_destroy();
}
function history_admin_encode(mixed $value):string {
    return json_encode($value,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES|JSON_THROW_ON_ERROR);
}
function history_admin_json(mixed $value,int $status=200):never {
    http_response_code($status);header('Content-Type: application/json; charset=utf-8');
    echo history_admin_encode($value);exit;
}
function history_admin_write(string $file,string $data):void {
    $tmp=dirname($file).'/.tmp-'.bin2hex(random_bytes(14));
    try{
        if(file_put_contents($tmp,$data,LOCK_EX)!==strlen($data)||!chmod($tmp,0600)||!rename($tmp,$file))
            throw new RuntimeException('Could not write private draft');
    }finally{if(is_file($tmp))unlink($tmp);}
}
function history_admin_can_node(mixed $node):bool {
    return is_string($node)&&str_starts_with($node,'/')&&is_file($node)&&is_executable($node)
        &&function_exists('proc_open')&&function_exists('proc_get_status')
        &&function_exists('proc_terminate')&&function_exists('proc_close');
}
function history_admin_publication_enabled(array $cfg):bool {
    return ($cfg['publication']['enabled']??false)===true&&history_admin_can_node($cfg['node']??null)
        &&in_array($cfg['publication']['mode']??'direct',['cli','direct'],true)
        &&(!history_admin_queue_configured($cfg)||PHP_SAPI==='cli')
        &&history_admin_can_node($cfg['publication']['node']??null)
        &&function_exists('symlink')&&function_exists('readlink');
}
function history_admin_publication_available(array $cfg):bool {
    return history_admin_queue_configured($cfg)?history_admin_queue_ready($cfg):history_admin_publication_enabled($cfg);
}
function history_admin_publication(array $cfg):HistoryPublication {
    if(!history_admin_publication_enabled($cfg))throw new HistoryAdminError(403,'publication_disabled');
    require_once dirname(__DIR__).'/editorial-publication.php';
    return new HistoryPublication($cfg['publication']);
}
function history_admin_validate(array $cfg,?string $incoming=null,?string $prior=null):object {
    if((history_admin_queue_configured($cfg)&&PHP_SAPI!=='cli')||!history_admin_can_node($cfg['node']??null)){
        // CLI queue mode never calls a subprocess from the web editor, even
        // on a permissive host. The trusted baseline loader can point at the
        // canonical private source when public /content is a release link.
        require_once __DIR__.'/validate-draft.php';
        return HistoryAdminPortableDraft::validate($incoming,$prior);
    }
    // A capable Node validator stays authoritative. Never retry validation
    // failures or execution errors through a different validator.
    if(($incoming===null)!==($prior===null))throw new RuntimeException('Missing prior draft');
    $files=[];
    try{
        if($incoming!==null&&$prior!==null){
            foreach([$incoming,$prior] as $entry){
                if(strlen($entry)>HISTORY_ADMIN_LIMIT)throw new HistoryAdminError(413,'pack_too_large');
                $file=$cfg['private_root'].'/.validate-'.bin2hex(random_bytes(14));
                $files[]=$file;history_admin_write($file,$entry);
            }
        }
        $stdout=$cfg['private_root'].'/.validate-'.bin2hex(random_bytes(14));
        $files[]=$stdout;
        $cmd=[$cfg['node'],__DIR__.'/validate-draft.cjs',...array_slice($files,0,-1)];
        $proc=proc_open($cmd,[0=>['file','/dev/null','r'],1=>['file',$stdout,'w'],2=>['file','/dev/null','w']],
            $unused,dirname(__DIR__),['PATH'=>'/usr/bin:/bin','LANG'=>'C.UTF-8'],['bypass_shell'=>true]);
        if(!is_resource($proc))throw new RuntimeException('Validator unavailable');
        $deadline=microtime(true)+5;$exit=null;
        while(true){
            $run=proc_get_status($proc);
            if(!$run['running']){$exit=$run['exitcode'];break;}
            if(microtime(true)>$deadline){proc_terminate($proc,9);break;}
            usleep(10000);
        }
        $status=proc_close($proc);
        if(($exit===-1?$status:$exit)!==0)throw new HistoryAdminError(422,'invalid_pack_or_immutable_ids');
        $decoded=json_decode(history_admin_read($stdout,HISTORY_ADMIN_LIMIT),false,64,JSON_THROW_ON_ERROR);
        if(!is_object($decoded))throw new RuntimeException('Invalid validator result');
        return $decoded;
    }finally{foreach($files as $file)if(is_file($file))unlink($file);}
}
function history_admin_draft(array $cfg,callable $fn):mixed {
    $root=$cfg['private_root'];$lock=$root.'/draft.lock';$file=$root.'/working-draft.json';
    if(is_link($lock))throw new RuntimeException('Unsafe draft lock');
    $fp=fopen($lock,'c');
    if($fp===false)throw new RuntimeException('Draft lock unavailable');
    try{
        if(!flock($fp,LOCK_EX))throw new RuntimeException('Draft lock unavailable');
        if(file_exists($file)||is_link($file)){
            $draft=json_decode(history_admin_read($file,HISTORY_ADMIN_LIMIT+512),false,72,JSON_THROW_ON_ERROR);
            if(!is_object($draft)||!is_string($draft->version??null)||!is_object($draft->pack??null))
                throw new RuntimeException('Invalid private draft');
        }else{
            $pack=null;
            if(history_admin_publication_enabled($cfg)){
                $pub=history_admin_publication($cfg);$owner=$cfg['publication']['owner_id'];
                $active=$pub->status($owner)['active'];
                if($active!==null)$pack=$pub->preview($active['version'],$owner)['pack'];
            }
            $draft=(object)['version'=>bin2hex(random_bytes(16)),'pack'=>$pack??history_admin_validate($cfg)];
            history_admin_write($file,history_admin_encode($draft));
        }
        return $fn($draft,$file);
    }finally{flock($fp,LOCK_UN);fclose($fp);}
}
function history_admin_match_version(object $draft,mixed $version):void {
    if(!is_string($version)||strlen($version)!==32||!hash_equals($draft->version,$version))
        throw new HistoryAdminError(409,'conflict');
}
