<?php
declare(strict_types=1);

// Owner-only first-run password setup. Nothing is enabled by deploying this file.
ini_set('display_errors', '0');
umask(0077);
header('Cache-Control: no-store, private');
header('Content-Type: text/html; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header('X-Frame-Options: DENY');
header('X-Robots-Tag: noindex, nofollow, noarchive');
header("Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");

function history_setup_missing(): never {
    http_response_code(404);
    exit;
}

function history_setup_location(): ?string {
    $site = __DIR__;
    $parent = dirname($site);
    $private = $parent.'/private_html/history-admin';
    if (basename($site) !== 'public_html' || realpath($site) !== $site || realpath($parent) !== $parent
        || realpath((string)($_SERVER['DOCUMENT_ROOT'] ?? '')) !== $site
        || realpath($private) !== $private || !is_dir($private) || (fileperms($private) & 0777) !== 0700) {
        return null;
    }
    $override = getenv('HISTORY_ADMIN_CONFIG');
    return $override === false || $override === $private.'/config.json' ? $private : null;
}

function history_setup_read(string $file, int $limit): ?stdClass {
    clearstatcache(true, $file);
    if (realpath($file) !== $file || !is_file($file) || !in_array(fileperms($file) & 07777, [0600, 0400], true)) {
        return null;
    }
    $raw = @file_get_contents($file, false, null, 0, $limit + 1);
    if (!is_string($raw) || strlen($raw) > $limit) {
        return null;
    }
    try {
        $parsed = json_decode($raw, false, 24, JSON_THROW_ON_ERROR);
        return $parsed instanceof stdClass ? $parsed : null;
    } catch (JsonException) {
        return null;
    }
}

function history_setup_inputs(string $dir): ?array {
    $config = history_setup_read($dir.'/config.json', 16384);
    $ticket = history_setup_read($dir.'/setup.json', 1024);
    $now = time();
    if ($config === null || ($config->enabled ?? false) !== true || ($config->setup_pending ?? false) !== true
        || property_exists($config, 'password_hash') || $ticket === null
        || !is_string($ticket->token_sha256 ?? null) || !preg_match('/\A[a-f0-9]{64}\z/D', $ticket->token_sha256)
        || !is_int($ticket->expires_at ?? null) || $ticket->expires_at <= $now || $ticket->expires_at > $now + 14400) {
        return null;
    }
    return [$config, $ticket];
}

/** Return true for real HTTPS and false only for an explicit built-in loopback fixture. */
function history_setup_transport(stdClass $config): ?bool {
    if (in_array(strtolower((string)($_SERVER['HTTPS'] ?? '')), ['on', '1'], true)) {
        return true;
    }
    if (PHP_SAPI === 'cli-server' && ($config->allow_loopback_http ?? false) === true
        && in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)
        && preg_match('/\A(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?\z/iD', $_SERVER['HTTP_HOST'] ?? '')) {
        return false;
    }
    return null;
}

function history_setup_cookie(string $name, string $value, int $expires, bool $secure): void {
    setcookie($name, $value, [
        'expires' => $expires, 'path' => '/', 'secure' => $secure, 'httponly' => true, 'samesite' => 'Strict',
    ]);
}

