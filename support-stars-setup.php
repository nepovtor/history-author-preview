<?php
declare(strict_types=1);
// One-time app-scoped setup. No secrets live in this source.
ini_set('display_errors', '0');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
function done(int $status): never { http_response_code($status); exit; }
if (($_SERVER['HTTP_HOST'] ?? '') !== 'historyflota.dpdns.org' ||
    ($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || time() > 1796937908) done(404);
$privateRoot=realpath(dirname(__DIR__).'/private_html');
$dest=$privateRoot.'/history-stars';
if (!$privateRoot || str_starts_with($privateRoot.'/', __DIR__.'/') ||
    is_link($dest)) done(404);
$raw=file_get_contents('php://input',false,null,0,4097);
$sig=base64_decode($_SERVER['HTTP_X_HISTORY_SETUP_SIGNATURE'] ?? '',true);
if (!is_string($raw) || strlen($raw)>4096 || !$sig || strlen($sig)>128) done(404);
$public=<<<'KEY'
-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE8Dfudm19mQfxQy9UKEjICglo6iBj
/h+jvbLw8ZMv9NMFbjkSlCjeszAmdvDzrtBIDoBFDQvp4B1AH8ZKEwr/Tg==
-----END PUBLIC KEY-----
KEY;
if (openssl_verify($raw,$sig,$public,OPENSSL_ALGO_SHA256)!==1) done(404);
$x=json_decode($raw,true);
if (is_file($dest.'/credentials.json')) {
    if (!is_array($x)||count($x)!==2||($x['probe']??null)!=='delivery'||
        !is_int($x['issued_at']??null)||abs(time()-$x['issued_at'])>120) done(404);
    $active=json_decode((string)@file_get_contents($dest.'/credentials.json'),true);
    if(!is_array($active)||!preg_match('/\A[0-9]+:[A-Za-z0-9_-]+\z/',$active['token']??''))done(503);
    $ch=curl_init('https://api.telegram.org/bot'.$active['token'].'/getMe');
    curl_setopt_array($ch,[CURLOPT_IPRESOLVE=>CURL_IPRESOLVE_V4,CURLOPT_RETURNTRANSFER=>true,CURLOPT_FOLLOWLOCATION=>false,CURLOPT_TIMEOUT_MS=>6000]);
    $out=curl_exec($ch);
    $errno=curl_errno($ch);
    $status=(int)curl_getinfo($ch,CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    $tg=is_string($out)?json_decode($out,true):null;
    $counts=null;
    try{
        $db=new PDO('sqlite:'.$dest.'/donations.sqlite3');
        $counts=$db->query('SELECT COUNT(*) AS orders,COUNT(charge) AS paid FROM donations')->fetch(PDO::FETCH_ASSOC);
    }catch(Throwable){}
    $last=is_file($dest.'/delivery-error.json')?json_decode((string)@file_get_contents($dest.'/delivery-error.json'),true):null;
    header('Content-Type: application/json');
    echo json_encode(['telegram_http'=>$status,'telegram_errno'=>$errno,'bot_ok'=>($tg['result']['username']??null)==='history_three_years_bot','counts'=>$counts,'last_error'=>$last]);
    exit;
}

if (!is_array($x) || count($x)!==6 || ($x['bot']??'')!=='history_three_years_bot' ||
    !preg_match('/\A[0-9]+:[A-Za-z0-9_-]+\z/', $x['token']??'') ||
    !preg_match('/\A[A-Za-z0-9_-]{43,128}\z/', $x['secret']??'') ||
    !preg_match('#\Ahttps://t\.me/[A-Za-z0-9_]{5,32}\z#',$x['contact']??'') ||
    ($x['accept_new']??null)!==true || !is_int($x['issued_at']??null) ||
    abs(time()-$x['issued_at'])>180) done(400);
if (!extension_loaded('pdo_sqlite') || !function_exists('curl_init')) done(424);
umask(0077);
if ((!is_dir($dest) && !@mkdir($dest,0700)) || !is_writable($dest)) done(503);
$lock=@fopen($dest.'/.setup.lock','c');
if (!$lock || !flock($lock,LOCK_EX|LOCK_NB)) done(409);
if (file_exists($dest.'/credentials.json')) done(404);
if (dirname($privateRoot)!==dirname(__DIR__)) done(409);
unset($x['issued_at']);
$cfg=json_encode($x,JSON_THROW_ON_ERROR);
$f=@fopen($dest.'/credentials.stage','xb');
if (!$f) done(503);
$n=fwrite($f,$cfg);
fclose($f);
if ($n!==strlen($cfg) || !@chmod($dest.'/credentials.stage',0600) ||
    !@rename($dest.'/credentials.stage',$dest.'/credentials.json')) {
    @unlink($dest.'/credentials.stage');
    done(503);
}
done(204);
