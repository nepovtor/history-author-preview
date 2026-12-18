(() => {
  'use strict';
  const match = /^#setup=([a-f0-9]{64})$/.exec(location.hash);
  if (!match) return;
  history.replaceState(null, '', location.pathname);
  const input = document.querySelector('input[name="token"]');
  if (input) input.value = match[1];
})();
