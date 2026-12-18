# One-time password enrollment for the HIStory owner

This optional page is only for a new, unconfigured PHP deployment. It never
resets the password of an existing admin. Deploying the code alone leaves it
unavailable.

## Operator preflight on the PHP host

- The app must be served by PHP over HTTPS, with the real scheme set in
  `HTTPS` by the web server (not a client forwarding header). The physical
  document root has to be the canonical application `public_html` directory.
  Do not enable the loopback test flag on production.
- Select the sibling canonical `private_html/history-admin` directory.
  Require mode `0700`, owned by the application account so PHP can read and
  atomically update its contents. The files must not be symlinks. The setup
  uses only this directory, not another admin config file set in the environment.
- Verify the document server cannot serve the private directory or its contents
  by URL. Keep host and proxy access logs from recording POST bodies. Provision
  the standard admin settings as documented in [admin.md](admin.md), including
  the private data directory and prerequisites. Set `enabled: true` and
  `setup_pending: true` in `config.json`. It must contain **no**
  `password_hash` key. Protect it with mode `0600` or `0400`.
- Generate a fresh secret from 32 random bytes, lowercase hex encoded. Save
  **only** the SHA-256 digest of its encoded form and an integer Unix
  expiry (no longer than four hours) to a private mode-`0600` or mode-`0400`
  file, `setup.json` in that same directory. Example shape:

  ```json
  {"token_sha256":"<64-character lowercase SHA-256 digest>","expires_at":1234567890}
  ```

Privately give the owner the HTTPS link with the secret in the fragment:
`/history-admin-setup.php#setup=<64-character lowercase token>`. Never put
the secret in a query string, a public note, or the repo. The first-party
script clears the fragment and fills the one-time code field. The owner enters
their own matching password twice; neither the operator nor the site source
needs to know it. The password must be 14–72 bytes.

After success the config gets only a password hash and the pending flag is
removed. The ticket is removed under the update lock; if cleanup was
interrupted, the hash still makes the ticket unusable. The browser goes to
`history-admin.php` to log in. Confirm the setup page returns 404 before
closing out. For expired, abandoned enrollment, remove the ticket and only
issue another after confirming there is no existing hash. Do not remove a
configured hash to force a reset through this page.

Local coverage: `node .github/qa/admin-setup.cjs` (or set `HISTORY_PHP` to a
local PHP binary). The temporary fixture tests both closed defaults and a safe
loopback-only setup; it never uses production files or credentials.
