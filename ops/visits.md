# Optional private HIStory traffic and Stars reporting

The reader has a dormant traffic module. On GitHub Pages or any unconfigured
host it cannot show an opt-in switch or submit a page view. This change adds a
separately enabled option for a PHP host, not a deployment or consent setting
for the public site. Stars reporting does not
depend on the traffic collector.

## Admin data

The authenticated admin endpoint can pass an existing absolute private SQLite
filename as `stars_db`. This reporting connection does not initialize or update
that database and does not contact Telegram. It counts only rows with both
`charge IS NOT NULL` and `paid IS NOT NULL`. Only day totals and overall sums
plus the last 30 individual settled amounts with UTC timestamps are returned.
No account numbers, invoice IDs or charge IDs are included.

When enabled, tell the admin the same `visits_enabled` and `visits_db` used on the
collector host. Both dashboard series return up to 90 days with events, oldest
first, using UTC dates; all-time totals include earlier days. A disabled,
missing or inaccessible database is shown as unavailable, not as a measured
zero. A new traffic database is initialized by its first accepted view.

## Traffic is opt-in at deployment and in the reader

1. Keep a dedicated JSON file and its SQLite file **outside both the checkout and
   the web root**. Use a private writable directory for the SQLite database,
   readable/writable only by the server account. Do not expose SQLite sidecars
   or put the configuration in Git. Example keys (replace all values):

   ```json
   {
     "visits_enabled": true,
     "visits_origin": "https://history.example.org",
     "visits_db": "/private/history/visits.sqlite",
     "visits_hmac_key": "generate-a-private-key-with-at-least-32-random-bytes"
   }
   ```

2. Set `HISTORY_VISITS_CONFIG` in the PHP site's environment to the absolute
   path to this JSON file (permissions 0600 or 0400, no symlink). On managed PHP-FPM hosting that clears environment variables, the reader looks for this fixed private file when the variable is unset: `private_html/history-visits/config.json` next to `public_html`. Match the exact browser origin including a custom
   port, without a trailing slash. The collector does not use the admin or
   Telegram credentials. Keep the default configuration absent or
   `visits_enabled: false` for any host that should not collect.
3. Configure the host to tell PHP its real HTTPS state through `HTTPS` or
   `SERVER_PORT`; forwarding headers are not trusted. The module checks the
   same-origin `visits.php` capability only when Settings is opened or an
   already opted-in tab resumes. In a new tab, the settings switch is off and
   no identifier or page-view request is created until the visitor checks it.
   The visitor can turn it off in Settings at any time. Disabled and static
   sites may receive the capability check but never show consent or send a
   page-view request. The endpoint ignores unconsented, off-origin, DNT and
   Global Privacy Control requests. It neither sets nor needs cookies.

The collector increments views for navigations (film frames within one episode
do not make separate views). It counts at most one visit per random tab/session
code within 24 hours. It retains only an HMAC of that code and an expiry,
without storing IPs, user agents, full URLs, referrers, accounts, or notes.
Expired keys cannot deduplicate new visits and are pruned on the next accepted
event. For quiet deployments, run `php ops/prune-visits.php` on a host schedule
(e.g. every 15 minutes) with the same private configuration to physically
remove expired keys without waiting for traffic. The aggregate day counters
remain. Web-server/proxy access logs and backups are separate from this
collector; review their configuration and retention before enabling it.

Local PHP fixture: `php .github/qa/admin-reporting.php` (PDO SQLite required).
With Playwright Chromium installed, `node .github/qa/admin-traffic.cjs` tests the
real Settings screen with enabled and disabled local PHP configurations.
