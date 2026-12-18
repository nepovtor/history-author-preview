<?php
declare(strict_types=1);

/**
 * Aggregate-only reporting. This file has no HTTP dispatch or startup side effects.
 * Configure all SQLite files outside both the checkout and the PHP document root.
 */
function history_reporting_private_path(mixed $value, bool $existing): ?string {
    if (!is_string($value) || $value === '' || $value[0] !== '/' || str_contains($value, "\0")) {
        return null;
    }
    $parent = realpath(dirname($value));
    if ($parent === false || !is_dir($parent)) {
        return null;
    }
    $candidate = rtrim($parent, DIRECTORY_SEPARATOR).DIRECTORY_SEPARATOR.basename($value);
    $resolved = realpath($candidate);
    if ($resolved !== false) {
        if (!is_file($resolved) || !is_readable($resolved)) {
            return null;
        }
    } elseif ($existing || is_link($candidate)) {
        return null;
    }

    $root = $_SERVER['DOCUMENT_ROOT'] ?? '';
    foreach ([realpath(__DIR__.'/..'), is_string($root) && $root !== '' ? realpath($root) : false] as $public) {
        if ($public === false) {
            continue;
        }
        $prefix = rtrim($public, DIRECTORY_SEPARATOR).DIRECTORY_SEPARATOR;
        if (str_starts_with($candidate, $prefix)
            || ($resolved !== false && str_starts_with($resolved, $prefix))) {
            return null;
        }
    }
    return $resolved === false ? $candidate : $resolved;
}

function history_reporting_readonly(string $file): PDO {
    $db = new PDO('sqlite:'.$file, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::SQLITE_ATTR_OPEN_FLAGS => PDO::SQLITE_OPEN_READONLY,
    ]);
    $db->exec('PRAGMA busy_timeout=1000');
    $db->exec('PRAGMA query_only=ON');
    $db->exec('PRAGMA trusted_schema=OFF');
    return $db;
}

