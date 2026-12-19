<?php
declare(strict_types=1);

// Local staging only. Never install this entry point on any web server.
if (PHP_SAPI !== 'cli-server' || !in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)) {
    http_response_code(404);
    exit;
}
$fixture = getenv('HISTORY_READER_FIXTURE');
if ($fixture === false || realpath($fixture) !== $fixture || !str_starts_with(basename($fixture), 'history-editorial-e2e-')) {
    http_response_code(404);
    exit;
}
require dirname(__DIR__, 2).'/ops/reader-delivery.php';
$path = explode('?', $_SERVER['REQUEST_URI'] ?? '', 2)[0];
if ($path === '/history-admin.php') return false; // Fixture proves disjoint PHP routes.
HistoryReaderDelivery::serve($fixture.'/site', $fixture.'/private', $fixture.'/web');
