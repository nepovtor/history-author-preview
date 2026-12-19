<?php
declare(strict_types=1);
if(!defined('HISTORY_ADMIN_APP')){http_response_code(404);exit;}

const HISTORY_RELEASE_WORKER_TTL=180;
const HISTORY_RELEASE_JOB_TTL=600;

function history_admin_queue_configured(array $cfg):bool {
    return ($cfg['publication']['enabled']??false)===true&&($cfg['publication']['mode']??null)==='cli';
}
function history_admin_queue_lock(string $file,callable $fn,bool $wait=true):mixed {
    if(is_link($file)||(file_exists($file)&&(!is_file($file)||(fileperms($file)&0077)!==0)))
        throw new RuntimeException('Unsafe worker lock');
    $fp=fopen($file,'c+b');
    if($fp===false)throw new RuntimeException('Worker lock unavailable');
    try {
        if(!flock($fp,LOCK_EX|($wait?0:LOCK_NB))) {
            if(!$wait)return null;
            throw new RuntimeException('Worker lock unavailable');
        }
        return $fn();
    } finally {fclose($fp);}
}
function history_admin_queue_read(array $cfg):array {
    $file=$cfg['private_root'].'/publication-queue.json';
    if(!file_exists($file)&&!is_link($file))return ['heartbeat'=>0,'job'=>null,'releases'=>['active'=>null,'versions'=>[]]];
    history_admin_private_path($file,false);
    $state=json_decode(history_admin_read($file,65536),true,16,JSON_THROW_ON_ERROR);
    if(!is_array($state)||!is_int($state['heartbeat']??null)||!array_key_exists('job',$state)
        ||!is_array($state['releases']??null))throw new RuntimeException('Worker state unavailable');
    return $state;
}
function history_admin_queue_change(array $cfg,callable $fn):mixed {
    return history_admin_queue_lock($cfg['private_root'].'/publication-queue.lock',static function()use($cfg,$fn){
        $state=history_admin_queue_read($cfg);
        $result=$fn($state);
        history_admin_write($cfg['private_root'].'/publication-queue.json',history_admin_encode($state));
        return $result;
    });
}
// A regular checkout can replace live reader links without stopping the
// private worker. Do not start a publication while the web root is detached.
function history_admin_static_reader_routed(array $cfg):bool {
    $publication=$cfg['publication']??[];
    if(!array_key_exists('static_assets_dir',$publication))return true;
    $assets=$publication['static_assets_dir'];$target=$publication['target_root']??null;
    if(!is_string($assets)||!is_string($target)||!str_starts_with($target,'/')||basename($assets)!=='assets')
        return false;
    $web=dirname($assets);
    clearstatcache(true);
    if(basename($web)!=='public_html'||realpath($web)!==$web||realpath($target)!==$target
        ||!history_admin_beneath($target,dirname($web).'/private_html'))return false;
    $current=$target.'/current';
    if(!is_link($current)||!is_dir($current))return false;
    foreach(['content','index.html','chapter-2.html','manifest.webmanifest','offline-assets.json',
        'app.js','content.js','offline.js','reader-analytics.js','storage.js','styles.css','sw.js'] as $name){
        $route=$web.'/'.$name;$expected=$current.'/'.$name;
        if(!is_link($route)||@readlink($route)!==$expected||!file_exists($expected))return false;
    }
    return true;
}
function history_admin_queue_ready(array $cfg):bool {
    if(!history_admin_queue_configured($cfg)||!history_admin_static_reader_routed($cfg))return false;
    try{$at=history_admin_queue_read($cfg)['heartbeat'];}
    catch(Throwable){return false;} // A damaged queue must not take down the editor.
    $now=time();
    return $at<=$now&&$at>$now-HISTORY_RELEASE_WORKER_TTL;
}
function history_admin_release_name(mixed $value):string {
    if(!is_string($value)||!preg_match('/\A[a-z0-9][a-z0-9-]{0,47}\z/D',$value))
        throw new HistoryAdminError(422,'invalid_release');
    return $value;
}
function history_admin_release_digest(mixed $value):string {
    if(!is_string($value)||!preg_match('/\A[a-f0-9]{64}\z/D',$value))
        throw new HistoryAdminError(422,'invalid_digest');
    return $value;
}
function history_admin_release_payload(string $action,object $body):array {
    if($action==='review'){
        $release=history_admin_release_name($body->release??null);
        $version=$body->version??null;
        if(!is_string($version)||preg_match('/\A[a-f0-9]{32}\z/D',$version)!==1)
            throw new HistoryAdminError(409,'conflict');
        return ['release'=>$release,'version'=>$version];
    }
    if(!in_array($action,['baseline','approve','publish','rollback'],true))
        throw new HistoryAdminError(404,'not_found');
    if(($body->confirm??null)!==true)throw new HistoryAdminError(422,'confirmation_required');
    return $action==='baseline'?['confirm'=>true]:
        ['release'=>history_admin_release_name($body->release??null),
            'digest'=>history_admin_release_digest($body->digest??null),'confirm'=>true];
}
function history_admin_execute_release(array $cfg,HistoryPublication $pub,string $action,array $payload):array {
    $owner=$cfg['publication']['owner_id'];
    if($action==='baseline')return $pub->baseline($owner);
    if($action==='review'){
        return history_admin_draft($cfg,static function(object $draft)use($pub,$owner,$payload){
            history_admin_match_version($draft,$payload['version']);
            if($payload['release']!=='baseline')$pub->begin($payload['release'],(array)$draft->pack,$owner);
            return $pub->preview($payload['release'],$owner);
        });
    }
    return match($action){
        'approve'=>$pub->approve($payload['release'],$payload['digest'],$owner),
        'publish'=>$pub->publish($payload['release'],$payload['digest'],$owner),
        'rollback'=>$pub->rollback($payload['release'],$payload['digest'],$owner),
        default=>throw new HistoryAdminError(404,'not_found'),
    };
}
function history_admin_queue_actor(array $cfg):array {
    $role=history_admin_role();
    if(!in_array($role,['owner','author'],true)||!is_string($_SESSION['admin']??null))
        throw new HistoryAdminError(401,'login_required');
    return [
        'role'=>$role,'method'=>$_SESSION['login_method'],'uid'=>$_SESSION['telegram_uid'],
        'fingerprint'=>$_SESSION['admin'],
        'permissions'=>$role==='author'?history_admin_author_permissions($cfg)['version']:null,
    ];
}
function history_admin_queue_authorize(array $cfg,array $actor,string $action):void {
    $role=$actor['role']??null;$method=$actor['method']??null;$uid=$actor['uid']??null;
    if(!in_array($role,['owner','author'],true)||!is_int($uid)||!is_string($actor['fingerprint']??null))
        throw new HistoryAdminError(403,'forbidden');
    if($method==='telegram'){
        $settings=history_admin_tg_config($cfg);
        if($settings===null||history_admin_tg_subject($cfg,$settings,$uid)!==$role)
            throw new HistoryAdminError(403,'forbidden');
    }elseif($method==='password'&&$role==='owner'&&$uid===0)$settings=null;
    else throw new HistoryAdminError(403,'forbidden');
    if(!hash_equals(history_admin_session_fingerprint($cfg,$settings,$uid,$role),$actor['fingerprint']))
        throw new HistoryAdminError(403,'forbidden');
    if($role==='author'&&($actor['permissions']??null)!==history_admin_author_permissions($cfg)['version'])
        throw new HistoryAdminError(403,'forbidden');
    if($action==='baseline'&&$role!=='owner')throw new HistoryAdminError(403,'owner_only');
    $grants=history_admin_effective_grants($cfg,$role);
    history_admin_require_grant($grants,'access');
    history_admin_require_grant($grants,'publish');
    if($action==='rollback')history_admin_require_grant($grants,'rollback');
}
function history_admin_queue_submit(array $cfg,array $actor,string $action,array $payload):array {
    history_admin_queue_authorize($cfg,$actor,$action);
    return history_admin_queue_change($cfg,static function(array &$state)use($cfg,$actor,$action,$payload){
        if(!history_admin_static_reader_routed($cfg))throw new HistoryAdminError(503,'reader_route_changed');
        $now=time();
        if($state['heartbeat']>$now||$state['heartbeat']<=$now-HISTORY_RELEASE_WORKER_TTL)
            throw new HistoryAdminError(503,'worker_unavailable');
        if(in_array($state['job']['status']??null,['queued','running'],true))
            throw new HistoryAdminError(409,'worker_busy');
        if(is_array($state['job'])){
            $state['results']??=[];
            $state['results'][]=$state['job'];
            $state['results']=array_slice($state['results'],-16);
        }
        $id=bin2hex(random_bytes(16));
        $state['job']=['id'=>$id,'status'=>'queued','action'=>$action,'actor'=>$actor,'payload'=>$payload,'expires'=>$now+HISTORY_RELEASE_JOB_TTL];
        return ['job'=>$id,'status'=>'queued'];
    });
}
function history_admin_queue_job(array $cfg,mixed $id,array $actor):array {
    if(!is_string($id)||preg_match('/\A[a-f0-9]{32}\z/D',$id)!==1)
        throw new HistoryAdminError(404,'not_found');
    $state=history_admin_queue_read($cfg);$job=$state['job'];
    if(($job['id']??null)!==$id){
        $job=null;
        foreach($state['results']??[] as $result)
            if(($result['id']??null)===$id){$job=$result;break;}
    }
    if(($job['id']??null)!==$id||($job['actor']??null)!==$actor)
        throw new HistoryAdminError(404,'not_found');
    return ['status'=>$job['status'],'error'=>$job['error']??null];
}
function history_admin_queue_work(array $cfg):void {
    if(PHP_SAPI!=='cli'||!history_admin_queue_configured($cfg))throw new RuntimeException('Worker disabled');
    history_admin_queue_lock($cfg['private_root'].'/publication-worker.lock',static function()use($cfg):void{
        $pub=history_admin_publication($cfg);
        $owner=$cfg['publication']['owner_id'];
        $releases=$pub->status($owner);
        $job=history_admin_queue_change($cfg,static function(array &$state)use($releases){
            $state['heartbeat']=time();$state['releases']=$releases;
            $job=$state['job'];
            if(($job['status']??null)==='running'){
                $state['job']['status']='failed';$state['job']['error']='worker_interrupted';
            }elseif(($job['status']??null)==='queued'){
                if(!is_int($job['expires']??null)||$job['expires']<time()){
                    $state['job']['status']='failed';$state['job']['error']='worker_expired';
                }else{
                    $state['job']['status']='running';return $job;
                }
            }
            return null;
        });
        if($job===null)return;
        $error=null;
        try{
            // A change in owner-managed grants takes effect before a subsequent job can start.
            // Use the same lock as the owner-facing save endpoint.
            history_admin_queue_lock($cfg['private_root'].'/author-permissions.lock',static function()use($cfg,$pub,$job){
                $fresh=history_admin_config();
                if($fresh!==$cfg||!history_admin_queue_configured($fresh))
                    throw new HistoryAdminError(403,'forbidden');
                $payload=history_admin_release_payload($job['action'],(object)$job['payload']);
                if($payload!==$job['payload']||$job['expires']<time())
                    throw new HistoryAdminError(403,'forbidden');
                history_admin_queue_authorize($fresh,$job['actor'],$job['action']);
                if(!history_admin_static_reader_routed($fresh))throw new HistoryAdminError(503,'reader_route_changed');
                history_admin_execute_release($fresh,$pub,$job['action'],$payload);
            });
        }catch(HistoryAdminError $e){
            $error=in_array($e->getMessage(),['forbidden','owner_only','conflict','reader_route_changed'],true)?$e->getMessage():'operation_failed';
        }catch(Throwable){$error='operation_failed';}
        // Reconcile journaled reader switches; never re-run an interrupted job.
        $releases=$pub->status($owner);
        history_admin_queue_change($cfg,static function(array &$state)use($job,$error,$releases){
            if(($state['job']['id']??null)!==$job['id'])throw new RuntimeException('Worker request changed');
            $state['job']['status']=$error===null?'done':'failed';
            $state['job']['error']=$error;
            $state['heartbeat']=time();$state['releases']=$releases;
            return null;
        });
    },false);
}
