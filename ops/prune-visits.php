<?php
declare(strict_types=1);
/** Optional host-side housekeeping when no page view has triggered expiry. Never serves HTTP. */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require_once __DIR__.'/../admin/visit-collector.php';

$config = history_visits_environment_settings();
$file = history_reporting_private_path($config['visits_db'] ?? null, true);
if ($file === null) {
    exit(0); // Nothing initialized, or disabled deployment with no config.
}
try {
    $db = new PDO('sqlite:'.$file, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::SQLITE_ATTR_OPEN_FLAGS => PDO::SQLITE_OPEN_READWRITE,
    ]);
    $db->exec('PRAGMA busy_timeout=1000');
    $db->exec('PRAGMA trusted_schema=OFF');
    $db->exec('PRAGMA secure_delete=ON');
    $prune = $db->prepare('DELETE FROM history_visits_seen WHERE expires_at <= ?');
    $prune->execute([time()]);
} catch (Throwable) {
    fwrite(STDERR, "Could not prune expired HIStory visit keys.\n");
    exit(1);
}
