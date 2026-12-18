/* First-party view counts, active only on the configured PHP host after explicit opt-in. */
(() => {
  'use strict';
  const script = document.currentScript;
  if (script?.dataset.historyVisits !== 'auto') return;
  let endpoint;
  try {
    endpoint = new URL(script.dataset.endpoint || './visits.php', location.href);
  } catch {
    return;
  }
  if (endpoint.origin !== location.origin || !endpoint.pathname.endsWith('/visits.php') || endpoint.search || endpoint.hash) return;
  const dnt = () => navigator.globalPrivacyControl === true
    || ['1', 'yes'].some(flag => flag === navigator.doNotTrack || flag === window.doNotTrack || flag === navigator.msDoNotTrack);
  const key = 'history-visits-opt-in-v1';
  const get = () => {
    try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
  };
  function clear() {
    try { sessionStorage.removeItem(key); } catch { /* no stored state available */ }
  }
  function optIn() {
    try {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const session = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem(key, session);
      return true;
    } catch {
      return false;
    }
  }
  let lastPage, check, verifiedAt = 0;
  function available() {
    if (check && Date.now() - verifiedAt < 60000) return check;
    verifiedAt = Date.now();
    check = fetch(endpoint, {
      mode: 'same-origin',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    }).then(async response => response.status === 200
      && (response.headers.get('Content-Type') || '').toLowerCase().startsWith('application/json')
      && (await response.json())?.enabled === true
    ).catch(() => false);
    return check;
  }
  async function view() {
    if (dnt()) { clear(); return; }
    const session = get();
    if (!/^[0-9a-f]{32}$/.test(session) || !await available() || dnt() || session !== get()) return;
    // Several frames of one film episode are one page. Never transmit this route.
    const page = location.hash.replace(/^(#film\/\d+)\/\d+$/, '$1') || '#home';
    if (page === lastPage) return;
    lastPage = page;
    void fetch(endpoint, {
      method: 'POST',
      mode: 'same-origin',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      keepalive: true,
      redirect: 'error',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({consent: true, session}),
    }).catch(() => {});
  }
  async function mount() {
    const anchor = document.querySelector('#screen .offline-settings');
    if (dnt()) { clear(); return; }
    if (!anchor || anchor.parentElement.querySelector('[data-history-traffic-setting]') || !await available()
        || !anchor.isConnected || dnt() || anchor.parentElement.querySelector('[data-history-traffic-setting]')) return;
    const row = document.createElement('section');
    row.dataset.historyTrafficSetting = '';
    row.className = 'settings-row';
    const heading = document.createElement('h2');
    heading.className = 'section-heading';
    heading.textContent = 'Статистика посещений';
    const label = document.createElement('label');
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.checked = /^[0-9a-f]{32}$/.test(get());
    label.append(toggle, ' Разрешить счётчик просмотров в этой вкладке');
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = 'По умолчанию выключено. Передаются только отметка согласия и случайный код вкладки; ссылки, аккаунты и заметки не передаются.';
    row.append(heading, label, note);
    toggle.addEventListener('change', () => {
      if (!toggle.checked || dnt()) {
        toggle.checked = false;
        clear();
        lastPage = undefined;
      } else if (optIn()) {
        view();
      } else {
        toggle.checked = false;
        note.textContent = 'Браузер не разрешил сохранить настройку для вкладки. Счётчик не включён.';
      }
    });
    anchor.after(row);
  }
  function start() {
    const screen = document.getElementById('screen');
    if (!screen) return;
    if (dnt()) clear();
    new MutationObserver(mount).observe(screen, {childList: true});
    window.addEventListener('hashchange', view);
    mount();
    view();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once: true});
  else start();
})();
