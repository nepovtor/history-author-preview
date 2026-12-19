<?php
declare(strict_types=1);

/** Optional static read adapter; only call from an explicitly configured router. */
final class HistoryReaderDelivery
{
    private const SHELL = [
        'index.html', 'chapter-2.html', 'manifest.webmanifest', 'offline-assets.json',
        'app.js', 'content.js', 'offline.js', 'reader-analytics.js', 'storage.js', 'styles.css', 'sw.js',
    ];
    private const MIME = [
        'html' => 'text/html; charset=utf-8', 'js' => 'application/javascript; charset=utf-8',
        'css' => 'text/css; charset=utf-8', 'json' => 'application/json; charset=utf-8',
        'webmanifest' => 'application/manifest+json; charset=utf-8', 'png' => 'image/png',
        'webp' => 'image/webp', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg',
    ];
    private const MAX_FILE = 16 * 1024 * 1024;

    private static function allowed(string $name): bool
    {
        return in_array($name, self::SHELL, true)
            || preg_match('~\Acontent/(?:index|compatibility|chapter-[a-z0-9-]{1,94})\.json\z~D', $name) === 1
            || preg_match('~\A(?:assets|icons|ui)/[a-zA-Z0-9][a-zA-Z0-9_-]{0,150}\.(?:webp|png|jpe?g)\z~D', $name) === 1;
    }

    private static function path(string $uri): ?string
    {
        if (strlen($uri) > 4096) return null;
        $path = explode('?', $uri, 2)[0];
        if ($path === '/') return 'index.html';
        if (!str_starts_with($path, '/')) return null;
        $name = substr($path, 1);
        return self::allowed($name) ? $name : null;
    }

    private static function within(string $path, string $parent): bool
    {
        return $path === $parent || str_starts_with($path, $parent.'/');
    }

    private static function disjoint(string $a, string $b): bool
    {
        return !self::within($a, $b) && !self::within($b, $a);
    }

    private static function directory(string $path): bool
    {
        return $path !== '/' && str_starts_with($path, '/')
            && realpath($path) === $path && is_dir($path);
    }

    private static function read(string $path, int $max): string
    {
        clearstatcache(true, $path);
        if (realpath($path) !== $path || !is_file($path) || is_link($path)) {
            throw new RuntimeException('Missing canonical release file');
        }
        $bytes = @file_get_contents($path, false, null, 0, $max+1);
        if (!is_string($bytes) || strlen($bytes) > $max) {
            throw new RuntimeException('Unreadable release file');
        }
        return $bytes;
    }

    /** Paths are operator literals, never derived from request parameters. */
    public static function serve(string $target, string $private, string $docroot): never
    {
        header('Cache-Control: private, no-cache, must-revalidate, max-age=0');
        header('X-Content-Type-Options: nosniff');
        $method = $_SERVER['REQUEST_METHOD'] ?? '';
        if (!in_array($method, ['GET', 'HEAD'], true)) {
            header('Allow: GET, HEAD');
            http_response_code(405);
            exit;
        }
        $uri = (string)($_SERVER['REQUEST_URI'] ?? '');
        $name = self::path($uri);
        if ($name === null) {
            http_response_code(404);
            exit;
        }
        try {
            $expectedDoc = realpath((string)($_SERVER['DOCUMENT_ROOT'] ?? ''));
            if (!self::directory($target) || !self::directory($private) || !self::directory($docroot)
                || $docroot !== $expectedDoc
                || !self::disjoint($target, $private) || !self::disjoint($target, $docroot)
                || !self::disjoint($private, $docroot) || (fileperms($private) & 0077) !== 0) {
                throw new RuntimeException('Invalid reader roots');
            }
            $pointer = $target.'/current';
            clearstatcache(true, $pointer);
            $active = @readlink($pointer); // Take one snapshot; do not reread during this request.
            if (!is_string($active) || preg_match('~\Areleases/([a-z0-9][a-z0-9-]{0,47})--([a-f0-9]{64})\z~D', $active, $parts) !== 1) {
                throw new RuntimeException('Missing published reader');
            }
            $root = $target.'/'.$active;
            if (!self::directory($root)) throw new RuntimeException('Unsafe release root');

            $manifest = json_decode(self::read($private.'/drafts/'.$parts[1].'/hashes.json', 524288),
                true, 8, JSON_THROW_ON_ERROR);
            if (!is_array($manifest) || count($manifest) > 1024) {
                throw new RuntimeException('Incorrect release manifest');
            }
            ksort($manifest, SORT_STRING);
            $tree = hash_init('sha256');
            foreach ($manifest as $rel => $digest) {
                if (!is_string($rel) || !self::allowed($rel) || !is_string($digest)
                    || preg_match('~\A[a-f0-9]{64}\z~D', $digest) !== 1) {
                    throw new RuntimeException('Unsafe release manifest entry');
                }
                hash_update($tree, $rel."\t".$digest."\n");
            }
            foreach ([...self::SHELL, 'content/index.json', 'content/compatibility.json'] as $required) {
                if (!isset($manifest[$required])) throw new RuntimeException('Incomplete release manifest');
            }
            if (!hash_equals($parts[2], hash_final($tree))) {
                throw new RuntimeException('Release digest mismatch');
            }
            if (!isset($manifest[$name])) {
                http_response_code(404);
                exit;
            }

            // The reader fingerprints CSS/JS via ?v=. Don't serve new bytes under an old fingerprint.
            $query = explode('?', $uri, 2)[1] ?? '';
            if (preg_match('~\A(?:app|content|offline|reader-analytics|storage)\.js\z|\Astyles\.css\z~D', $name) === 1
                && preg_match('~(?:^|&)v=([a-f0-9]{12})(?:&|$)~D', $query, $version) === 1
                && !str_starts_with($manifest[$name], $version[1])) {
                http_response_code(404);
                exit;
            }
            $expected = $manifest[$name];
            $bytes = self::read($root.'/'.$name, self::MAX_FILE);
            if (!hash_equals($expected, hash('sha256', $bytes))) {
                throw new RuntimeException('Reader file integrity mismatch');
            }
            header('Content-Type: '.self::MIME[pathinfo($name, PATHINFO_EXTENSION)]);
            header('ETag: "'.$expected.'"');
            if (($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === '"'.$expected.'"') {
                http_response_code(304);
                exit;
            }
            header('Content-Length: '.strlen($bytes));
            if ($method === 'GET') echo $bytes;
            exit;
        } catch (Throwable) {
            // No private paths, content, or operational errors leave this boundary.
            header('Cache-Control: no-store');
            http_response_code(503);
            exit;
        }
    }
}
