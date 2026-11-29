/* Helpers for explicitly approved, non-login forms only. No automatic field scanning. */
(function () {
  'use strict';
  if (window.AyuForms) return;
  const pending = new WeakSet();
  const WEEK = 7 * 24 * 60 * 60 * 1000;

  function draftStore(storage, userId, now = Date.now) {
    if (!Number.isSafeInteger(userId) || userId <= 0) return null;
    const key = `ayulite_draft_promo_v1:${userId}`;
    return {
      read() {
        try {
          const record = JSON.parse(storage.getItem(key));
          if (!record) return '';
          if (typeof record.text !== 'string' || record.text.length > 128
            || !Number.isFinite(record.at) || record.at > now() || now() - record.at > WEEK) {
            storage.removeItem(key);
            return '';
          }
          return record.text;
        } catch (_) { return ''; }
      },
      save(text) {
        try {
          if (!text) storage.removeItem(key);
          else {
            if (text.length > 128) return false;
            storage.setItem(key, JSON.stringify({ text, at: now() }));
          }
          return true;
        } catch (_) { return false; }
      },
    };
  }

  async function run(button, action) {
    if (!button || button.disabled || pending.has(button)) return;
    pending.add(button);
    const label = button.textContent;
    const busy = button.getAttribute('aria-busy');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Проверяем…';
    try { return await action(); }
    finally {
      button.textContent = label;
      button.disabled = false;
      if (busy === null) button.removeAttribute('aria-busy');
      else button.setAttribute('aria-busy', busy);
      pending.delete(button);
    }
  }

  function mountPromo(userId) {
    const field = document.getElementById('inputPromoCode');
    const status = document.getElementById('promoDraftStatus');
    const restore = document.getElementById('btnRestorePromoDraft');
    const clear = document.getElementById('btnClearPromoDraft');
    const undo = document.getElementById('btnUndoPromoClear');
    if (!field || !status || !restore || !clear || !undo || field.dataset.draftBound) return null;
    field.dataset.draftBound = 'true';
    let storage;
    try { storage = window.localStorage; } catch (_) {}
    const store = draftStore(storage, userId);
    if (!store) {
      status.textContent = 'Черновики доступны после входа в профиль.';
      clear.disabled = restore.disabled = undo.disabled = true;
      return null;
    }
    let saved = store.read(), previous = '';
    let timer;
    function save() {
      clearTimeout(timer);
      const ok = store.save(field.value);
      status.textContent = ok
        ? (field.value ? 'Черновик сохранён в этом браузере на 7 дней.' : 'Черновик очищен.')
        : 'Браузер не разрешил сохранить черновик. Поле остаётся доступным.';
    }
    if (saved && !field.value) {
      status.textContent = 'Есть сохранённый черновик промокода.';
      restore.hidden = false;
    }
    field.addEventListener('input', () => {
      restore.hidden = true;
      undo.hidden = true;
      status.textContent = 'Сохранение…';
      clearTimeout(timer);
      timer = setTimeout(save, 250);
    });
    restore.addEventListener('click', () => {
      field.value = saved;
      restore.hidden = true;
      field.focus();
      save();
    });
    clear.addEventListener('click', () => {
      previous = field.value || saved;
      field.value = '';
      saved = '';
      restore.hidden = true;
      undo.hidden = !previous;
      save();
    });
    undo.addEventListener('click', () => {
      field.value = previous;
      previous = '';
      undo.hidden = true;
      field.focus();
      save();
    });
    window.addEventListener('pagehide', () => { if (timer) save(); });
    return {
      applied() {
        clearTimeout(timer);
        field.value = saved = previous = '';
        undo.hidden = restore.hidden = true;
        save();
      },
    };
  }
  window.AyuForms = Object.freeze({ draftStore, run, mountPromo });
})();
