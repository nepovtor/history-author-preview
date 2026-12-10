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
unset($config, $key, $sent);
$input = file_get_contents('php://input', false, null, 0, 131073);
if (!is_string($input) || strlen($input) < 2 || strlen($input) > 131072) end_request(400);
if (!function_exists('proc_open')) end_request(503);
$process = @proc_open(['/usr/bin/python3', $private . '/cloudways_worker.py'],
    [0=>['pipe','r'],1=>['file','/dev/null','a'],2=>['file','/dev/null','a']], $pipes, $private);
if (!is_resource($process)) end_request(503);
$length = fwrite($pipes[0], $input);
fclose($pipes[0]);
$code = proc_close($process);
if ($length !== strlen($input)) end_request(503);
end_request(match ($code) {0=>200,2=>400,default=>503});
