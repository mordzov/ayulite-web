(function () {
  'use strict';

  const tg = window.Telegram?.WebApp || null;
  if (document.documentElement.dataset.appBound === 'true') return;
  document.documentElement.dataset.appBound = 'true';

  const state = {
    userId: 0,
    authToken: '',
    tier: 'Профиль',
    apiUrl: '',
    online: false,
    activeTab: 'feed',
    activeFilter: 'all',
    selectedSessionId: '',
    visibleEvents: [],
    feedRequest: 0,
    eventChat: null,
    eventReturn: null,
    vaultRequest: 0,
    chatRequest: 0,
    searchQuery: '',
    dateFrom: '',
    dateTo: '',
    viewedEvents: new Set(),
    feedRefreshTimer: null,
    topicRequest: 0,
    feedEvents: [],
    vaultChats: [],
    vaultFilter: '',
    referralLink: '',
    activeChatId: null,
    activeChatTitle: '',
    farmAccounts: [],
    triggers: {},
    scrollPositions: {},
    accountsLoaded: false,
    settingsReady: false,
    accountViews: {},
    pendingFeed: null,
    archiveMessages: [],
    gallery: [],
    globalResults: [],
    archiveSearchRequest: 0,
    lastArchiveRead: null,
    lastFeedRead: null,
    disconnectedAt: null,
    connectionGap: null,
    globalOffset: 0,
    globalMode: "search",
    galleryIndex: 0,
    stateRequest: 0,
    fakeMessages: [{ sender: 'Собеседник', text: 'Всё готово к отправке.', is_out: false, time: '11:06' }],
    ws: null,
    wsReconnectAttempt: 0,
    reconnectTimer: null,
    wsPingTimer: null,
    isAdmin: false,
    plansCache: null,
    triggerSeq: {},
    resolvePromise: null,
    promoDraft: null,
  };

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function countLabel(count, one, few, many) {
    const remainder = Math.abs(count) % 100;
    const last = remainder % 10;
    const word = remainder >= 11 && remainder <= 19 ? many : (last === 1 ? one : (last >= 2 && last <= 4 ? few : many));
    return `${count} ${word}`;
  }

  function haptic(type = 'light') {
    try {
      const hf = tg?.HapticFeedback;
      if (!hf) return;
      if (type === 'selection') hf.selectionChanged();
      else if (['error', 'success', 'warning'].includes(type)) hf.notificationOccurred(type);
      else hf.impactOccurred(type);
    } catch (_) {}
  }

  function syncTelegramChromeColors() {
    try {
      if (!tg) return;
      const isLight = document.documentElement.getAttribute('data-theme') === 'light';
      const bg = isLight ? '#f5f5f6' : '#151619';
      const header = isLight ? '#ffffff' : '#1c1e22';
      tg.setBackgroundColor?.(bg);
      tg.setHeaderColor?.(header);
    } catch (_) {}
  }

  function canNavigateBack() {
    if (document.querySelector('.modal.open')) return true;
    if (state.activeTab === 'feed' && state.eventChat) return true;
    if (state.activeTab === 'vault' && $('view-vault')?.classList.contains('vault-conversation-open')) return true;
    if (state.activeTab === 'farm') return true;
    return false;
  }

  function syncTelegramBackButton() {
    try {
      const bb = tg?.BackButton;
      if (!bb) return;
      if (canNavigateBack()) bb.show();
      else bb.hide();
    } catch (_) {}
  }

  function handleTelegramBack() {
    const openModals = [...document.querySelectorAll('.modal.open')];
    if (openModals.length) {
      closeModal(openModals[openModals.length - 1].id);
      return;
    }
    if (state.activeTab === 'feed' && state.eventChat) {
      $('btnEventInboxBack')?.click();
      return;
    }
    if (state.activeTab === 'vault' && $('view-vault')?.classList.contains('vault-conversation-open')) {
      $('btnBackToChats')?.click();
      return;
    }
    if (state.activeTab === 'farm') {
      switchTab('system');
    }
  }

  function toast(msg, kind = 'info') {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.style.borderColor = kind === 'err' ? 'var(--err)' : kind === 'ok' ? 'var(--ok)' : 'var(--border-strong)';
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2500);
    if (kind === 'err') haptic('error');
    else if (kind === 'ok') haptic('success');
  }

  function setStatus(online, label) {
    if (!online && state.online && !state.disconnectedAt) state.disconnectedAt = new Date();
    if (online && state.disconnectedAt) {if(Date.now()-state.disconnectedAt.getTime()>10000) state.connectionGap = {from:state.disconnectedAt,to:new Date()};state.disconnectedAt=null;}
    state.online = online;
    renderArchiveHealth();
    const chip = $('connStatusChip');
    const dot = $('connDot');
    const txt = $('connText');
    const bar = $('offlineBar');
    if (chip) chip.className = 'status-chip ' + (online ? 'online' : 'offline');
    if (dot) dot.className = 'dot ' + (online ? 'ok' : 'err');
    if (txt) { txt.textContent = online ? 'Связь есть' : (label === 'Не выполнен вход' ? label : 'Нет связи'); txt.title = label || ''; }
    if (bar) bar.classList.toggle('hidden', online || label === 'Не выполнен вход');
  }

  const modalFocus = new Map();
  function emptyState(title, description, retry = '') {
    return `<div class="empty-state"><strong>${esc(title)}</strong><p>${esc(description)}</p>${retry ? `<button type="button" class="btn" data-retry="${esc(retry)}">Попробовать снова</button>` : ''}</div>`;
  }

  function openModal(id) {
    const modal = $(id);
    if (!modal) return;
    modal.getAnimations().forEach(animation=>animation.cancel());
    delete modal.dataset.closing;
    modalFocus.set(id, document.activeElement);
    modal.classList.add('open');
    if (id === 'modalAddSession') showLoginStep('phone');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('modal-open');
    document.querySelector('.shell').inert = true;
    const first = id === 'modalFakeshot' ? modal.querySelector('[data-close-modal]') :
      modal.querySelector('input:not([type="checkbox"]),textarea,select') || modal.querySelector('.modal-body button,[data-close-modal]');
    requestAnimationFrame(() => first?.focus({preventScroll: id === 'modalFakeshot'}));
    syncTelegramBackButton();
    haptic('light');
  }

  function closeModal(id, force = false) {
    const modal = $(id);
    if (!modal) return;
    if (!force && window.AyuUX && !window.AyuUX.guardClose(modal)) return;
    delete modal.dataset.unsaved;
    if(modal.dataset.closing)return;
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches && modal.classList.contains('open')) {
      modal.dataset.closing='true';
      const animation=modal.animate([{opacity:1},{opacity:0}],{duration:document.documentElement.dataset.motion==='quiet'?90:150,easing:'ease-in'});
      animation.onfinish=()=>{delete modal.dataset.closing;finishCloseModal(modal,id);};
      return;
    }
    finishCloseModal(modal,id);
  }
  function finishCloseModal(modal,id) {
    modal.classList.remove('open');
    if (id === 'modalAddSession') resetLogin();
    modal.setAttribute('aria-hidden', 'true');
    if (!document.querySelector('.modal.open')) {
      document.body.classList.remove('modal-open');
      document.querySelector('.shell').inert = false;
    }
    const previous = modalFocus.get(id);
    if (previous?.isConnected) previous.focus();
    modalFocus.delete(id);
    syncTelegramBackButton();
  }

  document.addEventListener('keydown', (event) => {
    const modal = [...document.querySelectorAll('.modal.open')].at(-1);
    if (!modal) {
      if (['Enter', ' '].includes(event.key) && event.target.matches('[data-vault-chat]')) {
        event.preventDefault(); event.target.click();
      }
      return;
    }
    if (event.key === 'Tab') {
      const controls = [...modal.querySelectorAll('button,input,textarea,select,a[href],[tabindex="0"]')].filter(el => !el.disabled && el.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  });

  function openDrawer(title, html) {
    if ($('drawerTitle')) $('drawerTitle').textContent = title;
    if ($('drawerBody')) $('drawerBody').innerHTML = html;
    openModal('modalDrawer');
  }

  function showLockScreen(msg) {
    if ($('botLockOverlay')) return;
    const el = document.createElement('div');
    el.id = 'botLockOverlay';
    el.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(9,9,11,0.96);display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;';
    el.innerHTML = `<div class="card" style="max-width:340px;padding:22px;">
      <div style="font-size:16px;font-weight:700;margin-bottom:8px;">Доступ ограничен</div>
      <div class="row-sub" style="font-size:13px;">${esc(msg)}</div>
    </div>`;
    document.body.appendChild(el);
  }

  function showConnectionSetup(payload) {
    let el = $('connectionSetupOverlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'connectionSetupOverlay';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'connectionSetupTitle');
      el.style.cssText = 'position:fixed;inset:0;z-index:9990;background:var(--bg, #151619);display:flex;align-items:center;justify-content:center;padding:24px;overflow:auto;';
      el.innerHTML = `<div class="card setup-card" style="max-width:420px;width:100%;padding:24px;display:flex;flex-direction:column;gap:12px;">
        <h2 id="connectionSetupTitle" style="margin:0;">Подключите аккаунт</h2>
        <p style="margin:0;color:var(--text-2);font-size:14px;">Войдите в свой Telegram-аккаунт, чтобы открыть чаты, архив и настройки.</p>
        <p id="connectionSetupStatus" role="status" style="margin:0;font-size:13px;"></p>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;">
          <button type="button" class="btn btn-primary btn-block" id="connectionSetupLoginBtn">Войти по номеру</button>
          <button type="button" class="btn btn-block" id="connectionSetupRetry">Проверить подключение</button>
        </div>
      </div>`;
      document.body.appendChild(el);
      $('connectionSetupLoginBtn').onclick = () => {
        openModal('modalAddSession');
      };
      $('connectionSetupRetry').onclick = async () => {
        const button = $('connectionSetupRetry');
        button.disabled = true;
        try {
          const result = await api('/api/connections');
          if (result.connections?.ready) window.location.reload();
          else showConnectionSetup(result);
        } catch (_) { $('connectionSetupStatus').textContent = 'Не удалось проверить. Повторите попытку.'; }
        finally { button.disabled = false; }
      };
      $('connectionSetupLoginBtn').focus();
    }
    const c = payload.connections || {};
    if ($('connectionSetupLoginBtn')) $('connectionSetupLoginBtn').hidden = Boolean(c.userbot);
    $('connectionSetupStatus').textContent = c.userbot ? 'Аккаунт подключён ✓' : 'Аккаунт ещё не подключён.';
  }

  /* ================= API Discovery & Fetch ================= */
  async function pingBase(url, timeoutMs = 2800) {
    if (!url || !url.startsWith('http')) return null;
    const clean = url.replace(/\/$/, '');
    const t0 = performance.now();
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(`${clean}/api/ping`, { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(timer);
      if (res.ok) return { url: clean, ms: Math.round(performance.now() - t0) };
    } catch (_) {}
    return null;
  }

  async function resolveApiUrl() {
    if (state.resolvePromise) return state.resolvePromise;
    state.resolvePromise = (async () => {
      const q = new URLSearchParams(window.location.search);
      const qApi = q.get('api');
      const host = window.location.hostname;
      const candidates = [];

      if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') {
        candidates.push(window.location.origin);
      }

      if(qApi && /^https?:\/\//.test(qApi) && !candidates.includes(qApi)) candidates.push(qApi);
      try {
        const res = await fetch('tunnel.json?v=' + Date.now(), { cache: 'no-store' });
        if (res.ok) {
          const j = await res.json();
          if (j.api_url && !candidates.includes(j.api_url)) candidates.push(j.api_url);
        }
      } catch (_) {}

      if (qApi && qApi.startsWith('http') && !candidates.includes(qApi)) candidates.push(qApi);
      const cached = readPreference('ayulite_api_url');
      if (cached && cached.startsWith('http') && !candidates.includes(cached)) candidates.push(cached);

      for (const cand of candidates) {
        const hit = await pingBase(cand, 2200);
        if (hit) {
          const changed = state.apiUrl !== hit.url;
          state.apiUrl = hit.url;
          writePreference('ayulite_api_url', hit.url);
          setStatus(true, `${hit.ms}ms`);
          if (changed) connectWebSocket();
          return true;
        }
      }

      state.apiUrl = (candidates[0] || window.location.origin).replace(/\/$/, '');
      setStatus(false, 'Offline');
      return false;
    })().finally(() => { state.resolvePromise = null; });
    return state.resolvePromise;
  }

  function authQuery() {
    if (state.authToken) return `auth=${encodeURIComponent(state.authToken)}&user_id=${encodeURIComponent(state.userId)}`;
    if (tg?.initData) return `initData=${encodeURIComponent(tg.initData)}`;
    return '';
  }

  function mediaUrl(rawPath) {
    if (!rawPath) return '';
    const base = state.apiUrl || window.location.origin;
    const full = rawPath.startsWith('http') ? rawPath : `${base}${rawPath}`;
    const aq = authQuery();
    if (!aq || full.includes('auth=') || full.includes('initData=')) return full;
    return full + (full.includes('?') ? '&' : '?') + aq;
  }

  async function api(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (state.authToken) {
      headers['X-User-Token'] = state.authToken;
      headers['X-User-Id'] = String(state.userId);
    }
    if (tg?.initData) headers['X-Telegram-Init-Data'] = tg.initData;
    opts.headers = headers;

    const base = state.apiUrl || window.location.origin;
    const full = path.startsWith('http') ? path : `${base}${path}`;
    const t0 = performance.now();

    try {
      const {response:res,body}=await window.AyuRequest.request(full,opts);
      let payload;
      try {payload=JSON.parse(body);} catch(_) {throw new Error('Сервер вернул некорректный ответ. Попробуйте обновить страницу');}
      if (!res.ok) {
        const err = payload || {};
        if (res.status === 413 && path.includes('/chat/fakeshot')) err.message='Макет слишком большой. Уменьшите число или размер фотографий.';
        if (res.status === 401) $('accessNotice')?.classList.remove('hidden');
        if (err.status === 'connections_required') showConnectionSetup(err);
        if (err.status === 'locked') showLockScreen(err.message || 'Бот временно недоступен.');
        if(res.status!==401)setStatus(true,'Сервер доступен');
        throw new Error(err.message || err.error || `HTTP ${res.status}`);
      }
      setStatus(true, `${Math.round(performance.now() - t0)}ms`);
      return payload;
    } catch (e) {
      if (e.name === 'TypeError' || e.name === 'RequestTimeoutError') {
        setStatus(false, 'Offline');
        resolveApiUrl().catch(() => {});
      }
      throw e;
    }
  }

  function syncNavIndicator() {
    const dock = $('navDock');
    const indicator = $('navIndicator');
    if (!dock || !indicator) return;
    const activeBtn = dock.querySelector('.nav-item.active');
    if (!activeBtn) { indicator.style.opacity = '0'; return; }
    const dockRect = dock.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (!btnRect.width || !btnRect.height) return;
    indicator.style.opacity = '1';
    indicator.style.width = `${btnRect.width}px`;
    indicator.style.height = `${btnRect.height}px`;
    indicator.style.transform = `translate3d(${btnRect.left - dockRect.left}px, ${btnRect.top - dockRect.top}px, 0)`;
  }

  /* ================= Navigation & Theme ================= */
  function switchTab(tab) {
    if (!['feed', 'vault', 'stealth', 'farm', 'system'].includes(tab)) return;
    if (state.activeTab !== tab) haptic('selection');
    state.scrollPositions[state.activeTab] = window.scrollY;
    state.activeTab = tab;
    document.dispatchEvent(new CustomEvent("ayulite:view", {detail:tab}));
    saveViewPreferences();
    if ($('accountScopeWrap')) $('accountScopeWrap').hidden = !['feed', 'vault', 'stealth'].includes(tab);
    document.querySelectorAll('.nav-item').forEach(b => {
      const active = b.dataset.tab === tab || (b.dataset.tab === 'system' && tab === 'farm');
      b.classList.toggle('active', active);
      b.setAttribute('aria-current', active ? 'page' : 'false');
    });
    requestAnimationFrame(() => {
      syncNavIndicator();
      window.scrollTo({ top: state.scrollPositions[tab] || 0 });
    });
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === `view-${tab}`));
    syncTelegramBackButton();

    if (tab === 'feed') {
      renderFeed();
      loadFeed();
    } else if (tab === 'vault') {
      loadVaultOverview();
    } else if (tab === 'stealth') {
      loadState();
      loadFarmAccounts();
    } else if (tab === 'farm') {
      loadFarmAll();
    } else if (tab === 'system') {
      loadState();
    }
  }

  function eventIdentity(event) {
    return JSON.stringify([eventChatKey(event), event.type, event.id ?? event.msg_id, event.time || event.event_at || event.timestamp || '']);
  }

  function unreadEvents(events) {
    return [...new Set(events.map(eventIdentity))].filter(key => !state.viewedEvents.has(key)).length;
  }

  function updateUnreadBadge() {
    const count = unreadEvents(state.pendingFeed || selectedEvents());
    const badge = $('feedUnreadBadge');
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.classList.toggle('hidden', !count);
  }

  function markEventsViewed(events) {
    let changed = false;
    for (const event of events) {
      const key = eventIdentity(event);
      if (state.viewedEvents.has(key)) continue;
      state.viewedEvents.add(key);
      changed = true;
    }
    if (changed) {
      state.viewedEvents = new Set([...state.viewedEvents].slice(-800));
      writePreference(`ayulite_viewed_events_${state.userId}`, JSON.stringify([...state.viewedEvents]));
    }
    updateUnreadBadge();
  }

  function readPreference(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function writePreference(key, value) {
    try { localStorage.setItem(key, value); } catch (_) {}
  }
  function saveViewPreferences() {
    if (!state.userId) return;
    writePreference(`ayulite_view_${state.userId}`, JSON.stringify({ filter: state.activeFilter, account: state.selectedSessionId, tab: state.activeTab, scroll: state.scrollPositions, accounts: state.accountViews }));
  }
  function restoreViewPreferences() {
    try {
      const saved = JSON.parse(readPreference(`ayulite_view_${state.userId}`) || '{}');
      if (['all', 'deleted', 'edited', 'ttl', 'reactions', 'media'].includes(saved.filter)) state.activeFilter = saved.filter;
      if (typeof saved.account === 'string') state.selectedSessionId = saved.account;
      if(saved.accounts && typeof saved.accounts==='object') state.accountViews = saved.accounts;
      if (saved.scroll && typeof saved.scroll === 'object') for (const key of ['feed','vault','stealth','farm','system']) if (Number.isFinite(saved.scroll[key])) state.scrollPositions[key] = Math.max(0,Math.min(saved.scroll[key],100000));
    } catch (_) {}
  }
  function scopedPath(path) {
    if (!state.selectedSessionId) return path;
    return path + (path.includes('?') ? '&' : '?') + 'session_id=' + encodeURIComponent(state.selectedSessionId);
  }
  function selectedEvents() {
    return state.selectedSessionId ? state.feedEvents.filter(e => e.session_id === state.selectedSessionId) : state.feedEvents;
  }
  function renderAccountPicker() {
    const picker = $('accountScopeSelect');
    if (!picker) return;
    picker.innerHTML = '<option value="">Все аккаунты</option>' + state.farmAccounts.map(account => `<option value="${esc(account.session_id)}">${esc(account.account_username ? '@' + account.account_username : account.account_name || 'Аккаунт')}</option>`).join('');
    if (state.selectedSessionId && !state.farmAccounts.some(account => account.session_id === state.selectedSessionId)) {
      setAccountScope('');
    }
    picker.value = state.selectedSessionId;
  }
  function setAccountScope(sessionId, refresh = true) {
    state.accountViews[state.selectedSessionId || 'all']={scroll:{...state.scrollPositions},filter:state.activeFilter};
    const remembered=state.accountViews[sessionId || 'all'];
    state.scrollPositions={};
    if(remembered?.scroll) for(const key of ['feed','vault','stealth','farm','system']) if(Number.isFinite(remembered.scroll[key])) state.scrollPositions[key]=Math.max(0,Math.min(100000,remembered.scroll[key]));
    if(['all','deleted','edited','ttl','reactions','media'].includes(remembered?.filter))state.activeFilter=remembered.filter;else state.activeFilter='all';
    document.querySelectorAll('#feedFilterChips [data-filter],#feedSummaryBar [data-filter]').forEach(b=>{b.classList.toggle('active',b.dataset.filter===state.activeFilter);b.setAttribute('aria-pressed',String(b.dataset.filter===state.activeFilter));});
    state.selectedSessionId = sessionId || '';
    state.eventChat = null;
    state.eventReturn = null;
    updateEventInboxHeading();
    $('btnBackToChatEvents').hidden = true;
    state.settingsReady = false;
    state.triggers = {};
    resetAccountIdentity();
    document.dispatchEvent(new CustomEvent('ayulite:account'));
    window.AyuUX?.clearSelection();
    state.archiveSearchRequest++;
    state.globalResults = [];
    resetVaultSearch();
    $('view-vault').classList.remove('vault-conversation-open');
    if ($('accountScopeSelect')) $('accountScopeSelect').value = state.selectedSessionId;
    saveViewPreferences();
    state.feedRequest++; state.vaultRequest++; state.chatRequest++;
    state.activeChatId = null;
    state.feedEvents = [];
    state.visibleEvents = [];
    state.vaultChats = [];
    updateFeedCounters();
    if ($('vaultConvWrap')) $('vaultConvWrap').style.display = 'none';
    if ($('vaultChatsCard')) $('vaultChatsCard').style.display = 'block';
    if ($('feedList')) $('feedList').innerHTML = '<div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div>';
    if ($('vaultChatsList')) $('vaultChatsList').innerHTML = '<div class="skeleton skeleton-row"></div>';
    state.pendingFeed = null;
    $('btnNewEvents').hidden = true;
    if (refresh) Promise.allSettled([loadFeed(), loadVaultOverview(), loadState()]);
    updateScopeNote();
  }
  async function copyText(text) {
    if (!text) return toast('В этом событии нет текста');
    try {
      await navigator.clipboard.writeText(text);
      toast('Текст скопирован', 'ok');
    } catch (_) {
      openDrawer('Копировать текст', `<p class="form-note">Выделите текст и скопируйте его.</p><textarea readonly class="input" rows="6" aria-label="Текст для копирования">${esc(text)}</textarea>`);
    }
  }
  function eventText(event) { return event.new_text || event.text || event.old_text || event.transcription || ''; }
  function showEventDetails(event) {
    if (!event) return;
    const account = state.farmAccounts.find(item => item.session_id === event.session_id);
    openDrawer('Сведения о событии', `<dl class="detail-grid"><dt>Аккаунт</dt><dd>${esc(account?.account_name || 'Подключённый аккаунт')}</dd><dt>Чат</dt><dd>${esc(event.chat_title || 'Не указан')}</dd><dt>Отправитель</dt><dd>${esc(event.sender_name || 'Не указан')}</dd><dt>Время</dt><dd>${esc(event.time || 'Не указано')}</dd></dl><div class="detail-message">${esc(eventText(event) || 'Событие без текста')}</div>`);
  }

  /* ================= Feed ================= */
  function updateFeedCounters() {
    let del = 0, ed = 0, ttl = 0, react = 0;
    for (const e of selectedEvents()) {
      const t = (e.type || '').toLowerCase();
      if (t === 'deleted') del++;
      else if (t === 'edited') ed++;
      else if (t === 'ttl') ttl++;
      else if (t === 'reaction' || t === 'reactions') react++;
    }
    const setTxt = (id, v) => { const n = $(id); if (n) n.textContent = String(v); };
    setTxt('hudDeleted', del); setTxt('cntDel', del);
    setTxt('hudEdited', ed); setTxt('cntEd', ed);
    setTxt('hudTtl', ttl); setTxt('cntTtl', ttl);
    setTxt('hudReactions', react); setTxt('cntReact', react);
    setTxt('cntAll', selectedEvents().length);
  }

  function eventChatKey(event) {
    return JSON.stringify([event.session_id || '', String(event.chat_id ?? event.chat_title ?? 'unknown')]);
  }

  function updateEventInboxHeading() {
    $('heading-feed').textContent = state.eventChat?.title || 'Чаты';
    $('btnEventInboxBack').hidden = !state.eventChat;
    syncTelegramBackButton();
    $('chatInboxControls').hidden = Boolean(state.eventChat);
    $('inboxHeadingActions').hidden = Boolean(state.eventChat);
    const topic = $('inboxTopicLink');
    topic.hidden = true;
    topic.removeAttribute('href');
    const request = ++state.topicRequest;
    const {session, id} = state.eventChat || {};
    if (!session || !id) return;
    archiveTool('topic', null, '?' + new URLSearchParams({session_id:session, chat_id:id})).then(({topic_url}) => {
      if (request !== state.topicRequest || !/^https:\/\/t\.me\/c\/\d+\/\d+$/.test(topic_url || '')) return;
      topic.href = topic_url;
      topic.hidden = false;
    }).catch(() => {});

  }

  function selectEventChat(chat) {
    state.eventChat = chat;
    updateEventInboxHeading();
    renderFeed();
    window.scrollTo(0, 0);
    $('heading-feed').focus({preventScroll: true});
  }

  function eventDay(event) {
    for (const value of [event.time, event.date, event.timestamp]) {
      const stamp = String(value || '');
      const iso = stamp.match(/^\d{4}-\d{2}-\d{2}/);
      if (iso) return iso[0];
      const legacy = stamp.match(/\|\s*(\d{2})\.(\d{2})\.(\d{4})$/);
      if (legacy) return [legacy[3], legacy[2], legacy[1]].join('-');
    }
    return '';
  }

  function renderEventChats(list, items) {
    const groups = new Map();
    for (const event of items) {
      const key = eventChatKey(event);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(event);
    }
    const unreadByChat = new Map();
    const counted = new Set();
    for (const event of selectedEvents()) {
      const identity = eventIdentity(event);
      if (state.viewedEvents.has(identity) || counted.has(identity)) continue;
      counted.add(identity);
      const key = eventChatKey(event);
      unreadByChat.set(key, (unreadByChat.get(key) || 0) + 1);
    }
    const labels = {deleted:'Удалено', edited:'Правка', reaction:'Реакция', reactions:'Реакция', ttl:'По таймеру'};
    const tones = {deleted:'delete', edited:'edit', reaction:'reaction', reactions:'reaction'};
    list.innerHTML = '<div class="event-inbox">' + [...groups].map(([key, events]) => {
      const latest = events[0];
      const title = latest.chat_title || latest.sender_name || 'Чат';
      const account = state.farmAccounts.find(item => item.session_id === latest.session_id);
      const accountName = !state.selectedSessionId && state.farmAccounts.length > 1 ? account?.account_name : '';
      const type = latest.type;
      const matching = events.filter(event => event.type === type || (type === 'reaction' && event.type === 'reactions') || (type === 'reactions' && event.type === 'reaction')).length;
      const label = latest.action === 'removed' ? 'Реакция снята' : labels[type] || 'Событие';
      const unread = unreadByChat.get(key) || 0;
      const photo = latest.media_type === 'photo' && latest.media_url ? mediaUrl(latest.media_url) : '';

      const snippet = latest.message_text || eventText(latest);
      const preview = photo && (!snippet || snippet.startsWith('['))
        ? 'Фото'
        : snippet || (latest.media_url ? 'Вложение' : 'Событие');

      const time = String(latest.time || latest.timestamp || '').match(/\b\d{1,2}:\d{2}\b/)?.[0] || '';
      const initial = Array.from(title.trim())[0]?.toUpperCase() || '·';
      return `<button type="button" class="event-chat-row ${unread ? 'has-unread' : ''}" data-event-chat="${esc(key)}" data-event-title="${esc(title)}" data-event-session="${esc(latest.session_id || '')}" data-event-chat-id="${esc(latest.chat_id || '')}">
        <span class="inbox-avatar" aria-hidden="true">${esc(initial)}</span>
        <span class="inbox-identity"><strong>${esc(title)}</strong><span>${esc(accountName ? accountName + ' · ' + preview : preview)}</span></span>
        ${photo ? `<img class="inbox-thumbnail" src="${esc(photo)}" alt="" loading="lazy">` : ''}
        <span class="inbox-meta"><time>${esc(time)}</time><span class="inbox-tag ${tones[type] || ''}">${esc(label)}${matching > 1 ? ' · ' + matching : ''}</span>${unread ? `<span class="inbox-unread">${unread === 1 ? '1 новое' : unread + ' новых'}</span>` : ''}</span>
      </button>`;
    }).join('') + '</div>';
    $('feedResultCount').textContent = countLabel(groups.size, 'чат', 'чата', 'чатов');
  }

  function renderFeed() {
    const list = $('feedList');
    if (!list) return;
    const q = state.searchQuery;
    const f = state.activeFilter;
    $('btnInboxFilters').classList.toggle('has-filter', f !== 'all' || Boolean(state.dateFrom || state.dateTo));
    updateUnreadBadge();

    const items = selectedEvents().filter(e => {
      if (state.eventChat) return eventChatKey(e) === state.eventChat.key;
      const t = (e.type || '').toLowerCase();
      const day = eventDay(e);
      if ((state.dateFrom || state.dateTo) && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
      if (state.dateFrom && day < state.dateFrom) return false;
      if (state.dateTo && day > state.dateTo) return false;
      if (f === 'media') { if (!e.media_url && !['photo', 'video', 'voice', 'audio', 'document', 'video_note'].includes(e.media_type)) return false; }
      else if (f !== 'all') {
        if (f === 'reactions') { if (t !== 'reaction' && t !== 'reactions') return false; }
        else if (t !== f) return false;
      }
      if (q) {
        const hay = `${e.sender_name || ''} ${e.chat_title || ''} ${e.text || ''} ${e.old_text || ''} ${e.new_text || ''} ${e.transcription || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    state.visibleEvents = items.slice(0, 120);
    if ($('feedResultCount')) $('feedResultCount').textContent = countLabel(items.length, 'событие', 'события', 'событий');
    if (!items.length) {
      list.innerHTML = selectedEvents().length ? emptyState('Ничего не найдено', 'Попробуйте другой запрос или выберите фильтр «Все».') : emptyState('Событий пока нет', 'Здесь появятся изменения сообщений из подключённых аккаунтов.');
      return;
    }

    if (!state.eventChat) return renderEventChats(list, items);
    if (state.activeTab === 'feed' && !document.hidden) markEventsViewed(state.visibleEvents);

    const typeMap = {
      deleted: ['Удалено', 'err'],
      edited: ['Правка', 'warn'],
      ttl: ['Таймер', 'acc'],
      reaction: ['Реакция', 'ok'],
      reactions: ['Реакция', 'ok'],
      keyword: ['Триггер', 'warn'],
    };

    list.innerHTML = items.slice(0, 120).map((e, idx) => {
      const evType = (e.type || '').toLowerCase();
      const [lbl, cls] = typeMap[evType] || [e.type || 'Событие', ''];
      const typeClass = ['deleted', 'edited', 'ttl', 'reaction', 'reactions', 'keyword'].includes(evType) ? `event-${evType}` : '';
      const mUrl = e.media_url ? mediaUrl(e.media_url) : '';
      let bodyHtml = '';
      if (e.type === 'edited' && (e.old_text || e.new_text)) {
        bodyHtml = `<div class="diff-label">Было</div><div class="event-diff-old">${esc(e.old_text || '')}</div><div class="diff-label">Стало</div><div class="event-diff-new">${esc(e.new_text || e.text || '')}</div>`;
      } else {
        bodyHtml = `<div class="event-body">${esc(e.text || (e.media_type ? `[${e.media_type}]` : ''))}</div>`;
      }
      if (e.transcription) {
        bodyHtml += `<div class="row-sub" style="margin-top:6px;padding:6px 8px;background:var(--bg-elev);border-radius:6px;">Текст аудио: ${esc(e.transcription)}</div>`;
      }
      let mediaHtml = '';
      if (mUrl) {
        if (e.media_type === 'voice' || e.media_type === 'audio') {
          mediaHtml = `<div class="event-media"><audio controls preload="none" src="${esc(mUrl)}" style="width:100%;height:36px;"></audio></div>`;
        } else if (e.media_type === 'video' || e.media_type === 'video_note') {
          mediaHtml = `<div class="event-media"><video controls preload="metadata" src="${esc(mUrl)}" style="max-width:100%;max-height:220px;border-radius:8px;"></video></div>`;
        } else if (['photo', 'sticker'].includes(e.media_type)) {
          mediaHtml = `<div class="event-media"><button type="button" class="event-photo" aria-label="Открыть изображение" data-lightbox="${esc(mUrl)}"><img loading="lazy" src="${esc(mUrl)}" alt="" data-lightbox="${esc(mUrl)}"></button></div>`;
        } else {
          mediaHtml = `<div class="event-media"><a class="btn btn-sm" href="${esc(mUrl)}" download>Скачать файл</a></div>`;
        }
      }
      const sender = e.sender_username ? '@' + e.sender_username : (e.sender_name || 'Собеседник');
      const time = String(e.time || '').match(/\b\d{1,2}:\d{2}\b/)?.[0] || e.time || '';
      const joined = idx > 0 && e.chat_id && String(items[idx-1].chat_id) === String(e.chat_id) && items[idx-1].session_id === e.session_id;
      const day = eventDay(e);
      const dateLabel = day && (idx === 0 || eventDay(items[idx - 1]) !== day)
        ? `<div class="inbox-event-date"><time datetime="${day}">${new Date(day + 'T12:00:00').toLocaleDateString('ru-RU', {day:'numeric', month:'long'})}</time></div>`
        : '';
      return `${dateLabel}<article class="event-card ${typeClass} ${joined ? 'event-joined' : ''}">
        <div class="event-top">
          <span class="event-avatar" aria-hidden="true">${esc((e.sender_name || sender).slice(0, 1).toUpperCase())}</span>
          <div class="event-identity"><span class="event-sender">${esc(sender)}</span></div>
          <div class="event-stamp"><span class="event-meta" title="${esc(e.time || '')}">${esc(time)}</span><span class="tag ${cls}">${esc(lbl)}</span></div>
        </div>
        <div class="event-content">${eventText(e).length > 450 ? `<details class="long-message"><summary>Показать сообщение целиком</summary>${bodyHtml}</details>` : bodyHtml}${mediaHtml}</div>
        <div class="event-actions">
          ${e.chat_id ? `<button type="button" class="btn" data-open-message="${esc(e.msg_id || '')}" data-open-chat="${esc(e.chat_id)}" data-chat-title="${esc(e.chat_title || 'Диалог')}" data-open-session="${esc(e.session_id || '')}">Показать в переписке</button>` : ''}
          <details class="inbox-event-menu"><summary aria-label="Действия с событием">⋯</summary><div>
            <button type="button" class="btn btn-sm" data-copy-event="${idx}" ${eventText(e) ? '' : 'disabled'}>Копировать</button>
            <button type="button" class="btn btn-sm" data-event-info="${idx}">Сведения</button>
          </div></details>
        </div>
      </article>`;

    }).join('');
  }

  function applyFeed(items, force = false) {
    const previous = JSON.stringify(state.feedEvents);
    if (!force && !state.feedRenderFailed && JSON.stringify(items) === previous) return;
    if (state.feedRenderFailed) force = true;
    state.feedRenderFailed = false;
    if (!force && state.activeTab === 'feed' && (window.scrollY > 180 || [...document.querySelectorAll('#feedList audio, #feedList video')].some(media => !media.paused))) {
      state.pendingFeed = items;
      const count = Math.max(0, items.filter(item => !state.feedEvents.some(old => JSON.stringify(old) === JSON.stringify(item))).length);
      $('btnNewEvents').textContent = count ? `Новых событий: ${count}` : 'Обновить события';
      $('btnNewEvents').hidden = false;
      updateUnreadBadge();
      return;
    }
    state.feedEvents = items;
    state.pendingFeed = null;
    $('btnNewEvents').hidden = true;
    updateFeedCounters();
    renderFeed();
  }

  async function loadFeed() {
    if (!state.userId) return;
    const requestId = ++state.feedRequest;
    try {
      const res = await api(scopedPath(`/api/feed/${state.userId}?limit=120`));
      if (requestId !== state.feedRequest) return;
      state.lastFeedRead = new Date();
      renderArchiveHealth();
      applyFeed(res.items || []);
      if ($('feedUpdated')) $('feedUpdated').textContent = 'Обновлено в ' + new Date().toLocaleTimeString('ru-RU', {hour:'2-digit',minute:'2-digit'});
    } catch (err) {
      if (requestId !== state.feedRequest) return;
      state.feedRenderFailed = true;
      if ($('feedResultCount')) $('feedResultCount').textContent = 'Нет данных';
      if ($('feedList')) $('feedList').innerHTML = emptyState('Не удалось загрузить события', 'Проверьте подключение и попробуйте ещё раз.', 'feed');
    }
  }

  /* ================= State & Triggers ================= */
  function resetAccountIdentity() {
      if($('opAvatarImg')){$('opAvatarImg').style.display='none';$('opAvatarImg').removeAttribute('src');}
      if($('opAvatarInitial')){$('opAvatarInitial').style.display='';$('opAvatarInitial').textContent='A';}
      if($('opWorkerStatus'))$('opWorkerStatus').textContent='Проверяем';
      if($('vaultForumLink')){$('vaultForumLink').removeAttribute('href');$('vaultForumLink').classList.add('hidden');}
      if($('vaultForumMeta'))$('vaultForumMeta').textContent='Подключите группу, чтобы получать логи по отдельным темам.';
      $('btnSyncVaultForum').hidden = false;
      if($('opName'))$('opName').textContent='Аккаунт не выбран';
      if($('opUsername'))$('opUsername').textContent='';
  }

  async function loadState() {
    if (!state.userId) return;
    const requestId = ++state.stateRequest;
    state.settingsReady=false;
    try {
      document.querySelectorAll('.trigger-sw').forEach(sw => { sw.disabled = true; });
      const data = await api(scopedPath(`/api/state/${state.userId}`));
      if (requestId !== state.stateRequest) return;
      state.settingsReady = true;
      state.tierRank = Number(data.tier?.rank || 0);
      $('btnOpenFakeshot').textContent = state.tierRank >= 2 ? 'Конструктор переписок' : 'Конструктор переписок · Premium';
      $('settingsLoadError')?.remove();
      updateScopeNote();
      if ($('planName')) $('planName').textContent = data.tier?.name || 'Базовый';
      if ($('planUsage')) $('planUsage').textContent = `${countLabel(state.farmAccounts.length, 'аккаунт', 'аккаунта', 'аккаунтов')} из ${data.tier?.max_workers >= 999 ? '∞' : data.tier?.max_workers ?? '—'} · ${data.tier?.expires_display || 'Срок не указан'}`;
      if (data.tier) {
        const key = String(data.tier.key || '').toLowerCase();
        const wasAdmin = state.isAdmin;
        state.isAdmin = Boolean(data.is_admin) || key === 'creator' || key === 'owner' || key === 'admin';
        if (state.isAdmin && !wasAdmin) loadProxies();
        state.tier = ({ creator: 'Владелец', owner: 'Владелец', pro: 'Pro', premium: 'Premium', ultimate: 'Premium', none: 'Базовый' })[key] || data.tier.name || 'Тариф';
        if ($('userTierBadge')) $('userTierBadge').textContent = state.tier;
        if ($('opTierBadge')) $('opTierBadge').textContent = state.tier;
      }
      if (data.triggers) {
        state.triggers = data.triggers;
        document.querySelectorAll('.trigger-sw').forEach(sw => {
          const k = sw.dataset.trigger;
          if (sw.dataset.saving) return;
          sw.checked = state.triggers[k] === true;
          sw.indeterminate = state.triggers[k] === null;
          const premiumOnly = ['auto_ttl','silent_ear','stealth_typing','voip_guard'].includes(k);
          const locked = premiumOnly && Number(data.tier?.rank || 0) < 2;
          sw.disabled = locked || !data.workers_list?.some(w => w.id !== 'default');
          const row = sw.closest('.row');
          row.classList.toggle('is-locked', locked);
          if (locked) row.dataset.lockedFeature = k;
          else delete row.dataset.lockedFeature;
          let marker = row.querySelector('.tier-feature-label');
          if (locked && !marker) {
            marker = document.createElement('span');
            marker.className = 'tier-feature-label tag';
            marker.textContent = 'Premium';
            row.querySelector('div').append(marker);
          }
          if (!locked) marker?.remove();
          row.classList.toggle('is-enabled', sw.checked);
          sw.title = sw.indeterminate ? 'У аккаунтов разные настройки' : '';
          sw.setAttribute('aria-checked', sw.indeterminate ? 'mixed' : String(sw.checked));
        });
      }
      resetAccountIdentity();
      if (data.account && data.account.name) {
        const acc = data.account;
        if ($('opName')) $('opName').textContent = acc.name;
        if ($('opUsername')) $('opUsername').textContent = acc.username ? `@${acc.username}` : (acc.phone || '');
        if ($('opAvatarInitial')) $('opAvatarInitial').textContent = acc.name.slice(0, 1).toUpperCase();
        if (acc.avatar_url && $('opAvatarImg')) {
          $('opAvatarImg').src = mediaUrl(acc.avatar_url);
          $('opAvatarImg').onload = () => {
            if(requestId!==state.stateRequest)return;
            $('opAvatarImg').style.display = 'block';
            if ($('opAvatarInitial')) $('opAvatarInitial').style.display = 'none';
          };
        }
      }
      if (data.worker && $('opWorkerStatus')) {
        const on = data.worker.status === 'online';
        $('opWorkerStatus').textContent = on ? 'Подключено' : 'Остановлено';
        $('opWorkerStatus').className = `tag ${on ? 'ok' : 'err'}`;
      }
      if (data.forum) {
        if (data.forum.channel_id && $('vaultForumMeta')) {
          $('vaultForumMeta').textContent = 'Группа подключена. Настройки доставки доступны в каждом чате.';
          $('btnSyncVaultForum').hidden = true;
        }
        const channel = String(data.forum.channel_id || '').match(/^-100([1-9][0-9]*)$/)?.[1];
        const groupLink = channel ? `https://t.me/c/${channel}/1` : data.forum.invite_link;
        if (groupLink && $('vaultForumLink')) {
          $('vaultForumLink').href = groupLink;
          $('vaultForumLink').classList.remove('hidden');
        }
      }
      } catch (error) {
      if(requestId!==state.stateRequest)return;
      state.settingsReady = false;
      document.querySelectorAll('.trigger-sw').forEach(sw=>{sw.disabled=true;});
      let notice=$('settingsLoadError');
      if(!notice){notice=document.createElement('div');notice.id='settingsLoadError';notice.className='settings-error';notice.setAttribute('role','status');$('ruleScopeNote').after(notice);}
      notice.innerHTML='Не удалось загрузить настройки. <button type="button" class="btn btn-sm" data-retry="settings">Повторить</button>';
      }
  }

  /* ================= Vault ================= */
  function renderVaultChats() {
    const list = $('vaultChatsList');
    if (!list) return;
    const q = state.vaultFilter.toLowerCase();
    const chats = (Array.isArray(state.vaultChats) ? state.vaultChats : []).filter(c => {
      const t = (c.chat_title || c.title || '').toLowerCase();
      return !q || t.includes(q);
    });
    if ($('vaultChatsTotal')) $('vaultChatsTotal').textContent = countLabel(chats.length, 'чат', 'чата', 'чатов');
    if (!chats.length) {
      list.innerHTML = emptyState(state.vaultFilter ? 'Чат не найден' : 'Сейф пока пуст', state.vaultFilter ? 'Попробуйте другое название.' : 'Сохранённые сообщения появятся здесь, когда подключённый аккаунт начнёт работать.');
      return;
    }
    list.innerHTML = chats.map(c => {
      const title = c.chat_title || c.title || `Чат ${c.chat_id}`;
      const preview = c.last_text || c.preview || 'Сохранённое сообщение';
      const cnt = c.total_count ?? c.deleted_count ?? 0;
      const active = String(state.activeChatId) === String(c.chat_id) ? 'active' : '';
      return `<div role="button" tabindex="0" class="chat-row ${active}" data-vault-chat="${esc(c.chat_id)}" data-vault-title="${esc(title)}">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
          <span class="avatar-circle">${esc(title.slice(0, 1).toUpperCase())}</span>
          <div style="min-width:0;flex:1;">
            <div class="row-title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(title)}</div>
            <div class="row-sub" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(preview)}</div>
          </div>
        </div>
        <span class="tag">${cnt}</span>
      </div>`;
    }).join('');
  }

  async function loadVaultOverview() {
    if (!state.userId) return;
    const requestId = ++state.vaultRequest;
    try {
      const res = await api(scopedPath(`/api/vault/overview/${state.userId}`));
      if (requestId !== state.vaultRequest) return;
      state.lastArchiveRead = new Date();
      renderArchiveHealth();
      const rawChats = res.chats;
      state.vaultChats = Array.isArray(rawChats)
        ? rawChats
        : [...(rawChats?.dm || []), ...(rawChats?.groups || []), ...(rawChats?.channels || [])];
      renderVaultChats();
      if (state.activeTab === 'vault' && window.innerWidth >= 1180 && state.vaultChats.length && !state.activeChatId) {
        const first = state.vaultChats[0];
        openVaultChat(first.chat_id, first.chat_title || first.title || `Чат ${first.chat_id}`);
      }
    } catch (err) {
      if (requestId !== state.vaultRequest) return;
      if ($('vaultChatsList')) $('vaultChatsList').innerHTML = emptyState('Не удалось открыть архив', 'Проверьте подключение к серверу.', 'vault');
    }
  }

  async function openVaultChat(chatId, title, messageId = null) {
    const requestId = ++state.chatRequest;
    document.dispatchEvent(new Event("ayulite:chat"));
    state.activeChatId = chatId;
    $('view-vault').classList.add('vault-conversation-open');
    syncTelegramBackButton();
    state.activeChatTitle = title || `Чат ${chatId}`;
    $('archiveSearch').value = '';
    $('archiveType').value = 'all';
    state.archiveMessages = [];
    renderVaultChats();
    if (window.innerWidth < 1180 && $('vaultChatsCard')) $('vaultChatsCard').style.display = 'none';
    if ($('vaultConvWrap')) $('vaultConvWrap').style.display = 'block';
    if ($('activeChatTitle')) $('activeChatTitle').textContent = state.activeChatTitle;
    if ($('vaultMessagesStream')) $('vaultMessagesStream').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';

    try {
      const res = messageId && state.selectedSessionId ? await archiveTool('context', null, '?' + new URLSearchParams({session_id:state.selectedSessionId,chat_id:chatId,msg_id:messageId})) : await api(scopedPath(`/api/vault/messages/${state.userId}/${encodeURIComponent(chatId)}`));
      if (requestId !== state.chatRequest) return;
      state.archiveMessages = res.messages || [];
      renderArchiveMessages();
      if (messageId) requestAnimationFrame(() => {
        const target = [...document.querySelectorAll('[data-archive-message]')].find(el => el.dataset.archiveMessage === String(messageId));
        if (target) {target.classList.add('message-target');target.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});target.setAttribute('tabindex','-1');target.focus({preventScroll:true});}
        else toast('Сообщение больше не хранится в архиве','err');
      });
    } catch (err) {
      if (requestId !== state.chatRequest) return;
      if ($('vaultMessagesStream')) $('vaultMessagesStream').innerHTML = emptyState('Не удалось открыть диалог', 'Попробуйте открыть его ещё раз.');
    }
  }

  function renderArchiveMessages() {
      const query = ($('archiveSearch')?.value || '').toLowerCase().trim();
      const type = $('archiveType')?.value || 'all';
      const msgs = state.archiveMessages.filter(m => {
        if (query && !`${m.text || ''} ${m.transcription || ''} ${m.sender_name || ''}`.toLowerCase().includes(query)) return false;
        if (type === 'photo') return ['photo', 'video', 'video_note'].includes(m.media_type);
        if (type === 'voice') return ['voice', 'audio'].includes(m.media_type);
        if (type === 'document') return m.media_type === 'document';
        if (type === 'text') return Boolean(m.text);
        return true;
      });
      $('archiveResult').textContent = countLabel(msgs.length, 'сообщение', 'сообщения', 'сообщений');
      const stream = $('vaultMessagesStream');
      if (!stream) return;
      if (!msgs.length) {
        stream.innerHTML = emptyState('Сообщений нет', query || type !== 'all' ? 'Измените запрос или тип сообщений.' : 'Сохранённые сообщения появятся здесь.');
        return;
      }
      stream.innerHTML = msgs.map(m => {
        const cls = m.is_deleted ? 'deleted' : (m.is_edited ? 'edited' : '');
        const rawUrl = m.media_url || (m.has_media && m.session_id && m.chat_id && m.msg_id ? `/api/vault/media/${m.session_id}/${m.chat_id}/${m.msg_id}` : '');
        const mUrl = rawUrl ? mediaUrl(rawUrl) : '';
        let media = '';
        if (mUrl) {
          if (m.media_type === 'voice' || m.media_type === 'audio') {
            media = `<audio controls preload="none" src="${esc(mUrl)}" style="width:100%;height:34px;margin-top:6px;"></audio>`;
          } else if (m.media_type === 'video' || m.media_type === 'video_note') {
            media = `<video controls preload="metadata" src="${esc(mUrl)}" style="max-width:100%;max-height:200px;margin-top:6px;border-radius:6px;"></video>`;
          } else {
            media = `<img loading="lazy" src="${esc(mUrl)}" alt="" data-lightbox="${esc(mUrl)}" style="max-width:100%;max-height:200px;margin-top:6px;border-radius:6px;cursor:zoom-in;">`;
          }
        }
        return `<div class="msg-bubble ${cls}" data-archive-message="${esc(m.msg_id)}">
          <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;">
            <span style="font-weight:600;font-size:12px;">${esc(m.sender_name || 'Собеседник')}</span>
            <span class="event-meta">#${esc(m.msg_id)} • ${esc(m.date || '')}</span>
          </div>
          ${m.text ? `<div class="event-body">${esc(m.text)}</div>` : ''}
          ${m.transcription ? `<div class="row-sub" style="margin-top:4px;">Текст аудио: ${esc(m.transcription)}</div>` : ''}
          ${media}
          <div class="event-actions"><button type="button" class="btn" data-message-history="${esc(m.msg_id)}" data-message-session="${esc(m.session_id || state.selectedSessionId)}">История</button><button type="button" class="btn" data-bookmark="${esc(m.msg_id)}" data-message-session="${esc(m.session_id || state.selectedSessionId)}">Сохранить в избранное</button><button type="button" class="btn" data-copy-text="${esc(m.text || m.transcription || '')}" ${m.text || m.transcription ? '' : 'disabled'}>Копировать текст</button></div>
        </div>`;
      }).join('');
  }

  /* ================= Stealth & Recon ================= */
  async function loadOnlineTracker() {
    const box = $('onlineTrackerList');
    if (!box || !state.userId) return;
    try {
      const res = await api('/api/automation/contacts?session_id=' + encodeURIComponent(state.selectedSessionId || (state.farmAccounts.length===1?state.farmAccounts[0].session_id:'')));
      const entries = Object.entries(Object.fromEntries((res.items || []).map(item=>[item.id,item])));
      box.innerHTML = entries.length ? entries.map(([tid, info]) => `
        <div class="row" style="padding:8px 0;">
          <div>
            <div class="row-title">${esc(info.name || tid)}</div>
            <div class="row-sub">${esc(info.last_seen || 'ожидание')} • сессий сегодня: ${info.sessions_today || 0}</div>
          </div>
          <button type="button" class="btn btn-sm btn-danger" data-tracker-del="${esc(tid)}">Удалить</button>
        </div>
      `).join('') : '<div class="empty" style="padding:12px;">Список отслеживания пуст</div>';
    } catch (_) {}
  }

  /* ================= Farm & Operations ================= */
  async function loadFarmAll() {
    if (!state.userId) return;
    await Promise.allSettled([
      loadFarmAccounts(),
      loadFarmHealth(),
      loadProxies()
    ]);
  }

  async function loadFarmAccounts() {
    const list = $('farmAccountsList');
    if (!list || !state.userId) return;
    try {
      const res = await api(`/api/farm/accounts/${state.userId}`);
      const accs = res.accounts || [];
      state.farmAccounts = accs;state.accountsLoaded=true;
        if($('accountWelcome'))$('accountWelcome').hidden=accs.length>0;
      if($('btnAddSessionOpen'))$('btnAddSessionOpen').hidden=accs.length===0;
      if($('farmAccountsList'))$('farmAccountsList').hidden=accs.length===0;
      if($('farmSubTabs'))$('farmSubTabs').hidden=accs.length===0;
      renderArchiveHealth();
      renderAccountPicker();
      updateScopeNote();
      if ($('accountCount')) $('accountCount').textContent = countLabel(accs.length, 'аккаунт', 'аккаунта', 'аккаунтов');
      if (!accs.length) {
        if (state.activeTab === 'feed' && !state.feedEvents.length && !state.didOnboard) { state.didOnboard = true; switchTab('farm'); }
        list.replaceChildren();
        return;
      }
      list.innerHTML = accs.map(a => {
        const on = Boolean(a.is_running);
        const needsLogin = ['revoked', 'error'].includes(a.status);
        const name = a.account_name || 'Аккаунт Telegram';
        return `<article class="account-row">
          <span class="account-avatar" aria-hidden="true">${esc(name.slice(0, 1).toUpperCase())}</span>
          <div><div class="account-name"><button type="button" class="account-title" data-account-detail="${esc(a.session_id)}">${esc(name)}</button> <span class="tag ${on ? 'ok' : ''}">${needsLogin ? 'Требуется вход' : (on ? 'Подключён' : 'Остановлен')}</span></div>
          <div class="account-info">${esc(a.phone || a.account_phone || 'Номер не указан')}</div></div>
          <div class="account-actions">
            ${needsLogin ? '<span class="row-sub">Подключите аккаунт заново через бота</span>' : `
            
            
            <details><summary class="btn btn-sm">Управление</summary><div class="more-actions"><button type="button" class="btn btn-sm" data-farm-devices="${esc(a.session_id)}">Сеансы Telegram</button><button type="button" class="btn btn-sm" data-farm-ctrl="${on ? 'stop' : 'start'}" data-sid="${esc(a.session_id)}">${on ? 'Остановить' : 'Запустить'}</button>
              <button type="button" class="btn btn-sm" data-farm-ctrl="restart" data-sid="${esc(a.session_id)}">Переподключить</button>
              <button type="button" class="btn btn-sm btn-danger" data-farm-ctrl="delete" data-sid="${esc(a.session_id)}">Удалить подключение</button>
            </div></details>`}
          </div>
        </article>`;
      }).join('');
    } catch (err) {
      if ($('accountCount')) $('accountCount').textContent = 'Нет данных';
      list.innerHTML = emptyState('Не удалось загрузить аккаунты', 'Проверьте подключение к серверу и попробуйте ещё раз.', 'farm');
    }
  }

  async function loadFarmHealth() {
    try {
      const [mRes, hRes] = await Promise.allSettled([
        api('/api/metrics'),
        api(`/api/health/workers/${state.userId}`)
      ]);
      if (mRes.status === 'fulfilled' && mRes.value?.totals) {
        const t = mRes.value.totals;
        if ($('mIntercepted')) $('mIntercepted').textContent = String(t.messages_intercepted ?? 0);
        if ($('mDeletes')) $('mDeletes').textContent = String(t.deletes_intercepted ?? 0);
        if ($('mMedia')) $('mMedia').textContent = String(t.media_intercepted ?? 0);
        if ($('mVault')) $('mVault').textContent = String(t.vault_deliveries ?? 0);
      }
      if (hRes.status === 'fulfilled' && hRes.value?.workers) {
        const chips = $('farmHealthChips');
        if (chips) {
          chips.innerHTML = hRes.value.workers.map(w => {
            const cls = w.flood_wait ? 'warn' : (w.is_running ? 'ok' : 'err');
            const ping = w.ping_ms != null ? `${w.ping_ms}ms` : (w.is_running ? 'ON' : 'OFF');
            return `<span class="tag ${cls}">${esc(w.name)} • ${ping}${w.dc_id ? ' DC' + w.dc_id : ''}</span>`;
          }).join('');
        }
        const sel = $('selectTrapSession');
        if (sel) {
          const prev = state.selectedSessionId || sel.value;
          sel.innerHTML = hRes.value.workers.map(w => `<option value="${esc(w.session_id)}">${esc(w.name)}</option>`).join('');
          if (prev && hRes.value.workers.some(w => w.session_id === prev)) sel.value = prev;
          if (sel.value) loadKeywordTraps(sel.value);
        }
      }
    } catch (_) {}
  }

  async function loadKeywordTraps(sid) {
    const box = $('keywordTrapList');
    if (!box || !sid) return;
    try {
      const res = await api('/api/farm/keyword_trap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sid, action: 'list' })
      });
      const traps = res.traps || [];
      box.innerHTML = traps.length ? traps.map(t =>
        `<button type="button" class="tag acc" data-trap-del="${esc(t)}" title="Нажмите, чтобы удалить">${esc(t)} ×</button>`
      ).join('') : '<span class="row-sub">Триггеры не заданы</span>';
    } catch (_) {}
  }

  async function loadProxies() {
    const box = $('proxyPoolList');
    if (!box) return;
    if (!state.isAdmin) {
      box.innerHTML = '<span class="row-sub">Управление прокси доступно администратору</span>';
      return;
    }
    try {
      const res = await api('/api/farm/proxies');
      const list = res.proxies || [];
      box.innerHTML = list.length ? list.map(p => `
        <div class="row" style="padding:7px 0;">
          <span><span class="tag ${p.alive ? 'ok' : 'err'}">${p.alive ? 'OK' : 'DEAD'}</span> ${esc(p.proxy_type)}://${esc(p.addr)}:${p.port}</span>
          <button type="button" class="btn btn-sm btn-danger" data-proxy-del="${esc(p.id)}" aria-label="Удалить прокси">Удалить</button>
        </div>
      `).join('') : '<span class="row-sub">Прокси не добавлены</span>';
    } catch (_) {
      box.innerHTML = '<span class="row-sub">Управление прокси доступно администратору</span>';
    }
  }

  /* ================= WebSocket ================= */
  function connectWebSocket() {
    if (!state.userId || !state.apiUrl) return;
    clearTimeout(state.reconnectTimer);
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) return;
    clearInterval(state.wsPingTimer);
    state.wsPingTimer = null;
    if (state.ws) { try { state.ws.onclose = null; state.ws.close(); } catch (_) {} }
    const base = state.apiUrl;
    const proto = base.startsWith('https') ? 'wss:' : 'ws:';
    const host = base.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const aq = authQuery();
    const wsUrl = `${proto}//${host}/ws/${state.userId}${aq ? '?' + aq : ''}`;

    try { state.ws = new WebSocket(wsUrl); } catch (_) { return; }
    state.ws.onopen = () => {
      state.wsReconnectAttempt = 0;
      setStatus(true, 'Live');
      clearInterval(state.wsPingTimer);
      state.wsPingTimer = setInterval(() => {
        if (state.ws && state.ws.readyState === WebSocket.OPEN) {
          try { state.ws.send('ping'); } catch (_) {}
        }
      }, 18000);
    };
    state.ws.onmessage = (ev) => {
      if (ev.data === 'pong') return;
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'reaction_event' && msg.data) document.dispatchEvent(new CustomEvent('ayulite:reaction', {detail:msg.data}));
        if (msg.type === 'reaction_event' || msg.type === 'new_intercept' || msg.type === 'message_edited' || msg.type === 'message_deleted' || msg.type === 'keyword_trap_hit') {
          const item = msg.data || msg;
          // Some socket messages omit the account or use a legacy media path.
          // The feed endpoint returns the correctly scoped event and its media URL.
          if (!state.selectedSessionId || !item.session_id || item.session_id === state.selectedSessionId) {
            if (!state.feedRefreshTimer) state.feedRefreshTimer = setTimeout(() => {
              state.feedRefreshTimer = null;
              loadFeed();
            }, 180);
          }
          if (msg.type === 'keyword_trap_hit') {
            toast(`Триггер: ${(item.keywords || []).join(', ')}`, 'ok');
          }
        } else if (msg.type === 'trigger_state_change' && msg.data) {
          if (msg.data.session_id && msg.data.session_id !== state.selectedSessionId) { loadState(); return; }
          state.triggers[msg.data.name] = Boolean(msg.data.enabled);
          const sw = document.querySelector(`.trigger-sw[data-trigger="${msg.data.name}"]`);
          if (sw && !sw.dataset.saving) {
            sw.checked = Boolean(msg.data.enabled);
            sw.indeterminate = false;
            sw.setAttribute('aria-checked', String(Boolean(msg.data.enabled)));
            sw.closest('.row')?.classList.toggle('is-enabled', Boolean(msg.data.enabled));
          }
        } else if (msg.type === 'worker_recovered') {
          toast(`Подключение восстановлено: ${msg.data?.name || ''}`, 'ok');
          if (state.activeTab === 'farm') loadFarmAll();
        }
      } catch (_) {}
    };
    state.ws.onclose = () => {
      clearTimeout(state.reconnectTimer);
      clearInterval(state.wsPingTimer);
      state.wsPingTimer = null;
      if (document.hidden) return;
      const delay = Math.min(25000, 1500 * Math.pow(2, state.wsReconnectAttempt));
      state.wsReconnectAttempt = Math.min(state.wsReconnectAttempt + 1, 5);
      state.reconnectTimer = setTimeout(connectWebSocket, delay);
    };
  }

  /* ================= Quick Intelligence & Chat Helpers ================= */
  async function showChatDossier(chatId) {
    if (!chatId || !state.userId) return toast('Укажите чат или ID цели', 'err');
    openDrawer('Досье собеседника', '<div class="skeleton"></div><div class="skeleton"></div>');
    try {
      const d = await api(`/api/chat/dossier/${state.userId}/${encodeURIComponent(chatId)}`);
      const flags = [
        d.is_premium ? '<span class="tag acc">PREMIUM</span>' : '',
        d.is_verified ? '<span class="tag ok">VERIFIED</span>' : '',
        d.is_bot ? '<span class="tag">BOT</span>' : '',
        d.is_scam ? '<span class="tag err">SCAM</span>' : '',
        d.is_fake ? '<span class="tag err">FAKE</span>' : ''
      ].filter(Boolean).join(' ');
      openDrawer(`Досье: ${d.title || chatId}`, `
        <div class="card card-flush">
          <div class="row"><span class="row-sub">ID</span><span class="tag">${esc(d.chat_id || chatId)}</span></div>
          <div class="row"><span class="row-sub">Username</span><span class="tag">${d.username ? '@' + esc(d.username) : '—'}</span></div>
          <div class="row"><span class="row-sub">Телефон</span><span class="tag">${esc(d.phone || 'Скрыт')}</span></div>
          <div class="row"><span class="row-sub">Дата-центр</span><span class="tag acc">${esc(d.dc_id || 'DC ?')}</span></div>
          <div class="row"><span class="row-sub">Регистрация</span><span class="tag">${esc(d.reg_year || '—')}</span></div>
          <div class="row"><span class="row-sub">Общих чатов</span><span class="tag ok">${esc(d.common_chats ?? 0)}</span></div>
        </div>
        ${flags ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">${flags}</div>` : ''}
      `);
    } catch (err) {
      openDrawer('Ошибка досье', `<div class="empty">${esc(err.message)}</div>`);
    }
  }

  async function shadowCopyMsg(chatId, msgId) {
    if (!chatId || !msgId) return;
    try {
      const r = await api('/api/tools/shadow_forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: state.userId, from_chat_id: chatId, msg_id: Number(msgId), to_chat_id: 'me' })
      });
      toast(r.message || 'Скопировано в Избранное', 'ok');
    } catch (err) { toast(err.message, 'err'); }
  }

  async function burnMessage(chatId, msgId, btnEl) {
    if (!chatId || !msgId) return;
    if (btnEl && !btnEl.dataset.armed) {
      btnEl.dataset.armed = '1';
      btnEl.textContent = 'Удалить у всех?';
      setTimeout(() => { if (btnEl) { delete btnEl.dataset.armed; btnEl.textContent = 'Удалить в Telegram'; } }, 2800);
      return;
    }
    try {
      const r = await api('/api/chat/burn_ttl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: Number(chatId), msg_id: Number(msgId) })
      });
      toast(r.message || 'Сообщение удалено у обоих участников', 'ok');
    } catch (err) { toast(err.message, 'err'); }
  }

  async function loadSnatcherChannels() {
    const box = $('snatcherChannelsList');
    if (!box || !state.userId) return;
    box.innerHTML = '<div class="skeleton skeleton-row"></div><div class="skeleton skeleton-row"></div>';
    try {
      const r = await api(`/api/snatcher/channels/${state.userId}`);
      const list = r.channels || [];
      if (!list.length) {
        box.innerHTML = '<div class="empty" style="padding:14px;">Нет доступных каналов</div>';
        return;
      }
      box.innerHTML = list.map(c => `<div class="row" data-pick-channel="${esc(c.id)}" style="cursor:pointer;padding:10px 12px;min-height:44px;">
        <div style="min-width:0;">
          <div class="row-title" style="font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c.title)}</div>
          <div class="row-sub" style="font-size:11.5px;">${c.username ? '@' + esc(c.username) : 'ID ' + esc(c.id)}</div>
        </div>
        ${c.noforwards ? '<span class="tag err">ЗАКРЫТ</span>' : '<span class="tag">ОТКРЫТ</span>'}
      </div>`).join('');
    } catch (err) {
      box.innerHTML = `<div class="empty" style="padding:14px;">${esc(err.message)}</div>`;
    }
  }

  async function loadReferrals() {
    if (!state.userId) return;
    try {
      const r = await api(`/api/referrals/${state.userId}`);
      state.referralLink = r.referral_link || '';
      const total = r.stats?.total_invited ?? 0;
      const days = r.stats?.days_earned ?? 0;
      if ($('refStatsText')) {
        $('refStatsText').textContent = days > 0
          ? `Приглашено: ${total} (бонус: +${days} дн.)`
          : `Приглашено друзей: ${total}`;
      }
    } catch (_) {}
  }

  /* ================= Synchronous UI Bindings ================= */
  function bindAllUI() {
    document.addEventListener('click', (event) => {
      const retry = event.target.closest('[data-retry]');
      if (retry) {
        const loaders = { farm: loadFarmAccounts, feed: loadFeed, vault: loadVaultOverview, settings:loadState };
        loaders[retry.dataset.retry]?.();
      }
      if (event.target.closest('[data-open-add]')) openModal('modalAddSession');
    });

    // Navigation
    $('navDock')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-item');
      if (!btn) return;
      haptic('light');
      if (btn.dataset.tab === 'feed' && state.eventChat) selectEventChat(null);
      switchTab(btn.dataset.tab);
    });

    // Modal close buttons & backdrop click
    document.addEventListener('click', (e) => {
      const closeTarget = e.target.closest('[data-close-modal]');
      if (closeTarget) {
        closeModal(closeTarget.dataset.closeModal);
        return;
      }
      if (e.target.classList.contains('modal')) {
        closeModal(e.target.id);
      }
      const lbUrl = e.target.closest('[data-lightbox]')?.dataset.lightbox;
      if (lbUrl) {
        state.galleryOrigin = e.target.getBoundingClientRect();
        const container = e.target.closest('#vaultMessagesStream, #feedList');
        state.gallery = [...(container || document).querySelectorAll('[data-lightbox]')].map(img => img.dataset.lightbox);
        state.galleryIndex = Math.max(0, state.gallery.indexOf(lbUrl));
        renderGallery();
        openModal('modalLightbox');
      }
    });

    // Command Palette
    const cmds = [
      { title: 'Главная и события', hint: 'Раздел', run: () => switchTab('feed') },
      { title: 'Сейф сообщений', hint: 'Раздел', run: () => switchTab('vault') },
      { title: 'Функции', hint: 'Раздел', run: () => switchTab('stealth') },
      { title: 'Аккаунты и соединение', hint: 'Раздел', run: () => switchTab('farm') },
      { title: 'Настройки и тариф', hint: 'Раздел', run: () => switchTab('system') },
      { title: 'Скачать медиа', hint: 'Вручную', run: () => openModal('modalSnatcher') },
      { title: 'Подключить аккаунт', hint: 'Аккаунты', run: () => openModal('modalAddSession') },
      { title: 'Восстановить подключения', hint: 'Соединение', run: () => $('btnFarmRecover')?.click() },
      { title: 'Очистить кэш (> 7 дн.)', hint: 'Настройки', run: () => $('btnClearCache')?.click() },
    ];
    function renderCmds(q = '') {
      const list = $('cmdList');
      if (!list) return;
      const ql = q.trim().toLowerCase();
      const filtered = cmds.filter(c => !ql || c.title.toLowerCase().includes(ql) || c.hint.toLowerCase().includes(ql));
      list.innerHTML = filtered.map((c, idx) =>
        `<button type="button" class="cmd-item" data-cmd-idx="${idx}"><span>${esc(c.title)}</span><span class="tag">${esc(c.hint)}</span></button>`
      ).join('') || '<div class="empty">Ничего не найдено</div>';
      list._filtered = filtered;
    }
    $('cmdList')?.addEventListener('click', (e) => {
      const b = e.target.closest('.cmd-item');
      if (!b) return;
      const item = $('cmdList')._filtered?.[Number(b.dataset.cmdIdx)];
      closeModal('modalCmd');
      if (item) item.run();
    });
    $('btnCmdOpen')?.addEventListener('click', () => {
      renderCmds('');
      openModal('modalCmd');
      setTimeout(() => $('cmdSearchInput')?.focus(), 50);
    });
    $('cmdSearchInput')?.addEventListener('input', (e) => renderCmds(e.target.value));
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        $('btnCmdOpen')?.click();
      } else if (e.key === 'Escape') {
        document.querySelectorAll('.modal.open').forEach(m => closeModal(m.id));
        document.body.classList.remove('modal-open');
      }
    });

    // Retry connection
    $('btnRetryConn')?.addEventListener('click', async () => {
      toast('Переподключение...');
      const ok = await resolveApiUrl();
      if (ok) {
        await Promise.allSettled([loadFeed(), loadState(), loadVaultOverview(), loadFarmAll()]);
        connectWebSocket();
        toast('Соединение восстановлено', 'ok');
      } else {
        toast('Сервер недоступен', 'err');
      }
    });

    $('accountScopeSelect')?.addEventListener('change', event => setAccountScope(event.target.value));

    // Feed controls
    $('btnFeedRefresh')?.addEventListener('click', () => { haptic('light'); loadFeed(); });
    $('btnOpenSnatcher')?.addEventListener('click', () => {
      openModal('modalSnatcher');
      loadSnatcherChannels();
    });
    $('snatcherChannelsList')?.addEventListener('click', (e) => {
      const row = e.target.closest('[data-pick-channel]');
      if (!row) return;
      if ($('snatcherInputLink')) $('snatcherInputLink').value = row.dataset.pickChannel;
      haptic('selection');
      toast('Канал выбран', 'ok');
    });
    for (const [buttonId, panelId] of [['btnInboxSearch','inboxSearchLine'], ['btnInboxFilters','inboxFilterPanel']]) {
      $(buttonId).addEventListener('click', () => {
        const panel = $(panelId);
        panel.hidden = !panel.hidden;
        $(buttonId).setAttribute('aria-expanded', String(!panel.hidden));
        if (buttonId === 'btnInboxSearch') {
          if (!panel.hidden) $('feedSearchInput').focus();
          else if ($('feedSearchInput').value) {
            $('feedSearchInput').value = '';
            $('feedSearchInput').dispatchEvent(new Event('input'));
          }
        }
      });
    }

    $('feedSearchInput')?.addEventListener('input', (e) => {
      state.searchQuery = e.target.value.trim().toLowerCase();
      renderFeed();
    });
    const setFeedFilter = (filter) => {
      state.activeFilter = filter || 'all';
      saveViewPreferences();
      document.querySelectorAll('#feedFilterChips .chip').forEach(x => {
        x.classList.toggle('active', x.dataset.filter === state.activeFilter);
        x.setAttribute('aria-pressed', String(x.dataset.filter === state.activeFilter));
      });
      document.querySelectorAll('#feedSummaryBar .sum-pill').forEach(p => {
        p.classList.toggle('active', p.dataset.filter === state.activeFilter);
        p.setAttribute('aria-pressed', String(p.dataset.filter === state.activeFilter));
      });
      renderFeed();
    };
    setFeedFilter(state.activeFilter);
    $('feedSummaryBar')?.addEventListener('click', (e) => {
      const pill = e.target.closest('.sum-pill[data-filter]');
      if (!pill) return;
      haptic('selection');
      const next = state.activeFilter === pill.dataset.filter ? 'all' : pill.dataset.filter;
      setFeedFilter(next);
    });
    $('feedFilterChips')?.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (!chip) return;
      haptic('selection');
      setFeedFilter(chip.dataset.filter);
    });
    $('btnEventInboxBack').addEventListener('click', () => selectEventChat(null));
    $('btnBackToChatEvents').addEventListener('click', () => {
      const previous = state.eventReturn;
      if (!previous) return;
      if (state.selectedSessionId !== previous.session) {
        setAccountScope(previous.session, false);
        state.feedEvents = previous.items;
        updateFeedCounters();
      }
      state.eventReturn = null;
      $('btnBackToChatEvents').hidden = true;
      state.eventChat = previous.chat;
      updateEventInboxHeading();
      renderFeed();
      switchTab('feed');
      requestAnimationFrame(() => $('heading-feed').focus({preventScroll: true}));
    });
    $('feedList')?.addEventListener('click', (e) => {
      const chat = e.target.closest('[data-event-chat]');
      if (chat) return selectEventChat({key: chat.dataset.eventChat, title: chat.dataset.eventTitle, session: chat.dataset.eventSession, id: chat.dataset.eventChatId});
      const copy = e.target.closest('[data-copy-event]');
      if (copy) return copyText(eventText(state.visibleEvents[Number(copy.dataset.copyEvent)] || {}));
      const info = e.target.closest('[data-event-info]');
      if (info) return showEventDetails(state.visibleEvents[Number(info.dataset.eventInfo)]);
      const openBtn = e.target.closest('[data-open-chat]');
      if (openBtn) {
        const previous = {chat: state.eventChat, session: state.selectedSessionId, items: state.feedEvents};
        if (openBtn.dataset.openSession && openBtn.dataset.openSession !== state.selectedSessionId) setAccountScope(openBtn.dataset.openSession, false);
        state.eventReturn = previous;
        $('btnBackToChatEvents').hidden = false;
        switchTab('vault');
        openVaultChat(openBtn.dataset.openChat, openBtn.dataset.chatTitle, openBtn.dataset.openMessage);
        return;
      }
      const shBtn = e.target.closest('[data-shadow-msg]');
      if (shBtn) return shadowCopyMsg(shBtn.dataset.shadowChat, shBtn.dataset.shadowMsg);
      const burnBtn = e.target.closest('[data-burn-msg]');
      if (burnBtn) return burnMessage(burnBtn.dataset.burnChat, burnBtn.dataset.burnMsg, burnBtn);
      const dosBtn = e.target.closest('[data-dossier-chat]');
      if (dosBtn) return showChatDossier(dosBtn.dataset.dossierChat);
    });

    // Vault controls
    $('vaultChatSearch')?.addEventListener('input', (e) => {
      state.vaultFilter = e.target.value.trim();
      renderVaultChats();
    });
    $('vaultChatsList')?.addEventListener('click', (e) => {
      const row = e.target.closest('[data-vault-chat]');
      if (!row) return;
      haptic('light');
      openVaultChat(row.dataset.vaultChat, row.dataset.vaultTitle);
    });
    $('btnBackToChats')?.addEventListener('click', () => {
      $('view-vault').classList.remove('vault-conversation-open');
      state.activeChatId = null;
      state.eventReturn = null;
      $('btnBackToChatEvents').hidden = true;
      if ($('vaultConvWrap')) $('vaultConvWrap').style.display = 'none';
      if ($('vaultChatsCard')) $('vaultChatsCard').style.display = 'block';
      syncTelegramBackButton();
    });
    $('btnSyncVaultForum')?.addEventListener('click', async () => {
      try {
        await api('/api/vault/create_forum', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: state.userId })
        });
        toast('Архив в Telegram создан', 'ok');
        loadState();
      } catch (err) { toast(err.message, 'err'); }
    });
    $('btnVaultDump')?.addEventListener('click', async () => {
      if (!state.activeChatId) return toast('Выберите диалог', 'err');
      try {
        const r = await api('/api/tools/dialog_dump', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: state.userId, chat_id: state.activeChatId, limit: 100 })
        });
        toast(`Выгружено: ${r.total || 0} сообщений`, 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });
    $('btnVaultShadow')?.addEventListener('click', () => {
      if (!state.activeChatId) return toast('Выберите диалог', 'err');
      openModal('modalShadowFwd');
    });
    $('btnChatDossier')?.addEventListener('click', () => {
      if (!state.activeChatId) return toast('Выберите диалог', 'err');
      showChatDossier(state.activeChatId);
    });
    $('selectActionFaker')?.addEventListener('change', async (e) => {
      const action = e.target.value;
      if (!action || !state.activeChatId) return;
      try {
        const r = await api('/api/chat/action_faker', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: Number(state.activeChatId), action })
        });
        toast(r.message || 'Статус применён', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });
    $('vaultMessagesStream')?.addEventListener('click', async (e) => {
      const copy = e.target.closest('[data-copy-text]');
      if (copy) return copyText(copy.dataset.copyText);
      const shBtn = e.target.closest('[data-shadow-msg]');
      if (shBtn) return shadowCopyMsg(shBtn.dataset.shadowChat, shBtn.dataset.shadowMsg);
      const burnBtn = e.target.closest('[data-burn-msg]');
      if (burnBtn) return burnMessage(burnBtn.dataset.burnChat, burnBtn.dataset.burnMsg, burnBtn);
    });
    $('btnShadowExecute')?.addEventListener('click', async () => {
      const msgId = Number($('shadowMsgId')?.value || 0);
      const toChat = ($('shadowToChat')?.value || 'me').trim();
      if (!msgId || !state.activeChatId) return toast('Укажите ID сообщения', 'err');
      try {
        const r = await api('/api/tools/shadow_forward', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: state.userId, from_chat_id: state.activeChatId, msg_id: msgId, to_chat_id: toChat })
        });
        closeModal('modalShadowFwd');
        toast(r.message || 'Скопировано', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    // Stealth Switches (delegated)
    document.addEventListener('change', async (e) => {
      const sw = e.target.closest('.trigger-sw');
      if (!sw) return;
      const name = sw.dataset.trigger;
      const val = sw.checked;
      const prevVal = !val;
      const wasMixed = sw.getAttribute('aria-checked') === 'mixed';
      const savingScope = state.selectedSessionId;
      const seq = (state.triggerSeq[name] || 0) + 1;
      state.triggerSeq[name] = seq;
      sw.dataset.saving = String(seq);
      const row = sw.closest('.row');
      let feedback = row.querySelector('.save-feedback');
      if (!feedback) { feedback = document.createElement('span'); feedback.className = 'save-feedback'; feedback.setAttribute('role', 'status'); row.querySelector('div').append(feedback); }

      // Optimistic UI: apply immediately without locking the switch
      state.triggers[name] = val;
      sw.indeterminate = false;
      sw.setAttribute('aria-checked', String(val));
      row.classList.toggle('is-enabled', val);
      feedback.textContent = val ? 'Включено' : 'Выключено';
      haptic('selection');

      try {
        await api('/api/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'toggle_trigger', trigger: name, value: val, user_id: state.userId, session_id: state.selectedSessionId })
        });
        if (state.triggerSeq[name] !== seq) return;
        if (savingScope !== state.selectedSessionId) { loadState(); return; }
        feedback.textContent = 'Сохранено';
        clearTimeout(feedback._t);
        feedback._t = setTimeout(() => { if (state.triggerSeq[name] === seq) feedback.textContent = ''; }, 1800);
      } catch (err) {
        if (state.triggerSeq[name] !== seq) return;
        if (savingScope !== state.selectedSessionId) { loadState(); return; }
        state.triggers[name] = wasMixed ? null : prevVal;
        sw.checked = prevVal;
        sw.indeterminate = wasMixed;
        sw.setAttribute('aria-checked', wasMixed ? 'mixed' : String(prevVal));
        row.classList.toggle('is-enabled', prevVal);
        feedback.textContent = 'Не сохранено';
        toast(err.message, 'err');
      } finally {
        if (state.triggerSeq[name] === seq) {
          delete sw.dataset.saving;
          sw.disabled = !state.settingsReady || !state.farmAccounts.length || (['auto_ttl', 'silent_ear', 'stealth_typing', 'voip_guard'].includes(name) && state.tierRank < 2);
        }
      }
    });

    $('view-stealth')?.addEventListener('click', (e) => {
      const lockedRow = e.target.closest('.row.is-locked');
      if (!lockedRow) return;
      e.preventDefault();
      openPaywallSheet(lockedRow.dataset.lockedFeature || 'premium');
    });

    // Online Tracker & Recon
    $('btnTrackerAdd')?.addEventListener('click', async () => {
      const target = ($('inputTrackerTarget')?.value || '').trim();
      if (!target) return;
      try {
        const r = await api('/api/automation/contacts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: state.selectedSessionId || (state.farmAccounts.length===1?state.farmAccounts[0].session_id:''), action: 'add', target_id: target })
        });
        $('inputTrackerTarget').value = '';
        toast(r.message || 'Добавлено', 'ok');
        loadOnlineTracker();
      } catch (err) { toast(err.message, 'err'); }
    });
    $('onlineTrackerList')?.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-tracker-del]');
      if (!b) return;
      await api('/api/automation/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: state.selectedSessionId || (state.farmAccounts.length===1?state.farmAccounts[0].session_id:''), action: 'remove', target_id: b.dataset.trackerDel })
      });
      loadOnlineTracker();
    });

    $('btnReconDossier')?.addEventListener('click', () => {
      const t = ($('inputReconTarget')?.value || '').trim();
      showChatDossier(t);
    });
    $('btnCopyRef')?.addEventListener('click', async () => {
      if (!state.referralLink) await loadReferrals();
      if (!state.referralLink) return toast('Ссылка недоступна', 'err');
      try {
        await navigator.clipboard.writeText(state.referralLink);
        toast('Реферальная ссылка скопирована', 'ok');
      } catch (_) {
        toast(state.referralLink, 'ok');
      }
    });

    $('btnReconShared')?.addEventListener('click', async () => {
      const t = ($('inputReconTarget')?.value || '').trim();
      if (!t) return toast('Укажите цель', 'err');
      openDrawer('Общие чаты', '<div class="skeleton"></div>');
      try {
        const r = await api(`/api/recon/shared_chats/${state.userId}?target_id=${encodeURIComponent(t)}`);
        const chats = r.chats || [];
        openDrawer(`Общие чаты (${chats.length})`, chats.map(c => `<div class="row"><span>${esc(c.title)}</span><span class="tag">${esc(c.username ? '@' + c.username : c.id)}</span></div>`).join('') || '<div class="empty">Пусто</div>');
      } catch (err) { openDrawer('Ошибка', `<div class="empty">${esc(err.message)}</div>`); }
    });
    $('btnReconStories')?.addEventListener('click', async () => {
      const t = ($('inputReconTarget')?.value || '').trim();
      if (!t) return toast('Укажите цель', 'err');
      openDrawer('Истории', '<div class="skeleton"></div>');
      try {
        const r = await api(`/api/recon/stories/${state.userId}?target_id=${encodeURIComponent(t)}`);
        const st = r.stories || [];
        openDrawer(`Истории (${st.length})`, st.map(s => `<div class="card"><div class="row-title">#${s.id} • ${esc(s.media_type || 'text')}</div><div class="row-sub">${esc(s.caption || '')}</div></div>`).join('') || '<div class="empty">Нет активных историй</div>');
      } catch (err) { openDrawer('Ошибка', `<div class="empty">${esc(err.message)}</div>`); }
    });
    $('btnReconMembers')?.addEventListener('click', async () => {
      const t = ($('inputReconTarget')?.value || '').trim();
      if (!t) return toast('Укажите канал или группу', 'err');
      openDrawer('Участники', '<div class="skeleton"></div>');
      try {
        const r = await api(`/api/recon/members/${state.userId}?channel_id=${encodeURIComponent(t)}&limit=100`);
        const m = r.members || [];
        openDrawer(`Участники (${m.length})`, m.map(u => `<div class="row"><span>${esc((u.first_name + ' ' + u.last_name).trim())} ${u.username ? '@' + esc(u.username) : ''}</span><span class="tag">${esc(u.role)}</span></div>`).join('') || '<div class="empty">Список скрыт или пуст</div>');
      } catch (err) { openDrawer('Ошибка', `<div class="empty">${esc(err.message)}</div>`); }
    });

    // Snatcher
    $('btnSnatchExecute')?.addEventListener('click', async () => {
      const link = ($('snatcherInputLink')?.value || '').trim();
      const count = Number($('snatcherCount')?.value || 10);
      if (!link) return toast('Вставьте ссылку', 'err');
      const btn = $('btnSnatchExecute');
      btn.disabled = true;
      if ($('snatcherStatusBox')) $('snatcherStatusBox').textContent = 'Загрузка...';
      try {
        const r = await api('/api/snatcher/download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: state.userId, link, count })
        });
        toast(r.message || `Выгружено постов: ${r.fetched ?? 0} (медиа: ${r.media_count ?? 0})`, 'ok');
        closeModal('modalSnatcher');
      } catch (err) {
        if ($('snatcherStatusBox')) $('snatcherStatusBox').textContent = err.message;
        toast(err.message, 'err');
      } finally { btn.disabled = false; }
    });

    // Farm controls (delegated)
    $('btnAddSessionOpen')?.addEventListener('click', () => openModal('modalAddSession'));
    $('btnSubmitAddSession')?.addEventListener('click', async () => {
      const str = ($('inputSessionString')?.value || '').trim();
      const phone = ($('inputSessionPhone')?.value || '').trim();
      if (!str) return toast('Введите StringSession', 'err');
      const btn = $('btnSubmitAddSession');
      btn.disabled = true;
      try {
        await api('/api/farm/add_session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_string: str, phone, user_id: state.userId })
        });
        $('inputSessionString').value = '';
        $('inputSessionPhone').value = '';
        closeModal('modalAddSession');
        toast('Аккаунт подключён', 'ok');
        loadFarmAll();
      } catch (err) { toast(err.message, 'err'); } finally { btn.disabled = false; }
    });

    $('farmAccountsList')?.addEventListener('click', async (e) => {
      const devBtn = e.target.closest('[data-farm-devices]');
      if (devBtn) {
        const sid = devBtn.dataset.farmDevices;
        openDrawer('Устройства сессии', '<div class="skeleton"></div>');
        try {
          const r = await api(`/api/farm/authorizations/${encodeURIComponent(sid)}`);
          const list = r.authorizations || [];
          openDrawer('Устройства сессии', list.map(a => `<div class="card">
            <div style="display:flex;justify-content:space-between;"><span class="row-title">${esc(a.device_model)}</span><span class="tag ${a.current ? 'ok' : ''}">${a.current ? 'Это устройство' : esc(a.country || '')}</span></div>
            <div class="row-sub">${esc(a.app_name)} ${esc(a.app_version)} • ${esc(a.ip)}</div>
          </div>`).join('') || '<div class="empty">Пусто</div>');
        } catch (err) { openDrawer('Ошибка', `<div class="empty">${esc(err.message)}</div>`); }
        return;
      }
      const ctrlBtn = e.target.closest('[data-farm-ctrl]');
      if (ctrlBtn) {
        const action = ctrlBtn.dataset.farmCtrl;
        const sid = ctrlBtn.dataset.sid;
        if (action === 'delete' && !ctrlBtn.dataset.armed) {
          ctrlBtn.dataset.armed = '1';
          ctrlBtn.textContent = 'Точно удалить?';
          setTimeout(() => { delete ctrlBtn.dataset.armed; ctrlBtn.textContent = 'Удалить'; }, 3000);
          return;
        }
        try {
          await api('/api/farm/control', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, session_id: sid, user_id: state.userId })
          });
          toast(`Выполнено: ${action}`, 'ok');
          loadFarmAll();
        } catch (err) { toast(err.message, 'err'); }
      }
    });

    $('btnFarmHealth')?.addEventListener('click', () => { loadFarmHealth(); toast('Пинг обновлён'); });
    $('btnFarmRecover')?.addEventListener('click', async () => {
      try {
        const r = await api('/api/health/recover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: state.userId })
        });
        toast(r.message || 'Подключения проверены', 'ok');
        loadFarmAll();
      } catch (err) { toast(err.message, 'err'); }
    });
    $('btnFarmChannels')?.addEventListener('click', async () => {
      openDrawer('Каналы где воркер админ', '<div class="skeleton"></div>');
      try {
        const r = await api(`/api/farm/admin_channels/${state.userId}`);
        const list = r.channels || [];
        openDrawer(`Каналы (${list.length})`, list.map(c => `<div class="row"><div><div class="row-title">${esc(c.title)}</div><div class="row-sub">${c.members} уч.</div></div>${c.invite_link ? `<a href="${esc(c.invite_link)}" target="_blank" class="btn btn-sm">Открыть</a>` : ''}</div>`).join('') || '<div class="empty">Пусто</div>');
      } catch (err) { openDrawer('Ошибка', `<div class="empty">${esc(err.message)}</div>`); }
    });
    $('btnFarmContacts')?.addEventListener('click', async () => {
      openDrawer('Контакты аккаунтов', '<div class="skeleton"></div>');
      try {
        const r = await api(`/api/farm/contacts/${state.userId}`);
        const list = r.contacts || [];
        openDrawer(`Контакты (${list.length})`, list.slice(0, 80).map(c => `<div class="row"><span>${esc((c.first_name + ' ' + c.last_name).trim())}</span><span class="tag">${esc(c.phone || c.id)}</span></div>`).join('') || '<div class="empty">Пусто</div>');
      } catch (err) { openDrawer('Ошибка', `<div class="empty">${esc(err.message)}</div>`); }
    });

    // Keyword Traps (автоматическая синхронизация с выбранным аккаунтом, ввод по Enter и списком через запятую)
    const addKeywordTraps = async () => {
      const sel = $('selectTrapSession');
      const sid = (sel?.value || state.selectedSessionId || '').trim();
      const raw = ($('inputTrapKeyword')?.value || '').trim();
      const words = raw.split(',').map(w => w.trim()).filter(Boolean);
      if (!sid || !words.length) return toast('Выберите аккаунт и введите слово', 'err');
      try {
        for (const kw of words) {
          await api('/api/farm/keyword_trap', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ session_id: sid, action: 'add', keyword: kw })
          });
        }
        $('inputTrapKeyword').value = '';
        toast(words.length > 1 ? `Добавлено триггеров: ${words.length}` : `Триггер «${words[0]}» добавлен`, 'ok');
        loadKeywordTraps(sid);
      } catch (err) { toast(err.message, 'err'); }
    };
    $('selectTrapSession')?.addEventListener('change', (e) => loadKeywordTraps(e.target.value));
    $('btnTrapAdd')?.addEventListener('click', addKeywordTraps);
    $('inputTrapKeyword')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addKeywordTraps(); }
    });
    document.addEventListener('ayulite:account', () => {
      const sel = $('selectTrapSession');
      if (sel && state.selectedSessionId && Array.from(sel.options).some(o => o.value === state.selectedSessionId)) {
        sel.value = state.selectedSessionId;
        loadKeywordTraps(sel.value);
      }
    });
    $('keywordTrapList')?.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-trap-del]');
      if (!b) return;
      const sid = $('selectTrapSession')?.value || state.selectedSessionId;
      if (!sid) return;
      try {
        await api('/api/farm/keyword_trap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ session_id: sid, action: 'remove', keyword: b.dataset.trapDel })
        });
        toast(`Триггер «${b.dataset.trapDel}» удалён`, 'ok');
        loadKeywordTraps(sid);
      } catch (err) { toast(err.message, 'err'); }
    });

    // Proxies
    $('btnProxyAdd')?.addEventListener('click', async () => {
      const proxy_type = $('selectProxyType')?.value || 'socks5';
      const addr = ($('inputProxyHost')?.value || '').trim();
      const port = Number($('inputProxyPort')?.value || 0);
      if (!addr || !port) return toast('Укажите host и port', 'err');
      try {
        const r = await api('/api/farm/proxies', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'add', proxy_type, addr, port })
        });
        $('inputProxyHost').value = '';
        $('inputProxyPort').value = '';
        toast(r.message || 'Прокси добавлен', 'ok');
        loadProxies();
      } catch (err) { toast(err.message, 'err'); }
    });
    $('proxyPoolList')?.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-proxy-del]');
      if (!b) return;
      await api('/api/farm/proxies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', id: b.dataset.proxyDel })
      });
      loadProxies();
    });

    // System, Billing, Promo, Fakeshot
    $('btnRedeemPromo')?.addEventListener('click', () => window.AyuForms.run($('btnRedeemPromo'), async () => {
      const code = ($('inputPromoCode')?.value || '').trim();
      if (!code) return toast('Введите промокод', 'err');
      try {
        const r = await api('/api/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'redeem_promo', code, user_id: state.userId })
        });
        if (r.status === 'error' || r.success === false || r.ok === false) {
          return toast(r.message || r.error || 'Промокод не принят', 'err');
        }
        if (($('inputPromoCode').value || '').trim() === code) {
          state.promoDraft?.applied();
          $('inputPromoCode').value = '';
        }
        toast(r.message || 'Активировано', 'ok');
        loadState();
      } catch (err) { toast(err.message, 'err'); }
    }));

    $('btnClaimTrial')?.addEventListener('click', async () => {
      try {
        const r = await api('/api/trial/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: state.userId })
        });
        const isErr = r.success === false || r.ok === false || r.status === 'error';
        toast(r.message || r.error || (isErr ? 'Триал недоступен' : 'Триал активирован'), isErr ? 'err' : 'ok');
        loadState();
      } catch (err) { toast(err.message, 'err'); }
    });

    const PAYWALL_COPY = {
      auto_ttl: { title: 'Сохранение одноразовых медиа', desc: 'Доступно на тарифе Premium вместе с расширенным архивом и снятием ограничений.' },
      silent_ear: { title: 'Расширенный аудио-модуль', desc: 'Доступно на тарифе Premium — включает расширенные функции для подключённых аккаунтов.' },
      stealth_typing: { title: 'Скрытый статус набора', desc: 'Доступно на тарифе Premium — скрывает индикатор «печатает…» и активности.' },
      voip_guard: { title: 'Расширенная защита звонков', desc: 'Доступно на тарифе Premium — дополнительные настройки приватности и вызовов.' },
      fakeshot: { title: 'Конструктор переписок', desc: 'Доступно на тарифе Premium — создание макетов переписок и экспорт изображений.' },
      premium: { title: 'Тариф Premium', desc: 'Откройте все функции, дополнительные аккаунты и расширенный лимит.' },
    };

    async function fetchBillingPlans() {
      if (state.plansCache) return state.plansCache;
      const r = await api('/api/billing/plans');
      state.plansCache = r.plans || [];
      return state.plansCache;
    }

    async function refreshAfterPayment(prevRank, prevTier) {
      const delays = [400, 1200, 2500, 4000];
      for (const waitMs of delays) {
        await new Promise(resolve => setTimeout(resolve, waitMs));
        await Promise.allSettled([loadState(), loadFarmAll()]);
        if (state.tierRank > prevRank || state.tier !== prevTier) {
          toast(`Тариф обновлён: ${state.tier}`, 'ok');
          return;
        }
      }
      toast('Статус тарифа обновлён', 'ok');
    }

    async function startStarsCheckout(tier, durationDays, triggerBtn) {
      if (triggerBtn) triggerBtn.disabled = true;
      const prevRank = state.tierRank || 0;
      const prevTier = state.tier;
      try {
        const r = await api('/api/billing/create_invoice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tier, plan: tier, duration_days: durationDays, user_id: state.userId })
        });
        if (!r.invoice_url) throw new Error('Не удалось создать счёт');
        if (tg?.openInvoice) {
          tg.openInvoice(r.invoice_url, (status) => {
            if (status === 'paid') {
              haptic('success');
              closeModal('modalPaywall', true);
              closeModal('modalStore', true);
              state.plansCache = null;
              toast('Оплата прошла — активируем тариф…', 'ok');
              refreshAfterPayment(prevRank, prevTier);
            } else if (status === 'failed') {
              toast('Оплата не прошла. Попробуйте снова', 'err');
            } else if (status === 'cancelled') {
              haptic('light');
            }
          });
        } else {
          window.open(r.invoice_url, '_blank');
        }
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        if (triggerBtn) triggerBtn.disabled = false;
      }
    }

    async function openPaywallSheet(featureKey = 'premium') {
      const copy = PAYWALL_COPY[featureKey] || PAYWALL_COPY.premium;
      if ($('paywallTitle')) $('paywallTitle').textContent = copy.title;
      if ($('paywallDesc')) $('paywallDesc').textContent = copy.desc;
      if ($('paywallBenefits')) $('paywallBenefits').innerHTML = '';
      if ($('paywallActions')) $('paywallActions').innerHTML = '<div class="skeleton skeleton-row"></div>';
      openModal('modalPaywall');
      try {
        const plans = await fetchBillingPlans();
        const target = plans.find(p => ['premium', 'ultimate'].includes(String(p.id || p.key || '').toLowerCase())) || plans[plans.length - 1];
        if (!target) {
          $('paywallActions').innerHTML = '<button type="button" class="btn btn-primary btn-block" id="btnPaywallFallbackStore">Открыть все тарифы</button>';
          return;
        }
        const tierId = target.id || target.key || 'premium';
        const features = (target.features || []).slice(0, 4);
        if ($('paywallBenefits')) {
          $('paywallBenefits').innerHTML = features.map(item => `<li>${esc(item)}</li>`).join('');
        }
        const prices = target.prices || { 30: target.stars_30 };
        const durations = [7, 15, 30].filter(days => Number(prices[days]) > 0);
        $('paywallActions').innerHTML = durations.map(days =>
          `<button type="button" class="btn ${days === 30 ? 'btn-primary' : ''}" data-buy-plan="${esc(tierId)}" data-buy-days="${days}">${esc(prices[days])} ⭐ · ${days} дн.</button>`
        ).join('');
      } catch (err) {
        $('paywallActions').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
      }
    }

    async function openStoreModal() {
      openModal('modalStore');
      try {
        const plans = await fetchBillingPlans();
        $('storePlansList').innerHTML = plans.map(p => {
          const tierId = p.id || p.key || 'pro';
          const prices = p.prices || {30: p.stars_30};
          const buttons = [7, 15, 30].filter(days => Number(prices[days]) > 0).map(days =>
            `<button type="button" class="btn store-buy-btn ${days === 30 ? 'btn-primary' : ''}" data-buy-plan="${esc(tierId)}" data-buy-days="${days}"><strong>${esc(prices[days])} ⭐</strong><span>${days} дн.</span></button>`
          ).join('');
          return `<div class="card store-plan-card">
            <div class="store-plan-head">
              <div class="row-title">${esc(p.name)} · ${p.workers || 1} акк.</div>
              <div class="row-sub">${esc((p.features || []).slice(0, 2).join(', '))}</div>
            </div>
            <div class="store-plan-grid">
              ${buttons}
            </div>
          </div>`;
        }).join('');
      } catch (err) {
        $('storePlansList').innerHTML = `<div class="empty">${esc(err.message)}</div>`;
      }
    }
    $('btnOpenStore')?.addEventListener('click', openStoreModal);
    $('userTierBadge')?.addEventListener('click', openStoreModal);
    $('storePlansList')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-buy-plan]');
      if (!b) return;
      startStarsCheckout(b.dataset.buyPlan, Number(b.dataset.buyDays || 30), b);
    });
    $('paywallActions')?.addEventListener('click', (e) => {
      if (e.target.closest('#btnPaywallFallbackStore')) {
        closeModal('modalPaywall', true);
        openStoreModal();
        return;
      }
      const b = e.target.closest('[data-buy-plan]');
      if (!b) return;
      startStarsCheckout(b.dataset.buyPlan, Number(b.dataset.buyDays || 30), b);
    });

    $('btnClearCache')?.addEventListener('click', async () => {
      try {
        const r = await api('/api/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'clean_cache', max_days: 7, user_id: state.userId })
        });
        toast(r.message || 'Кэш очищен', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnPanicFreeze')?.addEventListener('click', async () => {
      const btn = $('btnPanicFreeze');
      if (!btn.dataset.armed) {
        btn.dataset.origText = btn.textContent;
        btn.dataset.armed = '1';
        btn.textContent = 'Нажмите ещё раз для подтверждения';
        setTimeout(() => {
          delete btn.dataset.armed;
          btn.textContent = btn.dataset.origText || 'Экстренно остановить все сессии';
        }, 3500);
        return;
      }
      delete btn.dataset.armed;
      btn.textContent = btn.dataset.origText || 'Экстренно остановить все сессии';
      try {
        const r = await api('/api/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'panic_freeze', user_id: state.userId })
        });
        toast(r.message || 'Воркеры остановлены', 'ok');
        loadState();
      } catch (err) { toast(err.message, 'err'); }
    });

    // Fakeshot Studio
    let previewTimer, previewSequence=0, scenePhoto="";
    function scenePayload(preview=false) {
      return {preview,avatar_base64:($('fakeResolvedAv')?.src||'').startsWith('data:image')?$('fakeResolvedAv').src:'',title:($('fakeTitle')?.value||'Собеседник').trim(),
        subtitle:($('fakeSubtitle')?.value||'').trim(),time_header:$('fakeTime').value||'9:41',
        battery_pct:Number($('fakeBattery').value||86),platform:$('fakePlatform').value,
        theme:$('fakeTheme').value,is_verified:$('fakeVerified').checked,
        dynamic_island:false,text_size:Number($('fakeTextSize').value),show_jump:$('fakeJump').checked,input_mode:$('fakeInputMode').value,messages:state.fakeMessages};
    }
    function scheduleScenePreview() {
      clearTimeout(previewTimer);
      const sequence=++previewSequence;
      $('fakePreviewWrap').style.display='none';
      $('fakePreviewImg').removeAttribute('src');
      $('fakeDownloadLink').removeAttribute('href');
      $('fakePreviewStatus').textContent='Обновление…';
      previewTimer=setTimeout(async()=>{
        if (!state.fakeMessages.length) {
          $('fakeLivePreview').srcdoc='';$('fakePreviewStatus').textContent='Добавьте сообщение';return;
        }
        try {
          const result=await api('/api/chat/fakeshot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(scenePayload(true))});
          if(sequence!==previewSequence)return;
          $('fakeLivePreview').srcdoc=result.html;
          $('fakeLivePreview').style.width=result.width+'px';
          const frame = $('fakeLivePreview').parentElement;
          frame.style.setProperty('--studio-width', result.width + 'px');
          frame.style.setProperty('--studio-height', result.height + 'px');
          $('fakeLivePreview').style.height=result.height+'px';
          $('fakePreviewStatus').textContent='Готово';
        } catch(error) { if(sequence===previewSequence)$('fakePreviewStatus').textContent=error.message; }
      },500);
    }
    function renderFakeMsgs() {
      const list=$('fakeMsgList');if(!list)return;
      list.innerHTML=state.fakeMessages.map((m,idx)=>`<div class="studio-message">
        <div class="studio-message-head"><strong>${m.is_out?'Я':'Собеседник'}</strong><span>${esc(m.time)}</span><div>
        <button type="button" class="btn btn-sm" data-fake-move="${idx}" data-direction="-1" aria-label="Поднять сообщение" ${idx===0?'disabled':''}>↑</button>
        <button type="button" class="btn btn-sm" data-fake-move="${idx}" data-direction="1" aria-label="Опустить сообщение" ${idx===state.fakeMessages.length-1?'disabled':''}>↓</button>
        <button type="button" class="btn btn-sm" data-fake-del="${idx}">Удалить</button></div></div>
        <textarea class="input" data-fake-edit="${idx}" aria-label="Текст сообщения ${idx+1}" rows="2">${esc(m.text)}</textarea>
        ${m.reply_text?`<div class="form-note">Ответ: ${esc(m.reply_text)}</div>`:''}</div>`).join('');
      scheduleScenePreview();
    }
    $('btnOpenFakeshot')?.addEventListener('click',()=>{if(state.tierRank<2){openPaywallSheet('fakeshot');return;}renderFakeMsgs();openModal('modalFakeshot');});
    for(const id of ['fakeTitle','fakeSubtitle','fakeTime','fakeBattery','fakePlatform','fakeTheme','fakeVerified','fakeIsland','fakeTextSize','fakeJump','fakeInputMode']) {
      $(id)?.addEventListener('input',scheduleScenePreview);
    }
    $('fakePlatform')?.addEventListener('change',()=>{
      $('fakeJump').checked=$('fakePlatform').value==='ios';
      scheduleScenePreview();
    });
    $('fakeMsgList')?.addEventListener('input',event=>{
      const input=event.target.closest('[data-fake-edit]');if(!input)return;
      state.fakeMessages[Number(input.dataset.fakeEdit)].text=input.value;scheduleScenePreview();
    });
    $('fakeMsgList')?.addEventListener('click',event=>{
      const button=event.target.closest('[data-fake-move]');if(!button)return;
      const from=Number(button.dataset.fakeMove),to=from+Number(button.dataset.direction);
      if(to<0||to>=state.fakeMessages.length)return;
      [state.fakeMessages[from],state.fakeMessages[to]]=[state.fakeMessages[to],state.fakeMessages[from]];renderFakeMsgs();
    });
    let autoProfileFields={};
    const profileLookup=window.AyuProfileLookup.create({
      resolve:(target,session,signal)=>api(`/api/chat/resolve_user/${state.userId}/${encodeURIComponent(target)}${session?'?session_id='+encodeURIComponent(session):''}`,{signal}),
      clear:()=>{
        for(const [id,value] of Object.entries(autoProfileFields)) {
          const field=$(id);if(!field)continue;
          if(id==='fakeVerified'){if(field.checked===value)field.checked=false;}
          else if(field.value===value)field.value='';
        }
        autoProfileFields={};
        $('fakeResolvedAv').removeAttribute('src');
        $('fakeResolvedAv').style.display='none';
        $('fakeResolvedProfile').classList.add('hidden');
        scheduleScenePreview();
      },
      apply:res=>{
        let subtitle=res.subtitle||'';
        if(res.status_kind==='offline'&&res.last_seen) {
          const stamp=new Date(res.last_seen);
          if(!Number.isNaN(stamp.getTime()))subtitle='был(а) '+stamp.toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
        }
        $('fakeTitle').value=res.title||'';
        $('fakeSubtitle').value=subtitle;
        $('fakeVerified').checked=Boolean(res.verified);
        autoProfileFields={fakeTitle:$('fakeTitle').value,fakeSubtitle:subtitle,fakeVerified:$('fakeVerified').checked};
        $('fakeResolvedProfile').classList.remove('hidden');
        $('fakeResolvedName').textContent=res.title||'Пользователь';
        $('fakeResolvedSub').textContent=[res.username?'@'+res.username:'ID '+res.id,subtitle||'Статус недоступен',res.premium?'Premium':''].filter(Boolean).join(' · ');
        if(res.avatar_data)$('fakeResolvedAv').src=res.avatar_data;
        else $('fakeResolvedAv').removeAttribute('src');
        $('fakeResolvedAv').style.display=res.avatar_data?'block':'none';
        scheduleScenePreview();
      },
      status:(kind,message)=>{
        $('fakeLookupStatus').textContent=message;
        $('fakeLookupStatus').dataset.state=kind;
        $('fakeResolvedProfile').setAttribute('aria-busy',String(kind==='loading'));
      }
    });
    const profileInput=()=>profileLookup.input($('fakeTargetUser').value,state.selectedSessionId);
    $('fakeTargetUser')?.addEventListener('input',profileInput);
    $('fakeTargetUser')?.addEventListener('keydown',event=>{
      if(event.key==='Enter'){event.preventDefault();profileLookup.refresh($('fakeTargetUser').value,state.selectedSessionId).catch(()=>{});}
    });
    $('btnFakeLookup')?.addEventListener('click',()=>profileLookup.refresh($('fakeTargetUser').value,state.selectedSessionId).catch(()=>{}));
    document.addEventListener('ayulite:account',profileInput);
    $('fakePhoto')?.addEventListener('change',async event=>{
      scenePhoto='';const file=event.target.files?.[0];if(!file)return;
      if(file.size>512*1024||!['image/png','image/jpeg','image/webp'].includes(file.type)) {
        event.target.value='';toast('Выберите PNG, JPEG или WebP размером до 512 КБ.','err');return;
      }
      scenePhoto=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('Не удалось открыть фото'));reader.readAsDataURL(file);}).catch(error=>{toast(error.message,'err');return '';});
    });
    $('btnFakeAddMsg')?.addEventListener('click', () => {
      const txt = ($('fakeMsgText')?.value || '').trim();
      if (!txt && !scenePhoto && !['voice','file'].includes($('fakeKind').value)) return;
      if(state.fakeMessages.length>=80)return toast('В одном макете может быть до 80 сообщений.','err');
      const isOut = ($('fakeMsgSide')?.value || 'in') === 'out';
        state.fakeMessages.push({
          sender: isOut ? 'me' : ($('fakeTitle')?.value || 'Собеседник'),
          text: txt,
          is_out: isOut,
          image_data:scenePhoto,kind:$('fakeKind').value,file_name:$('fakeFileName').value,file_size:$('fakeFileSize').value,duration:$('fakeDuration').value.trim(),
          reply_text:$('fakeReplyText').value.trim(),reply_name:$('fakeReplyName').value.trim(),
          reactions:$('fakeReactions').value.trim().split(/\s+/).filter(Boolean),
          edited:$('fakeEdited').checked,delivery:$('fakeDelivery').value,
          time: ($('fakeMsgTime')?.value || $('fakeTime')?.value || '13:22').trim()
        });
      $('fakeMsgText').value = '';
      scenePhoto='';$('fakePhoto').value='';
      renderFakeMsgs();
    });
    $('fakeMsgList')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-fake-del]');
      if (!b) return;
      state.fakeMessages.splice(Number(b.dataset.fakeDel), 1);
      renderFakeMsgs();
    });
    $('btnFakeRender')?.addEventListener('click', async () => {
      const btn = $('btnFakeRender');
      btn.disabled = true;
      btn.textContent = 'Рендер...';
      try {
        await profileLookup.ensure($('fakeTargetUser').value,state.selectedSessionId);
        const renderedSequence=previewSequence;
        const r = await api('/api/chat/fakeshot', {
          method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...scenePayload(false),user_id:state.userId,
            send_to_saved:Boolean($('fakeSendToSaved')?.checked),auto_height:Boolean($('fakeLong').checked)})
        });
        if(renderedSequence!==previewSequence)throw new Error('Макет изменился во время создания. Нажмите «Создать изображение» ещё раз');
        if (r.image_data) {
          $('fakePreviewImg').src = r.image_data;
          $('fakeDownloadLink').href = r.image_data;
          $('fakePreviewWrap').style.display = 'block';
          toast('Скриншот готов', 'ok');
        }
      } catch (err) { toast(err.message, 'err'); } finally {
        btn.disabled = false;
        btn.textContent = 'Создать изображение';
      }
    });
  }

  function renderArchiveHealth() {
    const box=$('archiveHealth');if(!box)return;
    const time=value=>value?.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}) || '—';
    box.innerHTML=`<span class="tag ${state.online?'ok':'warn'}">Сервер: ${state.online?'доступен':'нет связи'}</span><span class="tag">Аккаунты: ${state.farmAccounts.filter(a=>a.is_running).length} / ${state.farmAccounts.length}</span><span class="tag">Лента: ${time(state.lastFeedRead)}</span><span class="tag">Архив: ${time(state.lastArchiveRead)}</span>${state.connectionGap?`<span class="tag warn">Не было связи ${time(state.connectionGap.from)}–${time(state.connectionGap.to)}. Полнота событий не подтверждена.</span>`:''}`;
  }

  async function archiveTool(operation, data = null, query = '') {
    return api('/api/archive-tools/' + operation + query, data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {});
  }
  function resetVaultSearch(clearFields = false) {
    state.archiveSearchRequest++;
    state.globalResults = [];
    state.globalOffset = 0;
    $('view-vault').classList.remove('vault-search-active');
    $('globalArchiveResults').replaceChildren();
    $('btnVaultClearSearch').hidden = true;
    if (!clearFields) return;
    for (const id of ['globalArchiveQuery', 'globalArchiveSender', 'globalArchiveFrom', 'globalArchiveTo', 'vaultChatSearch']) {
      const field = $(id);
      if (!field.value) continue;
      field.value = '';
      field.dispatchEvent(new Event(field.type === 'date' ? 'change' : 'input'));
    }
  }

  async function globalSearch(mode = 'search', more = false) {
    if (!more && mode === 'search' &&
        !['globalArchiveQuery','globalArchiveSender','globalArchiveFrom','globalArchiveTo'].some(id => $(id).value.trim())) {
      resetVaultSearch();
      return;
    }
    const box = $('globalArchiveResults');
    $('view-vault').classList.add('vault-search-active');
    $('btnVaultClearSearch').hidden = false;
    if (!more) box.textContent = 'Загрузка…';
    const requestId = ++state.archiveSearchRequest;
    const button = more ? $('btnArchiveMore') : mode === 'marks' ? $('btnArchiveMarks') : $('btnGlobalArchive');
    if (button) button.disabled = true;
    if (!more) {state.globalOffset=0;state.globalResults=[];}
    state.globalMode=mode;
    const query = new URLSearchParams({q:mode==='marks'?'':$('globalArchiveQuery').value,sender:mode==='marks'?'':$('globalArchiveSender').value,session_id:state.selectedSessionId,offset:String(state.globalOffset)});
    if(mode==='search') {if($('globalArchiveFrom').value) query.set('from',$('globalArchiveFrom').value);if($('globalArchiveTo').value) query.set('to',$('globalArchiveTo').value);}
    try {
      const result=await archiveTool(mode,null,'?'+query);
      if(requestId !== state.archiveSearchRequest)return;
      state.globalResults.push(...(result.items||[]));state.globalOffset+=50;
      box.innerHTML=state.globalResults.map((m,i)=>`<article class="archive-hit"><div class="row-title">${esc(m.chat_title || 'Диалог')} · ${esc(m.sender_name)}</div><span class="row-sub">${esc(m.date)}</span><p>${esc(m.text || '['+(m.media_type||'Вложение')+']')}</p>${m.folder?`<span class="tag">${esc(m.folder)}</span>`:''}${m.note?`<p class="row-sub">${esc(m.note)}</p>`:''}<button class="btn btn-sm" data-global-open="${i}">К сообщению</button>${mode==='marks'?`<button class="btn btn-sm" data-global-remove="${i}">Убрать из избранного</button>`:''}</article>`).join('') || emptyState('Ничего не найдено','Измените запрос или сохраните сообщения в избранное.');
      if(result.has_more) box.insertAdjacentHTML('beforeend','<button type="button" class="btn" id="btnArchiveMore">Показать ещё</button>');
    } catch(err) {if(requestId===state.archiveSearchRequest)box.textContent=err.message;} finally {if(button)button.disabled=false;}
  }
  function bindArchiveTools() {
    $('btnVaultClearSearch').addEventListener('click', () => {
      resetVaultSearch(true);
      $('globalArchiveQuery').focus();
    });
    $('btnGlobalArchive')?.addEventListener('click',()=>globalSearch());
    $('btnArchiveMarks')?.addEventListener('click',()=>globalSearch('marks'));
    $('globalArchiveResults')?.addEventListener('click',async event=>{
      if(event.target.closest('#btnArchiveMore'))return globalSearch(state.globalMode,true);
      const open=event.target.closest('[data-global-open]'),remove=event.target.closest('[data-global-remove]');
      if(open){const m=state.globalResults[Number(open.dataset.globalOpen)];if (m.session_id !== state.selectedSessionId) setAccountScope(m.session_id, false);openVaultChat(m.chat_id,m.chat_title,m.msg_id);}
      if(remove){const m=state.globalResults[Number(remove.dataset.globalRemove)];try{await archiveTool('marks',{...m,remove:true});globalSearch('marks');window.AyuUX?.undo(async()=>{await archiveTool('marks',m);await globalSearch('marks');});}catch(err){toast(err.message,'err');}}
    });
    $('vaultMessagesStream')?.addEventListener('click',async event=>{
      const button=event.target.closest('[data-message-history],[data-bookmark]');if(!button)return;
      const data={session_id:button.dataset.messageSession,chat_id:state.activeChatId,msg_id:Number(button.dataset.messageHistory||button.dataset.bookmark)};
      try {
        if(button.dataset.messageHistory){const result=await archiveTool('versions',null,'?'+new URLSearchParams(data));openDrawer('История сообщения',(result.items||[]).map(v=>`<article class="archive-hit"><span class="tag">${esc(({original:'Исходное',edited:'Изменено',deleted:'Удалено'})[v.kind]||v.kind)}</span> <span class="row-sub">${esc(v.stamp)}</span><p>${esc(v.text)}</p></article>`).join('')||emptyState('История пока пуста','Полная история собирается после обновления приложения.'));}
        else {openDrawer('Сохранить сообщение',`<div class="field"><label for="bookmarkFolder">Папка</label><input class="input" id="bookmarkFolder" maxlength="64" placeholder="Например, Работа"></div><div class="field"><label for="bookmarkNote">Заметка</label><textarea class="input" id="bookmarkNote" maxlength="1000"></textarea></div><button class="btn btn-primary" id="btnSaveBookmark">Сохранить</button>`);$('btnSaveBookmark').onclick=async()=>{const savingButton=$('btnSaveBookmark');if(savingButton.disabled)return;savingButton.disabled=true;savingButton.setAttribute('aria-busy','true');try{await archiveTool('marks',{...data,folder:$('bookmarkFolder').value,note:$('bookmarkNote').value});delete $('modalDrawer').dataset.unsaved;closeModal('modalDrawer');toast('Сохранено в избранное','ok');}catch(err){let feedback=savingButton.parentElement.querySelector('.action-feedback');if(!feedback){feedback=document.createElement('p');feedback.className='action-feedback form-note';feedback.setAttribute('role','status');savingButton.before(feedback);}feedback.textContent=err.message;}finally{savingButton.disabled=false;savingButton.removeAttribute('aria-busy');}};}
      } catch(err){toast(err.message,'err');}
    });
    $('btnChatRules')?.addEventListener('click',async()=>{
      if(!state.selectedSessionId)return toast('Выберите конкретный аккаунт вверху','err');
      const data={session_id:state.selectedSessionId,chat_id:state.activeChatId};
      try {const settings=await archiveTool('rules',null,'?'+new URLSearchParams(data));openDrawer('Настройки чата',`<p class="form-note">${esc(state.activeChatTitle)}. Эти настройки действуют только в выбранном аккаунте.</p><label class="row"><span>Сохранять новые сообщения</span><input type="checkbox" id="chatArchiveEnabled" ${settings.enabled?'checked':''}></label><div class="field"><label for="chatDelivery">Доставка событий в Telegram</label><select class="input" id="chatDelivery"><option value="instant">Сразу, с вложениями</option><option value="digest">Сводкой раз в минуту</option><option value="off">Только архив WebApp</option></select><p class="form-note">Сводка с количеством событий приходит в тему этого чата. Текст и файлы остаются в сейфе вебапа.</p></div><button class="btn btn-primary" id="btnSaveChatRules">Сохранить</button>`);$('chatDelivery').value=settings.notifications;$('btnSaveChatRules').onclick=async()=>{const savingButton=$('btnSaveChatRules');if(savingButton.disabled)return;savingButton.disabled=true;savingButton.setAttribute('aria-busy','true');try{await archiveTool('rules',{...data,enabled:$('chatArchiveEnabled').checked,notifications:$('chatDelivery').value});delete $('modalDrawer').dataset.unsaved;closeModal('modalDrawer');toast('Настройки чата сохранены','ok');}catch(err){let feedback=savingButton.parentElement.querySelector('.action-feedback');if(!feedback){feedback=document.createElement('p');feedback.className='action-feedback form-note';feedback.setAttribute('role','status');savingButton.before(feedback);}feedback.textContent=err.message;}finally{savingButton.disabled=false;savingButton.removeAttribute('aria-busy');}};}catch(err){toast(err.message,'err');}
    });
  }

  let loginStep = 'phone', loginRevision = 0, loginActive = false, loginPhone = '', loginAccountName = '', loginResendTimer = null, loginResendLeft = 0;

  function stopLoginResendTimer() {
    clearInterval(loginResendTimer);
    loginResendTimer = null;
    loginResendLeft = 0;
  }

  function startLoginResendTimer(seconds = 45) {
    stopLoginResendTimer();
    loginResendLeft = seconds;
    const renderBtn = () => {
      const btn = $('btnLoginResend');
      if (!btn) { stopLoginResendTimer(); return; }
      if (loginResendLeft > 0) {
        btn.disabled = true;
        btn.textContent = `Повторно через ${loginResendLeft} с`;
      } else {
        btn.disabled = false;
        btn.textContent = 'Отправить код повторно';
        stopLoginResendTimer();
      }
    };
    renderBtn();
    loginResendTimer = setInterval(() => {
      loginResendLeft = Math.max(0, loginResendLeft - 1);
      renderBtn();
    }, 1000);
  }

  function triggerLoginShake(target) {
    if (!target) return;
    target.classList.remove('auth-shake');
    void target.offsetWidth;
    target.classList.add('auth-shake');
    haptic('error');
  }

  function resetLogin() {
    loginRevision++;
    stopLoginResendTimer();
    if (loginActive) api('/api/auth/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: state.userId }) }).catch(() => {});
    loginActive = false;
    loginPhone = '';
    loginAccountName = '';
    $('loginFlow')?.replaceChildren();
    if ($('inputSessionString')) $('inputSessionString').value = '';
    if ($('inputSessionPhone')) $('inputSessionPhone').value = '';
  }

  function showLoginStep(step) {
    loginStep = step;
    stopLoginResendTimer();
    const index = { phone: 0, code: 1, password: 2, done: 3 }[step];
    const progressPct = { phone: 33, code: 66, password: 90, done: 100 }[step];
    const stepLabels = ['Номер', 'Код', step === 'password' ? '2FA' : 'Готово'];
    const progressHtml = `
      <div class="login-progress-wrap">
        <div class="login-progress-track"><span class="login-progress-fill" style="width:${progressPct}%"></span></div>
        <div class="login-progress" aria-label="Шаг ${Math.min(index + 1, 3)} из 3">${stepLabels.map((label, i) => `<span class="${i <= Math.min(index, 2) ? 'complete' : ''}">${label}</span>`).join('')}</div>
      </div>`;

    let bodyHtml = '';
    if (step === 'done') {
      bodyHtml = `
        <div class="login-done-box">
          <div class="login-success-anim" aria-hidden="true">
            <svg viewBox="0 0 52 52"><circle class="check-circle" cx="26" cy="26" r="24" fill="none"/><path class="check-mark" fill="none" d="M15 27l7 7 15-15"/></svg>
          </div>
          <h2>Аккаунт подключён</h2>
          <p class="form-note">${esc(loginAccountName || loginPhone || 'Подключение появилось в списке аккаунтов.')}</p>
          <button class="btn btn-primary btn-block" type="button" id="btnLoginDone">Продолжить</button>
        </div>`;
    } else if (step === 'code') {
      const boxes = [0, 1, 2, 3, 4].map(i => `<input class="otp-box" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="${i === 0 ? 'one-time-code' : 'off'}" data-otp-idx="${i}" aria-label="Цифра ${i + 1}">`).join('');
      bodyHtml = `
        <form id="accountLoginForm" autocomplete="off">
          <h2>Код из Telegram</h2>
          <p class="form-note">Отправлен на <strong>${esc(loginPhone)}</strong>. Введите 5 цифр — вход произойдёт автоматически.</p>
          <input type="hidden" id="accountLoginInput" value="">
          <div class="otp-grid" id="otpGrid">${boxes}</div>
          <p id="loginFeedback" class="inline-feedback" role="status" aria-live="polite"></p>
          <button class="btn btn-primary btn-block" id="btnLoginContinue" type="submit" disabled>Подтвердить код</button>
          <div class="login-secondary-actions">
            <button class="btn btn-sm" id="btnLoginResend" type="button" disabled>Повторно через 45 с</button>
            <button class="btn btn-sm" id="btnLoginRestart" type="button">Изменить номер</button>
          </div>
        </form>`;
    } else if (step === 'password') {
      bodyHtml = `
        <form id="accountLoginForm" autocomplete="off">
          <h2>Облачный пароль 2FA</h2>
          <p class="form-note">Введите пароль двухэтапной проверки для <strong>${esc(loginPhone)}</strong>.</p>
          <div class="login-input-wrap login-pwd-wrap">
            <label class="sr-only" for="accountLoginInput">Облачный пароль</label>
            <input class="input login-input" id="accountLoginInput" type="password" autocomplete="current-password" maxlength="256" placeholder="Ваш облачный пароль" required aria-describedby="loginFeedback">
            <button type="button" class="icon-btn pwd-eye-btn" id="btnToggleLoginPwd" aria-label="Показать пароль">Показать</button>
          </div>
          <p id="loginFeedback" class="inline-feedback" role="status" aria-live="polite"></p>
          <button class="btn btn-primary btn-block" id="btnLoginContinue" type="submit" disabled>Подключить аккаунт</button>
          <button class="btn btn-block" id="btnLoginRestart" type="button">Изменить номер</button>
        </form>`;
    } else {
      bodyHtml = `
        <form id="accountLoginForm" autocomplete="off">
          <h2>Вход по номеру</h2>
          <p class="form-note">Международный формат, например +7 999 123-45-67. Код придёт прямо в Telegram.</p>
          <div class="login-input-wrap">
            <label class="sr-only" for="accountLoginInput">Номер телефона</label>
            <input class="input login-input" id="accountLoginInput" type="tel" inputmode="tel" autocomplete="tel" placeholder="+7 999 123-45-67" maxlength="24" required aria-describedby="loginFeedback">
          </div>
          <p id="loginFeedback" class="inline-feedback" role="status" aria-live="polite"></p>
          <button class="btn btn-primary btn-block" id="btnLoginContinue" type="submit" disabled>Получить код</button>
        </form>`;
    }

    $('loginFlow').innerHTML = `${progressHtml}<div class="login-step auth-step-enter" data-step="${step}">${bodyHtml}</div>`;
    if (step === 'code') {
      startLoginResendTimer(45);
      requestAnimationFrame(() => $('otpGrid')?.querySelector('.otp-box')?.focus());
    } else if (step !== 'done') {
      requestAnimationFrame(() => $('accountLoginInput')?.focus());
    } else {
      haptic('success');
    }
  }

  function syncOtpValue(autoSubmit = false) {
    const grid = $('otpGrid');
    const hidden = $('accountLoginInput');
    if (!grid || !hidden) return;
    const digits = [...grid.querySelectorAll('.otp-box')].map(b => b.value.replace(/\D/g, '').slice(0, 1)).join('');
    hidden.value = digits;
    if ($('btnLoginContinue')) $('btnLoginContinue').disabled = digits.length < 5;
    if (autoSubmit && digits.length === 5) {
      $('accountLoginForm')?.requestSubmit();
    }
  }

  function bindLoginFlow() {
    const flow = $('loginFlow');
    if (!flow) return;

    flow.addEventListener('click', async event => {
      if (event.target.closest('#btnLoginRestart')) {
        haptic('light');
        resetLogin();
        showLoginStep('phone');
        return;
      }
      if (event.target.closest('#btnLoginDone')) {
        closeModal('modalAddSession', true);
        if ($('connectionSetupOverlay')) {
          try {
            const res = await api('/api/connections');
            if (res.connections?.ready) window.location.reload();
            else showConnectionSetup(res);
          } catch (_) {}
        }
        return;
      }
      if (event.target.closest('#btnToggleLoginPwd')) {
        const input = $('accountLoginInput');
        const btn = $('btnToggleLoginPwd');
        if (!input || !btn) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Скрыть' : 'Показать';
        return;
      }
      if (event.target.closest('#btnLoginResend')) {
        const btn = $('btnLoginResend');
        if (!btn || btn.disabled) return;
        btn.disabled = true;
        btn.textContent = 'Отправка…';
        try {
          const r = await api('/api/auth/resend_code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: state.userId }) });
          if (!r.ok) throw Error(r.error || 'Не удалось отправить повторно');
          toast('Новый код отправлен в Telegram', 'ok');
          startLoginResendTimer(45);
        } catch (err) {
          toast(err.message, 'err');
          btn.disabled = false;
          btn.textContent = 'Отправить код повторно';
        }
      }
    });

    flow.addEventListener('keydown', event => {
      const box = event.target.closest('.otp-box');
      if (!box) return;
      const idx = Number(box.dataset.otpIdx);
      const boxes = [...$('otpGrid').querySelectorAll('.otp-box')];
      if (event.key === 'Backspace' && !box.value && idx > 0) {
        boxes[idx - 1].focus();
        boxes[idx - 1].value = '';
        syncOtpValue(false);
      } else if (event.key === 'ArrowLeft' && idx > 0) {
        boxes[idx - 1].focus();
      } else if (event.key === 'ArrowRight' && idx < boxes.length - 1) {
        boxes[idx + 1].focus();
      }
    });

    flow.addEventListener('paste', event => {
      if (loginStep !== 'code') return;
      const box = event.target.closest('.otp-box');
      if (!box) return;
      const raw = (event.clipboardData || window.clipboardData)?.getData('text') || '';
      const digits = raw.replace(/\D/g, '').slice(0, 5);
      if (!digits) return;
      event.preventDefault();
      const boxes = [...$('otpGrid').querySelectorAll('.otp-box')];
      boxes.forEach((b, i) => {
        b.value = digits[i] || '';
        b.classList.toggle('filled', Boolean(b.value));
      });
      const focusIdx = Math.min(digits.length, boxes.length - 1);
      boxes[focusIdx]?.focus();
      haptic('selection');
      syncOtpValue(true);
    });

    flow.addEventListener('input', event => {
      if (loginStep === 'code') {
        const box = event.target.closest('.otp-box');
        if (!box) return;
        const digit = box.value.replace(/\D/g, '').slice(-1);
        box.value = digit;
        box.classList.toggle('filled', Boolean(digit));
        if ($('loginFeedback')) $('loginFeedback').textContent = '';
        const boxes = [...$('otpGrid').querySelectorAll('.otp-box')];
        const idx = Number(box.dataset.otpIdx);
        if (digit) {
          haptic('selection');
          box.classList.remove('otp-pop');
          void box.offsetWidth;
          box.classList.add('otp-pop');
          if (idx < boxes.length - 1) boxes[idx + 1].focus();
        }
        syncOtpValue(true);
        return;
      }
      const input = $('accountLoginInput');
      if (!input) return;
      if (loginStep === 'phone') {
        const rawDigits = input.value.replace(/\D/g, '');
        if (rawDigits && !input.value.trim().startsWith('+')) {
          input.value = '+' + rawDigits;
        }
      }
      input.removeAttribute('aria-invalid');
      if ($('loginFeedback')) $('loginFeedback').textContent = '';
      if ($('btnLoginContinue')) {
        $('btnLoginContinue').disabled = loginStep === 'phone'
          ? !/^\+[0-9]{7,15}$/.test(input.value.replace(/[^+0-9]/g, ''))
          : !input.value;
      }
    });

    flow.addEventListener('submit', async event => {
      event.preventDefault();
      const button = $('btnLoginContinue'), field = $('accountLoginInput');
      if (!button || button.disabled || !field) return;
      const step = loginStep, revision = loginRevision;
      const value = step === 'password' ? field.value : field.value.replace(/[^+0-9]/g, '');
      const error = step === 'phone' && !/^\+[0-9]{7,15}$/.test(value)
        ? 'Введите номер с кодом страны, начиная с +'
        : step === 'code' && !/^[0-9]{4,8}$/.test(value)
          ? 'Проверьте код из сообщения Telegram'
          : null;
      if (error) {
        field.setAttribute('aria-invalid', 'true');
        $('loginFeedback').textContent = error;
        triggerLoginShake(step === 'code' ? $('otpGrid') : field);
        return;
      }
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      field.readOnly = true;
      const otpBoxes = step === 'code' ? [...document.querySelectorAll('#otpGrid .otp-box')] : [];
      otpBoxes.forEach(b => { b.disabled = true; });
      $('loginFeedback').textContent = step === 'phone' ? 'Отправляем код…' : 'Проверяем…';
      haptic('light');
      const operation = { phone: 'send_code', code: 'verify_code', password: 'verify_password' }[step];
      const key = { phone: 'phone', code: 'code', password: 'password' }[step];
      try {
        const response = await api('/api/auth/' + operation, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: state.userId, [key]: value })
        });
        if (revision !== loginRevision) {
          api('/api/auth/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: state.userId }) }).catch(() => {});
          return;
        }
        if (!response.ok) throw Error(response.error || 'Не удалось войти. Повторите попытку.');
        field.value = '';
        if (step === 'phone') {
          loginActive = true;
          loginPhone = response.phone || value;
          haptic('success');
          showLoginStep('code');
        } else if (response.need_password) {
          haptic('light');
          showLoginStep('password');
        } else {
          loginActive = false;
          loginAccountName = response.account?.name || loginPhone;
          showLoginStep('done');
          loadFarmAll().catch(() => {});
          if ($('connectionSetupOverlay')) {
            setTimeout(async () => {
              try {
                const check = await api('/api/connections');
                if (check.connections?.ready) window.location.reload();
                else showConnectionSetup(check);
              } catch (_) {}
            }, 1400);
          }
        }
      } catch (err) {
        if (revision !== loginRevision) return;
        $('loginFeedback').textContent = err.message;
        field.setAttribute('aria-invalid', 'true');
        triggerLoginShake(step === 'code' ? $('otpGrid') : field);
        if (step === 'code') {
          otpBoxes.forEach(b => { b.disabled = false; b.value = ''; b.classList.remove('filled'); });
          field.value = '';
          requestAnimationFrame(() => otpBoxes[0]?.focus());
        }
      } finally {
        if (revision === loginRevision && button.isConnected) {
          button.disabled = step === 'code' && (field.value || '').length < 5;
          button.removeAttribute('aria-busy');
          field.readOnly = false;
          otpBoxes.forEach(b => { b.disabled = false; });
        }
      }
    });
  }

  function renderGallery() {
    const url = state.gallery[state.galleryIndex];
    if (!url) return;
    $('lbTitle').textContent = `Фото ${state.galleryIndex + 1} из ${state.gallery.length}`;
    $('lbBody').innerHTML = `<img src="${esc(url)}" alt="Фото ${state.galleryIndex + 1}" style="max-width:100%;max-height:65vh;object-fit:contain"><div class="gallery-controls"><button type="button" class="btn" data-gallery-step="-1" ${state.galleryIndex === 0 ? 'disabled' : ''}>Назад</button><button type="button" class="btn" data-gallery-step="1" ${state.galleryIndex >= state.gallery.length-1 ? 'disabled' : ''}>Далее</button></div>`;
    const image=$('lbBody').querySelector('img');
    if(state.galleryOrigin) {
      const origin=state.galleryOrigin;state.galleryOrigin=null;
      const reveal=()=>{const rect=image.getBoundingClientRect();if(!rect.width||!origin.width)return;window.AyuUX?.animate(image,[{transformOrigin:'top left',transform:`translate(${origin.left-rect.left}px,${origin.top-rect.top}px) scale(${origin.width/rect.width},${origin.height/rect.height})`,opacity:.4},{transformOrigin:'top left',transform:'none',opacity:1}],240);};
      image.onload=reveal;if(image.complete)requestAnimationFrame(reveal);
    } else window.AyuUX?.animate(image,[{opacity:.3,transform:'translateX(10px)'},{opacity:1,transform:'none'}],180);

  }

  function updateScopeNote() {
    const account = state.farmAccounts.find(a => a.session_id === state.selectedSessionId);
    if ($('ruleScopeNote')) $('ruleScopeNote').textContent = account ? `Изменения для: ${account.account_name || 'выбранный аккаунт'}` : 'Изменения для всех подключённых аккаунтов. Разные настройки отмечены чертой.';
  }

  function bindRefinedUI() {
    document.addEventListener('click',event=>{
      const button=event.target.closest('[data-home-tab]');
      if(button)switchTab(button.dataset.homeTab);
    });
    $('lbBody')?.addEventListener('click', event => { const button = event.target.closest('[data-gallery-step]'); if (!button) return; state.galleryIndex = Math.max(0, Math.min(state.gallery.length-1, state.galleryIndex + Number(button.dataset.galleryStep))); renderGallery(); });
    ['feedFrom', 'feedTo'].forEach(id => $(id)?.addEventListener('change', () => {
      state.dateFrom = $('feedFrom').value; state.dateTo = $('feedTo').value;
      $('feedTo').min = state.dateFrom;
      renderFeed();
    }));
    $('btnResetDates')?.addEventListener('click', () => { $('feedFrom').value = ''; $('feedTo').value = ''; $('feedTo').min = ''; state.dateFrom = ''; state.dateTo = ''; renderFeed(); });
    $('btnDiagnostics')?.addEventListener('click', () => {
      const report = {version:'20261129.6', connection: state.online ? 'online' : 'offline', accounts:state.farmAccounts.length, running:state.farmAccounts.filter(a => a.is_running).length, theme:document.documentElement.dataset.theme};
      openDrawer('Диагностика', `<p class="form-note">В отчёте нет переписки, телефонов и данных входа.</p><pre class="diagnostic-report">${esc(JSON.stringify(report,null,2))}</pre><button type="button" class="btn" data-copy-text="${esc(JSON.stringify(report,null,2))}">Копировать отчёт</button>`);
    });
    $('btnPlanDetails')?.addEventListener('click', () => { $('billingDetails').open = true; $('btnOpenStore')?.click(); });
    $('archiveSearch')?.addEventListener('input', renderArchiveMessages);
    $('archiveType')?.addEventListener('change', renderArchiveMessages);
    $('btnNewEvents')?.addEventListener('click', () => { if (state.pendingFeed) applyFeed(state.pendingFeed, true); window.scrollTo({top: 0, behavior: 'smooth'}); });
    document.querySelectorAll('[data-auto-tab]').forEach(button => button.addEventListener('click', () => {
      document.querySelectorAll('[data-auto-tab]').forEach(b => { b.classList.toggle('active', b === button); b.setAttribute('aria-pressed', String(b === button)); });
      $('ruleScopeNote').hidden = button.dataset.autoTab !== 'rules';
      document.querySelectorAll('.auto-pane').forEach(pane => { pane.hidden = pane.id !== `auto-${button.dataset.autoTab}`; });
    }));
    $('farmAccountsList')?.addEventListener('click', event => {
      const button = event.target.closest('[data-account-detail]');
      if (!button) return;
      const a = state.farmAccounts.find(item => item.session_id === button.dataset.accountDetail);
      if (!a) return;
      openDrawer(a.account_name || 'Аккаунт', `<dl class="detail-grid"><dt>Подключение</dt><dd>${['revoked','error'].includes(a.status) ? 'Требуется повторный вход' : a.is_running ? 'Работает' : 'Остановлено'}</dd><dt>Телефон</dt><dd>${esc(a.phone || a.account_phone || 'Не указан')}</dd><dt>Устройство</dt><dd>${esc(a.device_model || 'Не указано')}</dd></dl><div class="detail-links"><button type="button" class="btn" data-account-go="feed" data-account-id="${esc(a.session_id)}">События</button><button type="button" class="btn" data-account-go="vault" data-account-id="${esc(a.session_id)}">Сейф</button><button type="button" class="btn btn-primary" data-account-go="stealth" data-account-id="${esc(a.session_id)}">Настроить правила</button></div>`);
    });
    $('drawerBody')?.addEventListener('click', event => {
      const copy = event.target.closest('[data-copy-text]');
      if (copy) return copyText(copy.dataset.copyText);
      const button = event.target.closest('[data-account-go]');
      if (!button) return;
      closeModal('modalDrawer');
      setAccountScope(button.dataset.accountId, false);
      switchTab(button.dataset.accountGo);
      if (button.dataset.accountGo === 'stealth') document.querySelector('[data-auto-tab="rules"]')?.click();
    });
  }

  /* ================= Boot ================= */
  async function initApp() {
    try {
      if (tg) {
        tg.ready();
        tg.expand();
        tg.disableVerticalSwipes?.();
        tg.BackButton?.onClick(handleTelegramBack);
        syncTelegramChromeColors();
        new MutationObserver(syncTelegramChromeColors).observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['data-theme'],
        });
      }
    } catch (_) {}

    document.addEventListener('visibilitychange', () => {
      if (document.hidden || !state.userId) return;
      state.wsReconnectAttempt = 0;
      if (!state.ws || state.ws.readyState !== WebSocket.OPEN) connectWebSocket();
      if (state.activeTab === 'feed') loadFeed();
      else if (state.activeTab === 'stealth' || state.activeTab === 'system') loadState();
    });
    window.addEventListener('online', () => {
      if (!state.userId) return;
      state.wsReconnectAttempt = 0;
      connectWebSocket();
    });
    window.addEventListener('resize', () => requestAnimationFrame(syncNavIndicator), { passive: true });
    requestAnimationFrame(syncNavIndicator);

    const q = new URLSearchParams(window.location.search);
    const uParam = q.get('user_id');
    const aParam = q.get('auth');
    const tParam = q.get('tier');
    if (tg?.initDataUnsafe?.user?.id) state.userId = tg.initDataUnsafe.user.id;
    else if (uParam) state.userId = parseInt(uParam, 10) || 0;
    if (aParam) state.authToken = aParam;
    if (tParam) {
      state.tier = tParam.toUpperCase();
      state.isAdmin = ['creator', 'owner', 'admin'].includes(tParam.toLowerCase());
    }

    if ($('userTierBadge')) $('userTierBadge').textContent = state.tier;

    restoreViewPreferences();
    try {
      const viewed = JSON.parse(readPreference(`ayulite_viewed_events_${state.userId}`) || '[]');
      if (Array.isArray(viewed)) state.viewedEvents = new Set(viewed.filter(key => typeof key === 'string').slice(-800));
    } catch (_) {}
    state.promoDraft = window.AyuForms?.mountPromo(state.userId);

    // 1. Bind ALL UI controls synchronously so clicks work immediately at 0ms
    bindAllUI();
    window.AyuAutomation?.mount({api,session:()=>state.selectedSessionId || (state.farmAccounts.length===1?state.farmAccounts[0].session_id:''),toast});
    bindRefinedUI();
    bindArchiveTools();
    bindLoginFlow();
    window.AyuUX?.init(state.userId, {
      messages:()=>state.archiveMessages,
      save:m=>archiveTool('marks',{session_id:m.session_id||state.selectedSessionId,chat_id:m.chat_id||state.activeChatId,msg_id:m.msg_id,preserve:true}),
      copy:copyText,toast,close:closeModal,
      gallery:step=>{state.galleryIndex=Math.max(0,Math.min(state.gallery.length-1,state.galleryIndex+step));renderGallery();}
    });
    let scrollTimer;
    window.addEventListener("scroll", () => { clearTimeout(scrollTimer); scrollTimer=setTimeout(()=>{state.scrollPositions[state.activeTab]=window.scrollY;saveViewPreferences();},250); },{passive:true});

    if (!state.userId) {
      $('accessNotice')?.classList.remove('hidden');
      setStatus(false, 'Не выполнен вход');
      $('farmAccountsList').innerHTML = emptyState('Сначала войдите в приложение', 'Откройте персональную ссылку из вашего Telegram-бота.');
      $('accountCount').textContent = 'Нет подключения';
      $('btnAddSessionOpen').disabled = true;
      $('btnFarmHealth').disabled = true;
      $('feedList').innerHTML = emptyState('Вход не выполнен', 'Откройте приложение из вашего Telegram-бота.');
      $('vaultChatsList').innerHTML = emptyState('Вход не выполнен', 'Для доступа к архиву нужна персональная ссылка.');
      return;
    }

    // Farm sub-tabs switcher
    $('farmSubTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.farm-tab');
      if (!btn) return;
      const target = btn.dataset.farmTab;
      document.querySelectorAll('.farm-tab').forEach((t) => t.classList.toggle('active', t.dataset.farmTab === target));
      document.querySelectorAll('.farm-pane').forEach((p) => p.classList.toggle('active', p.dataset.farmPane === target));
    });

    // 2. Auto-discover backend, fetch data, start WS & background sync
    await resolveApiUrl();
    await Promise.allSettled([loadFeed(), loadState(), loadVaultOverview(), loadFarmAll(), loadReferrals()]);
    switchTab(['feed','vault','stealth','farm','system'].includes(q.get('view'))?q.get('view'):'feed');
    if(q.get('open')==='auth'){switchTab('farm');openModal('modalAddSession');}
    connectWebSocket();

    setInterval(async () => {
      if (document.hidden) return;
      if (!state.online) {
        const recovered = await resolveApiUrl();
        if (recovered) {
          await Promise.allSettled([loadFeed(), loadState(), loadVaultOverview(), loadFarmAll()]);
        }
        return;
      }
      if (!state.apiUrl) return;
      if (state.activeTab === 'feed') loadFeed();
      else if (state.activeTab === 'farm') loadFarmHealth();
    }, 5000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();
