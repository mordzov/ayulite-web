/* Shared two-theme controller. Runs before CSS to avoid a wrong-theme flash. */
(function () {
  'use strict';
  if (window.AyuTheme) return;
  const key = 'ayulite_color_theme';
  const valid = value => value === 'dark' || value === 'light';
  function readInitialTheme() {
    try {
      const saved = localStorage.getItem(key);
      if (valid(saved)) return saved;
      for (const legacy of ['ayulite_appearance_v2', 'ayulite_admin_appearance_v2', 'ayulite_theme', 'ayulite_admin_theme']) {
        const value = localStorage.getItem(legacy);
        if (valid(value)) return value;
        if (value === 'dim' || value === 'carbon' || value === 'obsidian') return 'dark';
      }
    } catch (_) {}
    return 'dark';
  }
  let current = readInitialTheme();
  function updateControls() {
    document.querySelectorAll('[data-theme-toggle]').forEach(button => {
      const label = current === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему';
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
      button.setAttribute('aria-pressed', String(current === 'dark'));
      const caption = button.querySelector('[data-theme-toggle-label]');
      if (caption) caption.textContent = current === 'dark' ? 'Светлая тема' : 'Тёмная тема';
    });
  }
  function apply(theme, persist) {
    current = valid(theme) ? theme : 'dark';
    document.documentElement.dataset.theme = current;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', current === 'dark' ? '#151619' : '#f5f5f6');
    if (persist) {
      try { localStorage.setItem(key, current); } catch (_) {}
    }
    updateControls();
    return current;
  }
  window.AyuTheme = Object.freeze({
    key,
    get: () => current,
    set: theme => apply(theme, true),
    toggle: () => apply(current === 'dark' ? 'light' : 'dark', true),
  });
  apply(current, false);
  document.addEventListener('click', event => {
    const button = event.target?.closest?.('[data-theme-toggle]');
    if (!button || button.disabled) return;
    event.preventDefault();
    window.AyuTheme.toggle();
  });
  document.addEventListener('DOMContentLoaded', updateControls, { once: true });
  window.addEventListener('storage', event => {
    if (event.key === key && valid(event.newValue)) apply(event.newValue, false);
  });
})();
