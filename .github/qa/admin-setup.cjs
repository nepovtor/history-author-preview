'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {createHash, randomBytes} = require('node:crypto');
const {spawn, execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
const repo = path.resolve(__dirname, '../..');
const php = process.env.HISTORY_PHP || 'php';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'history-setup-'));
  const publicRoot = path.join(tmp, 'public_html');
  const privateRoot = path.join(tmp, 'private_html', 'history-admin');
  let server, browser;
  try {
    await fs.mkdir(path.join(publicRoot, 'admin'), {recursive: true});
    await fs.mkdir(privateRoot, {recursive: true, mode: 0o700});
    await fs.copyFile(path.join(repo, 'history-admin-setup.php'), path.join(publicRoot, 'history-admin-setup.php'));
    await fs.copyFile(path.join(repo, 'admin/setup.js'), path.join(publicRoot, 'admin/setup.js'));
    const configFile = path.join(privateRoot, 'config.json');
    const setupFile = path.join(privateRoot, 'setup.json');
    const ownerConfig = {enabled: true, setup_pending: true, allow_loopback_http: true, private_root: privateRoot, future: {test: false}};
    const newToken = () => randomBytes(32).toString('hex');
    const token = newToken();
    const unix = () => Math.floor(Date.now()/1000);
    const setupData = {token_sha256: createHash('sha256').update(token).digest('hex'), expires_at: unix()+600};
    const putConfig = async data => fs.writeFile(configFile, JSON.stringify(data), {mode: 0o600});
    const putTicket = async data => fs.writeFile(setupFile, JSON.stringify(data), {mode: 0o600});

    const sock = net.createServer();
    await new Promise(resolve => sock.listen(0, '127.0.0.1', resolve));
    const port = sock.address().port;
    await new Promise(resolve => sock.close(resolve));
    const local = 'http://127.0.0.1:' + port;
    const route = local + '/history-admin-setup.php';
    const netEnv = {...process.env};
    delete netEnv.HISTORY_ADMIN_CONFIG;
    server = spawn(php, ['-S', '127.0.0.1:' + port, '-t', publicRoot], {
      cwd: publicRoot, stdio: 'ignore', env: netEnv,
    });
    let startupError;
    server.on('error', error => { startupError = error; });
    for (let i = 0; i < 60; i++) {
      if (startupError || server.exitCode !== null) throw startupError || Error('PHP fixture stopped');
      try {
        assert.equal((await fetch(route)).status, 404);
        break;
      } catch (error) {
        if (error instanceof assert.AssertionError || i === 59) throw error;
        await pause(50);
      }
    }

    await putConfig({...ownerConfig, allow_loopback_http: false});
    await putTicket(setupData);
    assert.equal((await fetch(route, {headers: {'X-Forwarded-Proto': 'https'}})).status, 404, 'cannot spoof HTTPS');
    await putConfig(ownerConfig);
    await fs.chmod(setupFile, 0o644);
    assert.equal((await fetch(route)).status, 404, 'unsafe ticket mode');
    await fs.chmod(setupFile, 0o400);
    await fs.chmod(configFile, 0o644);
    assert.equal((await fetch(route)).status, 404, 'unsafe config mode');
    await fs.chmod(configFile, 0o600);
    await fs.chmod(setupFile, 0o600);
    for (const expires_at of [unix()-1, unix()+15000, String(unix()+600)]) {
      await putTicket({...setupData, expires_at});
      assert.equal((await fetch(route)).status, 404, 'invalid ticket lifetime/type');
    }
    await putTicket(setupData);
    await fs.chmod(setupFile, 0o400);
    assert.equal((await fetch(route + '?unexpected=1')).status, 404, 'no query parameters');
    await putConfig({...ownerConfig, password_hash: null});
    assert.equal((await fetch(route)).status, 404, 'configured/hash-present state is not resettable');
    await putConfig(ownerConfig);
    await fs.chmod(configFile, 0o400);

    async function getForm() {
      const res = await fetch(route);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store, private');
      assert.equal(res.headers.get('referrer-policy'), 'same-origin');
      assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
      const rawCookie = res.headers.get('set-cookie');
      assert.match(rawCookie, /HttpOnly/i);
      assert.match(rawCookie, /SameSite=Strict/i);
      const html = await res.text();
      assert.ok(!html.includes(token));
      const csrf = html.match(/name="csrf" value="([a-f0-9]{64})"/)?.[1];
      assert.ok(csrf);
      return {csrf, cookie: rawCookie.split(';')[0]};
    }
    const password = 'local fixture passphrase only';
    const form = await getForm();
    const post = (current, override = {}, headers = {}) => fetch(route, {
      method: 'POST', redirect: 'manual',
      headers: {Cookie: current.cookie, Origin: local, ...headers},
      body: new URLSearchParams({csrf: current.csrf, token, password, confirm: password, ...override}),
    });
    assert.equal((await post(form, {}, {Origin: 'https://unrelated.invalid'})).status, 404, 'cross-origin form blocked');
    assert.equal((await post(form, {}, {Origin: 'null'})).status, 404, 'opaque origin blocked');
    assert.equal((await post(form, {}, {'Sec-Fetch-Site': 'same-site'})).status, 404, 'non-origin fetch metadata blocked');
    assert.equal((await post(form, {csrf: 'a'.repeat(64)})).status, 403, 'CSRF tampering blocked');
    assert.equal((await post(form, {token: newToken()})).status, 403, 'wrong token barred');
    assert.equal((await post(form, {confirm: password + '!'})).status, 422, 'password confirmation required');
    assert.equal((await post(form, {password: 'Я'.repeat(37), confirm: 'Я'.repeat(37)})).status, 422, '72-byte, not 72-character, cap');
    assert.equal((await post(form, {password: '1234567890123', confirm: '1234567890123'})).status, 422, '14-byte minimum');
    assert.equal(await fs.readFile(configFile, 'utf8'), JSON.stringify(ownerConfig), 'invalid requests never write config');
    const formAgain = await getForm();
    const responses = await Promise.all([post(form), post(formAgain)]);
    const winning = responses.find(r => r.status === 303);
    assert.ok(winning);
    assert.equal(responses.filter(r => r.status === 303).length, 1, 'only one request succeeds');
    assert.equal(winning.headers.get('location'), 'history-admin.php');
    const result = JSON.parse(await fs.readFile(configFile, 'utf8'));
    const {password_hash, ...settings} = result;
    const {setup_pending, ...before} = ownerConfig;
    assert.deepEqual(settings, before);
    assert.equal((await fs.stat(configFile)).mode & 0o777, 0o600);
    await assert.rejects(fs.stat(setupFile), {code: 'ENOENT'});
    assert.equal(execFileSync(php, ['-r', 'exit(password_verify($argv[1],$argv[2])?0:1);', password, password_hash]).length, 0);
    assert.ok(!JSON.stringify(result).includes(password) && !JSON.stringify(result).includes(token));
    await putTicket(setupData);
    assert.equal((await fetch(route)).status, 404, 'fresh ticket cannot reopen a configured installation');
    assert.equal((await post(form)).status, 404, 'consumed token cannot set another password');

    const script = await fs.readFile(path.join(repo, 'admin/setup.js'), 'utf8');
    const field = {};
    let cleared;
    vm.runInNewContext(script, {
      location: {pathname: '/history-admin-setup.php', hash: '#setup=' + token},
      history: {replaceState: (_state, _name, target) => { cleared = target; }},
      document: {querySelector: () => field},
    });
    assert.equal(cleared, '/history-admin-setup.php');
    assert.equal(field.value, token);
    // Fetch with a supplied Origin cannot reproduce the browser's native form policy.
    await putConfig(ownerConfig);
    await putTicket(setupData);
    await fs.writeFile(path.join(publicRoot, 'history-admin.php'), '<?php echo "Fixture redirect target";');
    const opts = process.env.HISTORY_CHROMIUM ? {executablePath: process.env.HISTORY_CHROMIUM} : {};
    browser = await chromium.launch(opts);
    const page = await browser.newPage();
    await page.goto(route + '#setup=' + token);
    await page.waitForURL(route);
    assert.equal(await page.locator('input[name="token"]').inputValue() === token, true, 'fragment supplied token');
    await page.locator('input[name="password"]').fill(password);
    await page.locator('input[name="confirm"]').fill(password);
    const [nativeResponse] = await Promise.all([
      page.waitForResponse(response => response.url() === route && response.request().method() === 'POST'),
      page.getByRole('button', {name: 'Установить пароль'}).click(),
    ]);
    assert.equal(await nativeResponse.request().headerValue('origin'), local, 'native form sends exact same origin');
    assert.equal(nativeResponse.status(), 303, 'native form can install password');
    await page.waitForURL(local + '/history-admin.php');
    assert.equal((await page.request.get(route)).status(), 404, 'native setup also consumes the ticket');
    await assert.rejects(fs.stat(setupFile), {code: 'ENOENT'});
    console.log('PASS owner setup: default closed, private permissions/expiry, HTTPS/CSRF, one-time password, atomic mode and native browser fragment handoff');
  } finally {
    if (browser) await browser.close();
    if (server) {
      const finished = server.exitCode !== null ? Promise.resolve() : new Promise(resolve => server.once('close', resolve));
      server.kill();
      await finished;
    }
    await fs.rm(tmp, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
