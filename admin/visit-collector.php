<?php
declare(strict_types=1);

require_once __DIR__.'/reporting.php';

function history_visits_origin(mixed $value): ?string {
    if (!is_string($value) || !preg_match('~\Ahttps?://[a-zA-Z0-9.\-:\[\]]+\z~D', $value)) {
        return null;
    }
    $parts = parse_url($value);
    $host = $parts['host'] ?? '';
    if ($host === '' || (($parts['scheme'] ?? '') !== 'https'
        && !in_array($host, ['localhost', '127.0.0.1', '[::1]'], true))) {
        return null;
    }
    return $value;
}

/** Load a dedicated metrics-only JSON file. Does not load the admin login or Stars config. */
function history_visits_environment_settings(): array {
    $path = getenv('HISTORY_VISITS_CONFIG');
    if ($path === false) {
        // Cloudways Flexible may clear FPM environment variables. Use only the fixed
        // app-private location, never a path provided by a request or a public file.
        $app = realpath(dirname(__DIR__, 2));
        if ($app !== false && is_dir($app.'/private_html')) {
            $path = $app.'/private_html/history-visits/config.json';
        }
    }
    $file = history_reporting_private_path($path, true);
    $mode = $file === null ? false : @fileperms($file);
    if ($file === null || !is_string($path) || $file !== $path || is_link($path)
        || $mode === false || ($mode & 0077) !== 0) {
        return [];
    }
    try {
        $json = @file_get_contents($file, false, null, 0, 8193);
        if (!is_string($json) || strlen($json) > 8192) {
            return [];
        }
        $config = json_decode($json, true, 8, JSON_THROW_ON_ERROR);
        return is_array($config) ? $config : [];
    } catch (Throwable) {
        return [];
    }
}

function history_visits_client_allowed(array $server): bool {
    return !in_array($server['HTTP_DNT'] ?? null, ['1', 'yes'], true)
        && ($server['HTTP_SEC_GPC'] ?? null) !== '1';
}

function history_visits_capability(array $config, array $server): bool {
    $origin = history_visits_origin($config['visits_origin'] ?? null);
    $host = $server['HTTP_HOST'] ?? '';
    $key = $config['visits_hmac_key'] ?? null;
    if ($origin === null || !is_string($host) || !is_string($key) || strlen($key) < 32
        || ($config['visits_enabled'] ?? false) !== true || !history_visits_client_allowed($server)
        || ($server['HTTP_SEC_FETCH_SITE'] ?? 'same-origin') !== 'same-origin'
        || ($server['HTTP_ORIGIN'] ?? $origin) !== $origin
        || history_reporting_private_path($config['visits_db'] ?? null, false) === null) {
        return false;
    }
    // Do not infer TLS from spoofable forwarding headers. Configure HTTPS in the PHP host.
    $https = in_array(strtolower((string)($server['HTTPS'] ?? '')), ['1', 'on'], true)
        || (string)($server['SERVER_PORT'] ?? '') === '443';
    if (!$https && PHP_SAPI !== 'cli-server') {
        return false;
    }
    return ($https ? 'https://' : 'http://').strtolower($host) === $origin;
}

function history_visits_request_allowed(array $config, array $server): bool {
    if (($config['visits_enabled'] ?? false) !== true || ($server['REQUEST_METHOD'] ?? '') !== 'POST'
        || !history_visits_client_allowed($server)
        || ($origin = history_visits_origin($config['visits_origin'] ?? null)) === null
        || ($server['HTTP_ORIGIN'] ?? null) !== $origin
        || ($server['HTTP_SEC_FETCH_SITE'] ?? 'same-origin') !== 'same-origin') {
        return false;
    }
    $type = $server['CONTENT_TYPE'] ?? '';
    return is_string($type) && strtolower(trim(explode(';', $type, 2)[0])) === 'application/json';
}

function history_visits_collect(array $config, array $server, string $body): bool {
    if (!history_visits_request_allowed($config, $server) || strlen($body) > 256) {
        return false;
    }
    try {
        $payload = json_decode($body, true, 4, JSON_THROW_ON_ERROR);
    } catch (Throwable) {
        return false;
    }
    if (!is_array($payload) || count($payload) !== 2 || ($payload['consent'] ?? false) !== true
        || !is_string($payload['session'] ?? null)) {
        return false;
    }
    return history_reporting_record_visit($config, $payload['session']);
}
