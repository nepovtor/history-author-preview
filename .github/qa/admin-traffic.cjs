'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {spawn, execFileSync} = require('node:child_process');
const {chromium} = require('playwright');

const repo = path.resolve(__dirname, '../..');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const php = process.env.HISTORY_PHP || 'php';
const endpoint = url => new URL(url).pathname === '/visits.php';
const feature = '[data-history-traffic-setting] input';
const storageKey = 'history-visits-opt-in-v1';

async function startPhp(dir, enabled) {
  const reserve = net.createServer();
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const origin = 'http://127.0.0.1:' + port;
  const db = path.join(dir, 'visits.sqlite');
  const config = path.join(dir, 'visits.json');
  await fs.writeFile(config, JSON.stringify({
    visits_enabled: enabled,
    visits_origin: origin,
    visits_db: db,
    visits_hmac_key: 'a-key-used-only-for-local-test-0123456789',
  }), {mode: 0o600});
  const app = spawn(php, ['-S', '127.0.0.1:' + port, '-t', repo], {
    cwd: repo, stdio: 'ignore',
    env: {...process.env, HISTORY_VISITS_CONFIG: config},
  });
  let unavailable;
  app.on('error', error => { unavailable = error; });
  try {
    for (let i = 0; i < 60; i++) {
      if (unavailable || app.exitCode !== null) throw unavailable || Error('PHP server exited');
      try {
        const response = await fetch(origin + '/visits.php');
        assert.equal(response.status, enabled ? 200 : 204);
        return {app, origin, db};
      } catch (error) {
        if (error instanceof assert.AssertionError) throw error;
        await delay(100);
      }
    }
    throw Error('PHP server did not start');
  } catch (error) {
    app.kill();
    throw error;
  }
}

async function assertVisitIntegration(browser, server, enabled) {
  const {origin, db} = server;
  const context = await browser.newContext({viewport: {width: 390, height: 844}});
  try {
    await context.addCookies([{name: 'private_fixture_cookie', value: 'do-not-forward', url: origin}]);
    const page = await context.newPage();
    const requests = [];
    page.on('request', req => { if (endpoint(req.url())) requests.push(req); });
    await page.goto(origin + '/#home', {waitUntil: 'domcontentloaded'});
    await page.locator('#screen .home').first().waitFor();
    assert.equal(requests.length, 0, 'no capability probe on home without a prior opt-in');
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), storageKey), null);

    const response = (method) => page.waitForResponse(res => endpoint(res.url()) && res.request().method() === method);
    const entering = response('GET');
    await page.evaluate(() => { location.hash = '#settings'; });
    const capability = await entering;
    await page.locator('.offline-settings').waitFor();
    if (!enabled) {
      assert.equal(capability.status(), 204);
      assert.equal(await page.locator(feature).count(), 0);
      assert.deepEqual(requests.map(req => req.method()), ['GET']);
      await assert.rejects(fs.access(db));
      return;
    }
    assert.equal(capability.status(), 200);
    assert.deepEqual(await capability.json(), {enabled: true});
    const toggle = page.locator(feature);
    await toggle.waitFor();
    assert.equal(await toggle.isChecked(), false);
    assert.deepEqual(requests.map(req => req.method()), ['GET']);

    const firstView = response('POST');
    await toggle.check();
    const sent = (await firstView).request();
    const value = sent.postDataJSON();
    assert.deepEqual(Object.keys(value).sort(), ['consent', 'session']);
    assert.equal(value.consent, true);
    assert.match(value.session, /^[a-f0-9]{32}$/);
    const headers = await sent.allHeaders();
    assert.ok(!headers.cookie && !headers.referer, 'the opt-in POST omits cookies and referrer');

    const secondView = response('POST');
    await page.evaluate(() => { location.hash = '#film/1/1'; });
    assert.equal((await secondView).request().postDataJSON().session, value.session);
    await page.evaluate(() => { location.hash = '#film/1/2'; });
    await page.waitForFunction(() => location.hash === '#film/1/2');
    const settingsView = response('POST');
    await page.evaluate(() => { location.hash = '#settings'; });
    await settingsView;
    assert.equal(requests.filter(req => req.method() === 'POST').length, 3,
      'home/Settings and episode navigation count; frames do not');
    await toggle.uncheck();
    await page.evaluate(() => { location.hash = '#film/2/1'; });
    await page.waitForFunction(() => location.hash === '#film/2/1');
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), storageKey), null);
    assert.equal(requests.filter(req => req.method() === 'POST').length, 3);

    const raw = execFileSync(php, ['-r', 'require $argv[1]; echo json_encode(history_reporting_visits(["visits_enabled"=>true,"visits_db"=>$argv[2]]));',
      path.join(repo, 'admin/reporting.php'), db], {encoding: 'utf8'});
    const saved = JSON.parse(raw);
    assert.equal(saved.totalVisits, 1);
    assert.equal(saved.totalViews, 3);
  } finally {
    await context.close();
  }
  if (!enabled) return;
  const protectedContext = await browser.newContext({extraHTTPHeaders: {'DNT': '1', 'Sec-GPC': '1'}});
  try {
    await protectedContext.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', {get() { return true; }});
    });
    const protectedPage = await protectedContext.newPage();
    const requests = [];
    protectedPage.on('request', req => { if (endpoint(req.url())) requests.push(req); });
    await protectedPage.goto(origin + '/#settings', {waitUntil: 'domcontentloaded'});
    await protectedPage.locator('.offline-settings').waitFor();
    assert.deepEqual(requests, []);
    assert.equal(await protectedPage.locator(feature).count(), 0);
    assert.equal(await protectedPage.evaluate(key => sessionStorage.getItem(key), storageKey), null);
  } finally {
    await protectedContext.close();
  }
}
(async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'history-admin-traffic-'));
  const browser = await chromium.launch(process.env.HISTORY_CHROMIUM ? {executablePath: process.env.HISTORY_CHROMIUM} : {});
  try {
    for (const enabled of [false, true]) {
      const dir = path.join(tmp, String(enabled));
      await fs.mkdir(dir, {mode: 0o700});
      const server = await startPhp(dir, enabled);
      try {
        await assertVisitIntegration(browser, server, enabled);
      } finally {
        server.app.kill();
      }
    }
    console.log('PASS traffic browser: disabled and DNT/GPC shielding, opt-in, private payload, route counts and revocation');
  } finally {
    await browser.close();
    await fs.rm(tmp, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
