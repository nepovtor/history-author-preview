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
    is_link($dest) || file_exists($dest.'/credentials.json')) done(404);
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
if (!is_array($x) || count($x)!==6 || ($x['bot']??'')!=='history_three_years_bot' ||
    !preg_match('/\A[0-9]+:[A-Za-z0-9_-]+\z/', $x['token']??'') ||
    !preg_match('/\A[A-Za-z0-9_-]{43,128}\z/', $x['secret']??'') ||
    !preg_match('#\Ahttps://t\.me/[A-Za-z0-9_]{5,32}\z#',$x['contact']??'') ||
    ($x['accept_new']??null)!==true || !is_int($x['issued_at']??null) ||
    abs(time()-$x['issued_at'])>180) done(400);
if (!function_exists('proc_open') || !is_executable('/usr/bin/python3')) done(503);
umask(0077);
if ((!is_dir($dest) && !@mkdir($dest,0700)) || !is_writable($dest)) done(503);
$lock=@fopen($dest.'/.setup.lock','c');
if (!$lock || !flock($lock,LOCK_EX|LOCK_NB)) done(409);
if (file_exists($dest.'/credentials.json')) done(404);
foreach (['supportbot.py','cloudways_worker.py'] as $name) {
    if (!@copy(__DIR__.'/ops/stars/'.$name,$dest.'/'.$name)) done(503);
    @chmod($dest.'/'.$name,0600);
}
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
