<?php
declare(strict_types=1);
// Install only as public_html/support-stars.php. All state stays outside web root.
ini_set('display_errors', '0');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
function end_request(int $status): never { http_response_code($status); exit; }
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') end_request(404);
$private = dirname(__DIR__) . '/private_html/history-stars';
$configFile = $private . '/credentials.json';
if (!is_readable($configFile)) end_request(503);
$config = json_decode((string)@file_get_contents($configFile), true);
$key = $config['secret'] ?? null;
$sent = $_SERVER['HTTP_X_TELEGRAM_BOT_API_SECRET_TOKEN'] ?? '';
if (!is_string($key) || !preg_match('/\A[A-Za-z0-9_-]{43,128}\z/', $key)) end_request(503);
if (!is_string($sent) || strlen($sent) > 128 || !hash_equals($key, $sent)) end_request(403);
unset($key,$sent);
$input=file_get_contents('php://input',false,null,0,131073);
if (!is_string($input)||strlen($input)<2||strlen($input)>131072) end_request(400);
$update=json_decode($input,true);
if (!is_array($update)) end_request(400);
if (!preg_match('/\A[0-9]+:[A-Za-z0-9_-]+\z/',$config['token']??'') ||
    ($config['bot']??'')!=='history_three_years_bot' ||
    !preg_match('#\Ahttps://t\.me/[A-Za-z0-9_]{5,32}\z#',$config['contact']??'')) end_request(503);
umask(0077);
require __DIR__.'/support-stars-core.php';
try {
    $db=stars_db($private.'/donations.sqlite3');
    stars_handle($update,$db,$config,fn($method,$params)=>stars_api($config['token'],$method,$params,$private.'/delivery-error.json'));
} catch (Throwable) { error_log('HIStory support: webhook update failed'); end_request(503); }
end_request(200);
