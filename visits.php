<?php
declare(strict_types=1);

require_once __DIR__.'/admin/visit-collector.php';

header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
http_response_code(204);

$method = $_SERVER['REQUEST_METHOD'] ?? '';
if (!in_array($method, ['GET', 'POST'], true) || !history_visits_client_allowed($_SERVER)) {
    exit;
}
$config = history_visits_environment_settings();
if (!history_visits_capability($config, $_SERVER)) {
    exit;
}
if ($method === 'GET') {
    http_response_code(200);
    header('Content-Type: application/json; charset=utf-8');
    echo '{"enabled":true}';
    exit;
}
// No cookies, IP, reader URL, or User-Agent is read or persisted here.
if (history_visits_request_allowed($config, $_SERVER)) {
    $body = file_get_contents('php://input', false, null, 0, 257);
    if (is_string($body)) {
        history_visits_collect($config, $_SERVER, $body);
    }
}
