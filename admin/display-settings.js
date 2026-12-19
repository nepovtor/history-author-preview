/* Loaded before admin.css so the initial paint uses the saved appearance. */
(() => {
  'use strict';
  const key = 'history-admin-display-v1';
  const choices = {
    theme: ['system', 'light', 'dark'],
    size: ['normal', 'large', 'largest'],
    font: ['book', 'sans'],
  };
  const caption = {
    theme: ['Системная', 'Светлая', 'Тёмная'],
    size: ['Обычный', 'Крупный', 'Очень крупный'],
    font: ['Книжный', 'Без засечек'],
  };
  const labels = {theme: 'Тема', size: 'Размер текста', font: 'Шрифт рукописи'};
  const root = document.documentElement;
  const normalize = value => Object.fromEntries(Object.entries(choices).map(([name, valid]) =>
    [name, valid.includes(value?.[name]) ? value[name] : valid[0]]));
  const read = () => {
    try { return normalize(JSON.parse(localStorage.getItem(key))); }
    catch { return normalize(null); }
  };
  let prefs = read();
  let syncers = new Set();
  function apply(next, persist = false) {
    prefs = normalize(next);
    root.dataset.adminTheme = prefs.theme;
    root.dataset.adminSize = prefs.size;
    root.dataset.adminFont = prefs.font;
    for (const sync of syncers) sync();
    if (persist) {
      try { localStorage.setItem(key, JSON.stringify(prefs)); }
      catch { /* Current tab still works with blocked storage. */ }
    }
  }
  apply(prefs);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(read());
  });
  if (!window.customElements) return;
  customElements.define('history-display-settings', class extends HTMLElement {
    connectedCallback() {
      if (this.updateFields) return;
      const details = document.createElement('details');
      details.className = 'adm-display';
      const summary = document.createElement('summary');
      summary.className = 'adm-display-toggle';
      summary.textContent = 'Вид';
      summary.setAttribute('aria-label', 'Настройки вида');
      const panel = document.createElement('div');
      panel.className = 'adm-display-panel';
      const title = document.createElement('strong');
      title.textContent = 'Вид редакции';
      panel.append(title);
      const controls = {};
      for (const [name, valid] of Object.entries(choices)) {
        const label = document.createElement('label');
        label.textContent = labels[name];
        const select = document.createElement('select');
        select.setAttribute('aria-label', labels[name]);
        valid.forEach((value, i) => select.append(new Option(caption[name][i], value)));
        select.addEventListener('change', () => apply({...prefs, [name]: select.value}, true));
        controls[name] = select;
        label.append(select);
        panel.append(label);
      }
      const help = document.createElement('p');
      help.textContent = 'Сохраняется только в этом браузере.';
      panel.append(help);
      this.updateFields = () => {
        for (const [name, select] of Object.entries(controls)) select.value = prefs[name];
      };
      syncers.add(this.updateFields);
      this.updateFields();
      details.append(summary, panel);
      this.append(details);
      this.dismissPointer = event => {
        if (details.open && !this.contains(event.target)) details.open = false;
      };
      this.dismissKey = event => {
        if (!details.open || event.key !== 'Escape') return;
        event.stopPropagation();
        details.open = false;
        summary.focus();
      };
      document.addEventListener('pointerdown', this.dismissPointer);
      this.addEventListener('keydown', this.dismissKey);
    }
    disconnectedCallback() {
      syncers.delete(this.updateFields);
      document.removeEventListener('pointerdown', this.dismissPointer);
      this.removeEventListener('keydown', this.dismissKey);
      this.updateFields = null;
      this.replaceChildren();
    }
  });
})();
