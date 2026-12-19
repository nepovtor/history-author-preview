# Reader delivery: staging-only prototype

The release worker changes an immutable pointer. The browser follows the public
reader URLs, not that pointer. This adapter bridges the two without moving the
application document root or running processes from PHP-FPM. It is **not wired
into the live app**. No production route, cron or data migration is implied.

## Local proof

With PHP CLI, Node and Playwright/Chromium installed, run:

```sh
HISTORY_TEST_READER_DELIVERY=1 node .github/qa/editorial-release.cjs
```

The test uses the real release service and a temporary PHP server with the
production-like process/symlink restrictions. The private storage and release
target are separate from the synthetic docroot. Its example admin endpoint is
not handled by the reader router. No external Telegram or other service is
called. The test uses the published repository baseline only, one invented
paragraph, and fake session/answer fixtures. No live production database is
read or cloned.

## Before a Cloudways staging test

1. Use a **blank Custom PHP application** on the existing Flexible server, not
   the full live application's staging clone. Confirm owner/app permissions and
   cost, choose the same stack and application PHP, and require HTTPS and
   app-level password protection before putting test material there. Use no
   production credentials, uploads, webhooks, private archives, or author data.
2. Use a non-web, app-owned copy of this helper. Configure the thin endpoint's
   three literal roots out of request scope: the separate release target, the
   worker's private publication root (mode 0700), and the staging document
   root. Do not use alias folder names that are themselves symbolic links.
   Confirm the exact runtime UIDs, write permissions, and whether web PHP's
   file-scope restrictions permit reading the two private roots as designed.
   Do not loosen existing restrictions to make this prototype work.
3. Leave the staging webroot in place. Choose an app-scoped same-URL rewrite
   for the exact reader URL groups ("/", the specified reader shell names,
   two-or-more generated edition/catalog JSON files in "/content", and the
   signed publication manifest's artwork). Rewrites must preserve the original
   browser-visible URL and root service-worker scope. Confirm that
   `REQUEST_URI` retains the original URI on the chosen stack and that PHP
   serves the assets instead of an old static file from an outer Nginx/CDN
   layer. Do not accept a request header as a replacement path or expose a
   generic file dispatcher. Do not rewrite any PHP, setup, ops/admin,
   editorial, Stars, or visits endpoints, and do not place the parent release
   directory in the webroot.
4. Verify the [Cloudways Web Rules public preview](https://support.cloudways.com/en/articles/12597858-how-to-create-and-manage-web-rules-in-cloudways)
   (or the current stack's supported app-local routing) allows the necessary
   narrow rewrites. It is not established that the live stack or its hosting
   controls provide the needed route. A simple [Webroot change](https://support.cloudways.com/en/articles/5124748-how-to-change-the-web-root-of-an-application)
   cannot solve this: it would move the PHP endpoints together with the
   reader. If the route cannot be proven without global settings, stop.
5. For the worker host check use only an [application-owned cron](https://support.cloudways.com/en/articles/5124057-how-to-create-cron-jobs-on-cloudways)
   with pinned PHP and fixed absolute paths. Establish a synthetic baseline
   and verify it at HTTPS root, then edit/review/confirm, publish and roll back
   one temporary release. Keep author grant/deny tests separate from live
   Telegram accounts. Save only bounded nonsecret stage logs and remove only
   the staging job when the test is done.

## Required outcomes

- Ordinary root, `/index.html`, `/sw.js`, a versioned JS URL, the offline
  manifest, a chapter JSON and an image resolve consistently before release,
  after update, and after rollback. Existing bookmark/save state and the
  service worker retain their normal origin and scope. A stale hashed script
  query does not accidentally cache new bytes under the old fingerprint.
- Unlisted but present files, archives, raw release folders, private metadata
  and operator tools are inaccessible over HTTP. Admin, editorial webhooks
  and Stars remain separate. Verify both the staging hostname and outward
  alternate hostnames use the same password protection. Never use real
  webhook secrets or process real Stars events in staging.
- The current pointer is one runtime snapshot per request. Browser navigation
  and the reader service worker make multiple requests, so switching across
  concurrent requests is not a multi-request transaction. Test a warmed
  browser across both switches as well as cold requests; after update/rollback
  a stale-version request can return 404 safely, never mismatched versioned
  bytes. Failing integrity yields a closed response and no private detail.
- PHP verifies the bounded manifest and one response body on each request.
  Monitor stage bandwidth/CPU/PHP worker time for chapter image downloads;
  this is not a proven production capacity plan. Validate Varnish/CDN
  revalidation and vary settings before any rollout. Do not turn on public
  caching while using protected staging.

## App-private PHP/Node check (no web/cron changes)

Run this separately from the browser routing test. It checks the actual application's CLI user, filesystem, PHP and Node, but doesn't check FPM or the public HTTPS path.

- After explicit app access is available, prepare an app-owned, verified archive of the integration checkout inside that app's private_html; do not unpack into public_html. Use the existing application-only SSH account, not master credentials. Inspect that your toolchain paths and the private source path are absolute and app-owned as appropriate, and that source, test output and every real configuration directory are disjoint. Do not copy real secrets or databases. No packages or network services are needed after transferring the verified source.
- As that application user, allocate a fresh 0700 sibling directory: `umask 077; fixture="$(mktemp -d "$APP/private_html/history-worker-fixture-XXXXXXXX")"`. Substitute the verified application root for `$APP`; the directory must be empty. Check that you are using the intended application and check free space first. Take care not to use the live config or job paths.
- From the private source copy, run `/usr/bin/php8.4 .github/qa/admin-publication-private-host.php "$fixture" /usr/bin/node /usr/bin/php8.4` (replace both tool paths if the previously verified application toolchain differs). The script creates only synthetic private configuration, keeps all artifacts below the fresh fixture directory, starts the actual worker as separate PHP CLI invocations, and proves baseline → review → approval → publication → exact-byte rollback. It does not call Telegram or create cron jobs. It must report PASS before considering a staging deployment. The fixture directory and source copy may be handed off for inspection or removed narrowly after verifying they are the allocated test paths.
- Do not infer web availability from this check. The existing PHP-FPM restrictions, protected staging HTTPS rewrites, stale caching, and author permission UI need the separate browser/route checks above. No production cron, application settings, docroot, live databases or public assets are part of this check.
