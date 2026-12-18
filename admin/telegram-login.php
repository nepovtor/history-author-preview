<?php
declare(strict_types=1);
if(!defined('HISTORY_ADMIN_APP')){http_response_code(404);exit;}

const HISTORY_ADMIN_TG_TTL=300;
const HISTORY_ADMIN_TG_BOT='https://t.me/history_editorial_bot?start=admin_';

function history_admin_tg_config(array $cfg):?array {
    $settings=$cfg['telegram_login']??null;
    if(!is_array($settings)||($settings['enabled']??false)!==true
        ||!is_int($settings['owner_id']??null)||$settings['owner_id']<1||$settings['owner_id']>=4503599627370496
        ||!is_string($settings['key']??null)||preg_match('/\A[a-f0-9]{64}\z/',$settings['key'])!==1)return null;
    return $settings;
}
// Read only the active author role, never the questionnaire or other private records.
function history_admin_tg_subject(array $cfg,array $settings,int $uid):?string {
    if($uid===$settings['owner_id'])return 'owner';
    if(($settings['author_enabled']??false)!==true||$uid<1)return null;
    try{
        if(!history_admin_author_permissions($cfg)['grants']['access'])return null;
        $file=$settings['editorial_db']??dirname(__DIR__,2).'/private_html/history-editorial/responses.sqlite3';
        $db=new PDO('sqlite:'.history_admin_private_path($file,false),null,null,[
            PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::SQLITE_ATTR_OPEN_FLAGS=>PDO::SQLITE_OPEN_READONLY]);
        $db->exec('PRAGMA busy_timeout=1000');
        return history_admin_tg_query($db,"SELECT 1 FROM editorial_roles WHERE role='author' AND uid=?",[$uid])->fetchColumn()!==false?'author':null;
    }catch(Throwable){return null;}
}
function history_admin_tg_db(array $cfg):PDO {
    $file=$cfg['private_root'].'/telegram-login.sqlite3';
    if(is_link($file)||(file_exists($file)&&(!is_file($file)||(fileperms($file)&0077)!==0)))
        throw new RuntimeException('Unsafe Telegram login storage');
    $db=new PDO('sqlite:'.$file,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
    $db->exec('PRAGMA busy_timeout=1000');
    $db->exec('CREATE TABLE IF NOT EXISTS challenges_v2 (
        digest TEXT PRIMARY KEY, expires INTEGER NOT NULL, uid INTEGER, role TEXT,
        attempts INTEGER NOT NULL DEFAULT 0, bucket TEXT NOT NULL)');
    return $db;
}
function history_admin_tg_query(PDO $db,string $sql,array $args):PDOStatement {
    $q=$db->prepare($sql);$q->execute($args);return $q;
}
function history_admin_tg_atomic(PDO $db,callable $fn):mixed {
    $db->exec('BEGIN IMMEDIATE');
    try{$result=$fn();$db->exec('COMMIT');return $result;}
    catch(Throwable $e){$db->exec('ROLLBACK');throw $e;}
}
function history_admin_tg_digest(string $challenge,array $settings):string {
    return hash_hmac('sha256','challenge:'.$settings['owner_id'].':'.$challenge,$settings['key']);
}
function history_admin_tg_code(array $cfg,string $challenge,array $settings,int $uid,string $role):string {
    $epoch=$role==='author'?history_admin_author_permissions($cfg)['access_epoch']:'';
    $bytes=hash_hmac('sha256','code:'.$uid.':'.$role.':'.$epoch.':'.$challenge,$settings['key'],true);
    return sprintf('%08d',unpack('N',substr($bytes,0,4))[1]%100000000);
}
function history_admin_tg_begin(array $cfg,array $settings):void {
    $db=history_admin_tg_db($cfg);
    $now=time();$existing=$_SESSION['tg_challenge']??null;
    if(is_string($existing)&&($_SESSION['tg_expires']??0)>$now){
        $q=history_admin_tg_query($db,'SELECT 1 FROM challenges_v2 WHERE digest=? AND expires>? AND attempts<5',
            [history_admin_tg_digest($existing,$settings),$now]);
        if($q->fetchColumn())return;
    }
    $challenge=bin2hex(random_bytes(24));
    $digest=history_admin_tg_digest($challenge,$settings);
    $bucket=hash_hmac('sha256','rate:'.($_SERVER['REMOTE_ADDR']??''),$settings['key']);
    $expires=$now+HISTORY_ADMIN_TG_TTL;
    history_admin_tg_atomic($db,static function()use($db,$now,$digest,$bucket,$expires):void{
        history_admin_tg_query($db,'DELETE FROM challenges_v2 WHERE expires<=?',[$now]);
        $count=(int)history_admin_tg_query($db,'SELECT COUNT(*) FROM challenges_v2 WHERE bucket=?',[$bucket])->fetchColumn();
        if($count>=10||(int)$db->query('SELECT COUNT(*) FROM challenges_v2')->fetchColumn()>=500)
            throw new HistoryAdminError(429,'telegram_throttled');
        history_admin_tg_query($db,'INSERT INTO challenges_v2 (digest,expires,bucket) VALUES(?,?,?)',[$digest,$expires,$bucket]);
    });
    $_SESSION['tg_challenge']=$challenge;$_SESSION['tg_expires']=$expires;
}
// Called only after the webhook has authenticated the private chat and checked the editorial role.
function history_admin_tg_issue(array $cfg,int $uid,string $role,string $challenge):?string {
    $settings=history_admin_tg_config($cfg);
    if($settings===null||preg_match('/\A[a-f0-9]{48}\z/',$challenge)!==1
        ||history_admin_tg_subject($cfg,$settings,$uid)!==$role)return null;
    $q=history_admin_tg_query(history_admin_tg_db($cfg),
        'UPDATE challenges_v2 SET uid=?,role=? WHERE digest=? AND expires>? AND attempts<5 AND (uid IS NULL OR (uid=? AND role=?))',
        [$uid,$role,history_admin_tg_digest($challenge,$settings),time(),$uid,$role]);
    return $q->rowCount()===1?history_admin_tg_code($cfg,$challenge,$settings,$uid,$role):null;
}
function history_admin_tg_finish(array $cfg,array $settings,mixed $code):void {
    $challenge=$_SESSION['tg_challenge']??null;
    if(!is_string($challenge)||($_SESSION['tg_expires']??0)<=time())
        throw new HistoryAdminError(410,'telegram_expired');
    if(!is_string($code)||preg_match('/\A[0-9]{8}\z/',$code)!==1)
        throw new HistoryAdminError(401,'telegram_invalid');
    $db=history_admin_tg_db($cfg);$digest=history_admin_tg_digest($challenge,$settings);
    $result=history_admin_tg_atomic($db,static function()use($db,$digest,$code,$challenge,$settings,$cfg):array|string{
        $row=history_admin_tg_query($db,'SELECT expires,uid,role,attempts FROM challenges_v2 WHERE digest=?',[$digest])->fetch(PDO::FETCH_ASSOC);
        if(!$row||(int)$row['expires']<=time()||(int)$row['attempts']>=5)return 'telegram_expired';
        if($row['uid']===null)return 'telegram_unissued';
        $uid=(int)$row['uid'];$role=$row['role'];
        if(history_admin_tg_subject($cfg,$settings,$uid)!==$role)return 'telegram_expired';
        if(!hash_equals(history_admin_tg_code($cfg,$challenge,$settings,$uid,$role),$code)){
            history_admin_tg_query($db,'UPDATE challenges_v2 SET attempts=attempts+1 WHERE digest=?',[$digest]);
            return (int)$row['attempts']===4?'telegram_expired':'telegram_invalid';
        }
        // Keep the consumed row until expiry so replacing it cannot bypass rate limits.
        history_admin_tg_query($db,'UPDATE challenges_v2 SET attempts=5 WHERE digest=?',[$digest]);
        return [$uid,$role];
    });
    if($result==='telegram_expired')unset($_SESSION['tg_challenge'],$_SESSION['tg_expires']);
    if(is_string($result))throw new HistoryAdminError($result==='telegram_expired'?410:401,$result);
    history_admin_grant_session($cfg,$settings,$result[0],$result[1]);
}
