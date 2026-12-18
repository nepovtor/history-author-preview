<?php
declare(strict_types=1);
require __DIR__.'/../../admin/visit-collector.php';
require __DIR__.'/../../support-stars-storage.php';

function same_value(mixed $actual, mixed $expected, string $label): void {
    if ($actual !== $expected) {
        throw new RuntimeException($label.': '.var_export($actual, true).' !== '.var_export($expected, true));
    }
}

$dir = sys_get_temp_dir().'/history-admin-reporting-'.bin2hex(random_bytes(12));
if (!mkdir($dir, 0700)) {
    throw new RuntimeException('Temporary test directory unavailable');
}
try {
    same_value(history_admin_reporting([]), [
        'visits' => ['enabled' => false, 'rows' => [], 'totalVisits' => 0, 'totalViews' => 0],
        'donations' => ['enabled' => false, 'rows' => [], 'totalStars' => 0, 'totalDonations' => 0, 'recent' => []],
    ], 'disabled defaults');

    $starFile = $dir.'/stars.sqlite';
    $stars = stars_db($starFile);
    $day = strtotime('2026-12-18T23:59:55Z');
    $write = $stars->prepare('INSERT INTO donations(id,uid,amount,created,checkout,charge,paid,update_id)
        VALUES (:id,:uid,:amount,:created,:checkout,:charge,:paid,:update)');
    foreach ([
        ['a', 41763, 5, $day-90, 'checkout-a', 'charge-a', $day, 1],
        ['b', 41763, 8, $day-100, 'checkout-b', 'charge-b', $day+1, 2],
        ['c', 31942, 12, $day-50, 'checkout-c', 'charge-c', $day+5, 3],
        ['d', 22222, 100, $day, 'checkout-d', 'charge-d', null, 4],
        ['e', 12345, 200, $day, 'checkout-e', null, $day, 5],
        ['f', 12345, 300, $day, 'checkout-f', null, null, 6],
    ] as [$id,$uid,$amount,$created,$checkout,$charge,$paid,$update]) {
        $write->execute(compact('id','uid','amount','created','checkout','charge','paid','update'));
    }
    $write = null; $stars = null;
    $original = hash_file('sha256', $starFile);
    $donations = history_admin_reporting(['stars_db' => $starFile])['donations'];
    same_value($donations, [
        'enabled' => true, 'rows' => [
            ['date' => '2026-12-18', 'amount' => 13],
            ['date' => '2026-12-19', 'amount' => 12],
        ], 'totalStars' => 25, 'totalDonations' => 3, 'recent' => [
            ['date' => '2026-12-19T00:00:00Z', 'amount' => 12],
            ['date' => '2026-12-18T23:59:56Z', 'amount' => 8],
            ['date' => '2026-12-18T23:59:55Z', 'amount' => 5],
        ],
    ], 'settled Stars only, aggregate fields only');
    $readonly = history_reporting_readonly($starFile);
    try {
        $readonly->exec('UPDATE donations SET amount=0');
        throw new RuntimeException('The reporting connection permitted a write');
    } catch (PDOException) {
        same_value(hash_file('sha256', $starFile), $original, 'read-only Stars database unchanged');
    }
    $readonly = null;
    same_value(history_admin_reporting(['stars_db' => $dir.'/nonexistent.sqlite'])['donations']['enabled'], false, 'missing Stars file');
    same_value(file_exists($dir.'/nonexistent.sqlite'), false, 'reporting never creates a Stars database');
    touch($dir.'/broken.sqlite');
    same_value(history_admin_reporting(['stars_db' => $dir.'/broken.sqlite'])['donations']['enabled'], false, 'invalid Stars schema');
    $prevRoot = $_SERVER['DOCUMENT_ROOT'] ?? null;
    $_SERVER['DOCUMENT_ROOT'] = $dir;
    same_value(history_admin_reporting(['stars_db' => $starFile])['donations']['enabled'], false, 'public database path refused');
    if ($prevRoot === null) { unset($_SERVER['DOCUMENT_ROOT']); } else { $_SERVER['DOCUMENT_ROOT'] = $prevRoot; }

    $visitFile = $dir.'/visit.sqlite';
    $config = [
        'visits_db' => $visitFile, 'visits_enabled' => true,
        'visits_hmac_key' => str_repeat('example for fixture only;', 2),
        'visits_origin' => 'https://history.example.test',
    ];
    $server = [
        'REQUEST_METHOD' => 'POST', 'HTTP_ORIGIN' => $config['visits_origin'],
        'HTTP_SEC_FETCH_SITE' => 'same-origin', 'CONTENT_TYPE' => 'application/json; charset=UTF-8',
    ];
    $a = str_repeat('a', 32); $b = str_repeat('b', 32);
    $body = json_encode(['consent' => true, 'session' => $a], JSON_THROW_ON_ERROR);
    foreach ([
        ['HTTP_DNT' => '1'], ['HTTP_DNT' => 'yes'], ['HTTP_SEC_GPC' => '1'],
        ['HTTP_ORIGIN' => 'https://other.invalid'], ['HTTP_ORIGIN' => 'null'],
        ['HTTP_SEC_FETCH_SITE' => 'cross-site'], ['REQUEST_METHOD' => 'GET'], ['CONTENT_TYPE' => 'text/plain'],
    ] as $override) {
        same_value(history_visits_collect($config, $override + $server, $body), false, 'private request flags respected');
    }
    foreach ([
        '{"consent":false,"session":"'.str_repeat('a', 32).'"}',
        '{"consent":true,"session":"not-a-random-id"}',
        '{"consent":true,"session":"'.str_repeat('a', 32).'","url":"/not-collected"}',
        str_repeat('a', 257), 'invalid-json',
    ] as $denied) {
        same_value(history_visits_collect($config, $server, $denied), false, 'invalid or unconsented payload rejected');
    }
    same_value(history_visits_collect(['visits_enabled' => false] + $config, $server, $body), false, 'deployment disabled');
    same_value(file_exists($visitFile), false, 'rejected requests do not create a database');

    same_value(history_reporting_record_visit($config, $a, $day), true, 'first view starts visit');
    same_value(history_reporting_record_visit($config, $a, $day+1), true, 'same visit gets second view');
    same_value(history_reporting_record_visit($config, $b, $day+2), true, 'other anonymous session starts new visit');
    same_value(history_reporting_record_visit($config, $a, $day+5), true, 'cross-midnight view does not start another visit');
    same_value(history_reporting_record_visit($config, $a, $day+86400), true, '24h TTL resets visit');
    same_value(history_reporting_visits($config), [
        'enabled' => true, 'rows' => [
            ['date' => '2026-12-18', 'visits' => 2, 'views' => 3],
            ['date' => '2026-12-19', 'visits' => 1, 'views' => 2],
        ], 'totalVisits' => 3, 'totalViews' => 5,
    ], 'per-UTC-day views separate from visits');
    same_value(history_reporting_visits(['visits_enabled' => false] + $config)['enabled'], false, 'disabled reporting');
    $anonymous = history_reporting_readonly($visitFile);
    $seen = $anonymous->query('SELECT token_hmac,expires_at FROM history_visits_seen ORDER BY expires_at')
        ->fetchAll(PDO::FETCH_ASSOC);
    same_value($seen, [
        ['token_hmac' => hash_hmac('sha256', 'history-visit-v1:'.$b, $config['visits_hmac_key']), 'expires_at' => $day+2+86400],
        ['token_hmac' => hash_hmac('sha256', 'history-visit-v1:'.$a, $config['visits_hmac_key']), 'expires_at' => $day+172800],
    ], 'only HMAC and expiration are retained');
    $anonymous = null;
    $dbBytes = file_get_contents($visitFile);
    same_value(str_contains($dbBytes, $a) || str_contains($dbBytes, $b), false, 'not storing the raw session value');
    same_value(fileperms($visitFile) & 0077, 0, 'owner-only mode for new DB');
    same_value(history_visits_collect($config, $server, $body), true, 'collector accepts same-origin opt-in');
    same_value(history_reporting_visits($config)['totalViews'], 6, 'accepted collector increments page view');

    echo "PASS admin reporting: aggregate-only Stars, read-only DB, separate anonymous views/visits, 24h expiry, private defaults and DNT/GPC shielding\n";
} finally {
    foreach (glob($dir.'/*') ?: [] as $file) {
        unlink($file);
    }
    rmdir($dir);
}