function history_setup_form(stdClass $ticket, string $cookie, bool $secure, string $message = '', int $status = 200): never {
    $now = time();
    $expires = min($ticket->expires_at, $now + 1200);
    $csrf = bin2hex(random_bytes(32));
    $proof = $csrf.'.'.$expires;
    history_setup_cookie($cookie, $proof.'.'.hash_hmac('sha256', 'history-setup-v1:'.$proof, $ticket->token_sha256), $expires, $secure);
    http_response_code($status);
    echo '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Настройка редакции HIStory</title><link rel="stylesheet" href="admin/admin.css"><script defer src="admin/setup.js"></script></head><body><main class="admin-login"><h1>Настройка редакции HIStory</h1><p>Задайте пароль владельца. После сохранения эта страница станет недоступна.</p>';
    if ($message !== '') {
        echo '<p role="alert">'.htmlspecialchars($message, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8').'</p>';
    }
    echo '<form method="post" action="history-admin-setup.php"><input type="hidden" name="csrf" value="'.$csrf.'"><label>Одноразовый код<input name="token" type="password" autocomplete="off" maxlength="64" required></label><label>Новый пароль<input name="password" type="password" autocomplete="new-password" maxlength="72" required aria-describedby="setup-password-help"></label><label>Повторите пароль<input name="confirm" type="password" autocomplete="new-password" maxlength="72" required></label><p id="setup-password-help">От 14 до 72 байт. Для длинного пароля лучше использовать латиницу.</p><button type="submit">Установить пароль</button></form></main></body></html>';
    exit;
}

function history_setup_csrf(stdClass $ticket, string $cookie, mixed $submitted): bool {
    $value = $_COOKIE[$cookie] ?? null;
    if (!is_string($submitted) || !is_string($value)
        || !preg_match('/\A([a-f0-9]{64})\.([0-9]{1,12})\.([a-f0-9]{64})\z/D', $value, $parts)
        || (int)$parts[2] <= time() || (int)$parts[2] > $ticket->expires_at
        || !hash_equals($parts[1], $submitted)) {
        return false;
    }
    return hash_equals(hash_hmac('sha256', 'history-setup-v1:'.$parts[1].'.'.$parts[2], $ticket->token_sha256), $parts[3]);
}

function history_setup_matches(stdClass $ticket, mixed $token): bool {
    return is_string($token) && preg_match('/\A[a-f0-9]{64}\z/D', $token)
        && hash_equals($ticket->token_sha256, hash('sha256', $token));
}

function history_setup_write(string $file, stdClass $config): void {
    $data = json_encode($config, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT | JSON_THROW_ON_ERROR)."\n";
    $tmp = dirname($file).'/.config.setup.'.bin2hex(random_bytes(16));
    $fp = @fopen($tmp, 'x+b');
    if ($fp === false) {
        throw new RuntimeException('Private update unavailable');
    }
    try {
        if (!@chmod($tmp, 0600) || @fwrite($fp, $data) !== strlen($data) || !@fflush($fp)
            || (function_exists('fsync') && !@fsync($fp)) || !@rename($tmp, $file)) {
            throw new RuntimeException('Private update unavailable');
        }
    } finally {
        fclose($fp);
        if (is_file($tmp)) {
            @unlink($tmp);
        }
    }
}

$method = $_SERVER['REQUEST_METHOD'] ?? '';
if (!in_array($method, ['GET', 'POST'], true) || ($_SERVER['QUERY_STRING'] ?? '') !== ''
    || ($dir = history_setup_location()) === null || ($input = history_setup_inputs($dir)) === null) {
    history_setup_missing();
}
[$config, $ticket] = $input;
$secure = history_setup_transport($config);
if ($secure === null) {
    history_setup_missing();
}
$cookie = $secure ? '__Host-HIStorySetup' : 'HIStorySetupFixture';
if ($method === 'GET') {
    history_setup_form($ticket, $cookie, $secure);
}
$origin = $_SERVER['HTTP_ORIGIN'] ?? null;
$expectedOrigin = ($secure ? 'https://' : 'http://').strtolower((string)($_SERVER['HTTP_HOST'] ?? ''));
$type = strtolower(trim(explode(';', (string)($_SERVER['CONTENT_TYPE'] ?? ''), 2)[0]));
if ($type !== 'application/x-www-form-urlencoded' || (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > 2048
    || ($origin !== null && $origin !== $expectedOrigin)
    || ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin') !== 'same-origin') {
    history_setup_missing();
}
$csrf = $_POST['csrf'] ?? null;
$token = $_POST['token'] ?? null;
$password = $_POST['password'] ?? null;
$confirm = $_POST['confirm'] ?? null;
if (!history_setup_csrf($ticket, $cookie, $csrf)) {
    history_setup_form($ticket, $cookie, $secure, 'Откройте страницу настройки заново.', 403);
}
if (!history_setup_matches($ticket, $token)) {
    history_setup_form($ticket, $cookie, $secure, 'Одноразовый код не подошёл.', 403);
}
if (!is_string($password) || !is_string($confirm) || strlen($password) < 14 || strlen($password) > 72
    || str_contains($password, "\0") || !hash_equals($password, $confirm)) {
    history_setup_form($ticket, $cookie, $secure, 'Пароли должны совпадать и содержать от 14 до 72 байт.', 422);
}

$lockPath = $dir.'/.setup.lock';
if (is_link($lockPath) || (file_exists($lockPath) && (!is_file($lockPath) || (fileperms($lockPath) & 07777) !== 0600))) {
    history_setup_missing();
}
$lock = @fopen($lockPath, 'c+b');
if ($lock === false) {
    history_setup_form($ticket, $cookie, $secure, 'Сейчас не удалось сохранить пароль. Попробуйте ещё раз.', 503);
}
if (!@flock($lock, LOCK_EX | LOCK_NB)) {
    fclose($lock);
    history_setup_form($ticket, $cookie, $secure, 'Настройка уже выполняется. Откройте страницу заново.', 409);
}
$result = 404;
try {
    $fresh = history_setup_location() === $dir ? history_setup_inputs($dir) : null;
    if ($fresh !== null && history_setup_transport($fresh[0]) === $secure
        && history_setup_matches($fresh[1], $token) && history_setup_csrf($fresh[1], $cookie, $csrf)) {
        [$latest, $newTicket] = $fresh;
        $latest->password_hash = password_hash($password, PASSWORD_DEFAULT);
        unset($latest->setup_pending);
        history_setup_write($dir.'/config.json', $latest);
        // Even if unlink is interrupted, the configured hash makes this ticket inert.
        @unlink($dir.'/setup.json');
        $result = 303;
    }
} catch (Throwable) {
    $result = 503;
} finally {
    flock($lock, LOCK_UN);
    fclose($lock);
}
if ($result === 303) {
    history_setup_cookie($cookie, '', 1, $secure);
    header('Location: history-admin.php', true, 303);
    exit;
}
if ($result === 503) {
    history_setup_form($ticket, $cookie, $secure, 'Сейчас не удалось сохранить пароль. Попробуйте ещё раз.', 503);
}
history_setup_missing();