function history_reporting_visits(array $config): array {
    $empty = ['enabled' => false, 'rows' => [], 'totalVisits' => 0, 'totalViews' => 0];
    if (($config['visits_enabled'] ?? false) !== true
        || ($file = history_reporting_private_path($config['visits_db'] ?? null, true)) === null) {
        return $empty;
    }
    try {
        $db = history_reporting_readonly($file);
        $db->beginTransaction();
        $total = $db->query('SELECT COALESCE(SUM(visits),0) AS visits, COALESCE(SUM(views),0) AS views
            FROM history_visits_daily')->fetch(PDO::FETCH_ASSOC);
        $daily = $db->query('SELECT date, visits, views FROM history_visits_daily ORDER BY date DESC LIMIT 90')
            ->fetchAll(PDO::FETCH_ASSOC);
        $db->commit();

        return [
            'enabled' => true,
            'rows' => array_map(static fn(array $item): array => [
                'date' => $item['date'],
                'visits' => (int)$item['visits'],
                'views' => (int)$item['views'],
            ], array_reverse($daily)),
            'totalVisits' => (int)$total['visits'],
            'totalViews' => (int)$total['views'],
        ];
    } catch (Throwable) {
        return $empty;
    }
}

function history_reporting_donations(array $config): array {
    $empty = ['enabled' => false, 'rows' => [], 'totalStars' => 0, 'totalDonations' => 0, 'recent' => []];
    if (($file = history_reporting_private_path($config['stars_db'] ?? null, true)) === null) {
        return $empty;
    }
    try {
        $db = history_reporting_readonly($file);
        $db->beginTransaction();
        $settled = ' FROM donations WHERE charge IS NOT NULL AND paid IS NOT NULL';
        $total = $db->query('SELECT COALESCE(SUM(amount),0) AS amount, COUNT(*) AS count'.$settled)
            ->fetch(PDO::FETCH_ASSOC);
        $daily = $db->query("SELECT strftime('%Y-%m-%d', paid, 'unixepoch') AS date, SUM(amount) AS amount".$settled
            .' GROUP BY date HAVING date IS NOT NULL ORDER BY date DESC LIMIT 90')->fetchAll(PDO::FETCH_ASSOC);
        $recent = $db->query("SELECT strftime('%Y-%m-%dT%H:%M:%SZ', paid, 'unixepoch') AS date, amount".$settled
            .' AND date IS NOT NULL ORDER BY paid DESC, amount DESC LIMIT 30')->fetchAll(PDO::FETCH_ASSOC);
        $db->commit();

        return [
            'enabled' => true,
            'rows' => array_map(static fn(array $item): array => [
                'date' => $item['date'],
                'amount' => (int)$item['amount'],
            ], array_reverse($daily)),
            'totalStars' => (int)$total['amount'],
            'totalDonations' => (int)$total['count'],
            'recent' => array_map(static fn(array $item): array => [
                'date' => $item['date'],
                'amount' => (int)$item['amount'],
            ], $recent),
        ];
    } catch (Throwable) {
        return $empty;
    }
}

function history_admin_reporting(array $config): array {
    return ['visits' => history_reporting_visits($config), 'donations' => history_reporting_donations($config)];
}

/** Run only after the caller has gated opt-in, same-origin, DNT and GPC. */
function history_reporting_record_visit(array $config, string $token, ?int $now = null): bool {
    $key = $config['visits_hmac_key'] ?? null;
    if (($config['visits_enabled'] ?? false) !== true || !is_string($key) || strlen($key) < 32
        || !preg_match('/\A[0-9a-f]{32}\z/D', $token)
        || ($file = history_reporting_private_path($config['visits_db'] ?? null, false)) === null) {
        return false;
    }
    $now ??= time();
    $seen = hash_hmac('sha256', 'history-visit-v1:'.$token, $key);
    $db = null;
    $transaction = false;
    try {
        // No user-controlled filenames. Restrict permissions on newly created DBs.
        $previousUmask = umask(0077);
        try {
            $db = new PDO('sqlite:'.$file, null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
        } finally {
            umask($previousUmask);
        }
        $db->exec('PRAGMA busy_timeout=1000');
        $db->exec('PRAGMA trusted_schema=OFF');
        $db->exec('BEGIN IMMEDIATE');
        $transaction = true;
        $db->exec('CREATE TABLE IF NOT EXISTS history_visits_daily (
            date TEXT PRIMARY KEY, visits INTEGER NOT NULL, views INTEGER NOT NULL
        ) WITHOUT ROWID');
        $db->exec('CREATE TABLE IF NOT EXISTS history_visits_seen (
            token_hmac TEXT PRIMARY KEY, expires_at INTEGER NOT NULL
        ) WITHOUT ROWID');
        $db->exec('CREATE INDEX IF NOT EXISTS history_visits_expiry ON history_visits_seen(expires_at)');
        $db->exec('PRAGMA secure_delete=ON');
        $prune = $db->prepare('DELETE FROM history_visits_seen WHERE expires_at <= ?');
        $prune->execute([$now]);
        $insert = $db->prepare('INSERT OR IGNORE INTO history_visits_seen(token_hmac,expires_at) VALUES(?,?)');
        $insert->execute([$seen, $now + 86400]);
        $counts = $db->prepare('INSERT INTO history_visits_daily(date,visits,views) VALUES(?,?,1)
            ON CONFLICT(date) DO UPDATE SET visits=visits+excluded.visits, views=views+1');
        $counts->execute([gmdate('Y-m-d', $now), $insert->rowCount()]);
        $db->exec('COMMIT');
        return true;
    } catch (Throwable) {
        if ($transaction) {
            try {
                $db?->exec('ROLLBACK');
            } catch (Throwable) {
                // Reporting failures must never affect the reader.
            }
        }
        return false;
    }
}
