/* Account-scoped automation UI. No message contents are persisted in browser storage. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const labels = {queued:'В очереди',syncing:'Загружается история',live:'Новые публикации сохраняются',
    waiting:'Ожидается аккаунт',retry:'Автоматический повтор',paused:'Приостановлено',done:'История загружена',blocked:'Нужно ваше действие'};
  const bytes = value => value >= 1048576 ? `${(value / 1048576).toFixed(1)} МБ` : `${Math.ceil(value / 1024)} КБ`;
  const when = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ru-RU');
  };
  let events = [], historyScope = null, busyJobs = false, busyHistory = false, bound = false, options;
  function empty(title, text) { return `<div class="automation-empty"><strong>${esc(title)}</strong><p>${esc(text)}</p></div>`; }
  function selected() {
    const sid = options.session();
    if (!sid) throw new Error('Выберите аккаунт вверху страницы.');
    return sid;
  }
  function notify(error) { options.toast(error.message || String(error), 'err'); }
  async function jobs() {
    if (busyJobs) return;
    busyJobs = true;
    try {
      const result = await options.api('/api/automation/jobs');
      const sid = options.session();
      const rows = (result.items || []).filter(job => !sid || job.session_id === sid);
      $('syncJobsList').innerHTML = rows.length ? rows.map(job => `<article class="sync-job">
        <div class="sync-job-top"><div><strong>${esc(job.title)}</strong><span class="row-sub">${esc(labels[job.status] || job.status)}</span></div><span class="tag ${['blocked','retry'].includes(job.status)?'warn':'acc'}">${job.follow ? 'Автопополнение' : 'Разовая выгрузка'}</span></div>
        <div class="sync-metrics"><span><b>${Number(job.processed)}</b> сообщений</span><span><b>${esc(bytes(job.bytes))}</b> сохранено</span>${job.skipped?`<span>${Number(job.skipped)} файлов пропущено</span>`:''}</div>
        ${job.error?`<p class="form-note" role="status">${esc(job.error)}</p>`:''}
        <div class="sync-actions"><button type="button" class="btn btn-sm" data-sync-action="${['paused','blocked','done'].includes(job.status)?'resume':'pause'}" data-job="${esc(job.id)}">${['paused','blocked','done'].includes(job.status)?'Продолжить':'Приостановить'}</button>
        <button type="button" class="btn btn-sm" data-sync-action="export" data-job="${esc(job.id)}" ${!job.processed?'disabled':''}>Скачать ZIP</button><button type="button" class="btn btn-sm" data-sync-action="delete" data-job="${esc(job.id)}">Убрать задачу</button></div></article>`).join('') : empty('Первый источник — в один шаг', 'Выберите канал выше. Прогресс и готовый ZIP появятся здесь.');
    } catch (error) { $('syncJobsList').innerHTML = empty('Задачи недоступны', error.message); }
    finally { busyJobs = false; }
  }
  function renderEvents() {
    const query = $('reactionQuery').value.trim().toLocaleLowerCase();
    const rows = events.filter(item => [item.sender_name,item.actor_username,item.chat_title,item.message_text,item.text].join(' ').toLocaleLowerCase().includes(query));
    $('reactionHistoryList').innerHTML = rows.length ? rows.map(item => `<article class="reaction-card">
      <div class="sync-job-top"><strong>${esc(item.sender_name)}</strong><time>${esc(when(item.time))}</time></div>
      <div class="row-sub">${esc(item.chat_title)} · сообщение #${Number(item.msg_id)}${item.sender_id?` · ID ${Number(item.sender_id)}`:''}${item.actor_username?` · @${esc(item.actor_username)}`:''}</div>
      ${item.event_at?`<div class="row-sub">Время реакции по Telegram: ${esc(when(item.event_at))}</div>`:''}
      <div class="reaction-transition"><span>${esc(item.old_text)}</span><span aria-hidden="true">→</span><strong>${esc(item.new_text)}</strong></div>
      ${item.message_text?`<blockquote>${esc(item.message_text)}</blockquote>`:''}
      ${/^https:\/\/t\.me\//.test(item.message_link || '')?`<a class="btn btn-sm" href="${esc(item.message_link)}" target="_blank" rel="noopener noreferrer">К сообщению</a>`:''}
      ${item.action==='counts'?'<p class="form-note">Telegram не раскрыл участников. Сохранено изменение счётчика.</p>':''}
      <div class="form-note">${item.delivery_status==='delivered'?'Обработано для сейфа':'Ожидает доставки в сейф'}</div>
      </article>`).join('') : empty(query?'Совпадений нет':'Здесь появится первая реакция', query?'Измените запрос или загрузите более ранние события.':'Включите сохранение реакций в правилах. Полученные изменения останутся в истории и попадут в тему диалога в сейфе.');
  }
  async function history(more = false) {
    if (busyHistory) return;
    busyHistory = true;
    try {
      const sid = options.session();
      if (historyScope !== sid) { events = []; more = false; historyScope = sid; }
      const query = new URLSearchParams();
      if (sid) query.set('session_id', sid);
      if (more && events.length) query.set('before_id', events[events.length-1].event_id);
      const result = await options.api('/api/automation/reactions?' + query);
      events = more ? [...events, ...(result.items || [])] : Array.from(new Map([...events, ...(result.items || [])].map(item=>[item.id,item])).values()).sort((a,b)=>b.event_id-a.event_id);
      $('btnReactionMore').hidden = (result.items || []).length < 100;
      renderEvents();
    } catch (error) { if (!events.length) $('reactionHistoryList').innerHTML = empty('Не удалось загрузить историю', error.message); }
    finally { busyHistory = false; }
  }
  function mount(opts) {
    if (bound || !$('syncJobsList')) return;
    bound = true;
    options = opts;
    $('btnSyncSources').onclick = async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await options.api('/api/automation/sources?session_id=' + encodeURIComponent(selected()));
        $('syncSourceList').innerHTML = (result.items || []).map(item => `<button type="button" class="sync-source" data-source="${Number(item.id)}" ${item.protected?'disabled':''}>${esc(item.title)}${item.protected?' · сохранение запрещено':''}</button>`).join('') || '<p class="form-note">Группы и каналы не найдены. Можно ввести источник вручную.</p>';
      } catch (error) { notify(error); }
      finally { button.disabled = false; }
    };
    $('syncSourceList').onclick = event => {
      const button = event.target.closest('[data-source]');
      if (!button) return;
      $('syncSource').value = button.dataset.source;
      $('syncSourceList').innerHTML = '';
    };
    $('btnSyncCreate').onclick = async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await options.api('/api/automation/jobs', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
          session_id:selected(),source:$('syncSource').value,mode:$('syncMode').value,
          media:$('syncMedia').checked,follow:$('syncFollow').checked})});
        $('syncSource').value = '';
        options.toast('Источник подключён. Можно закрыть WebApp — задача продолжит работу на сервере.', 'ok');
        await jobs();
      } catch (error) { notify(error); }
      finally { button.disabled = false; }
    };
    $('syncJobsList').onclick = async event => {
      const button = event.target.closest('[data-sync-action]');
      if (!button) return;
      const action = button.dataset.syncAction, id = button.dataset.job;
      if (action === 'delete' && !button.dataset.confirmed) {
        button.dataset.confirmed = 'yes'; button.textContent = 'Подтвердить удаление задачи';
        setTimeout(() => { if (button.isConnected) { delete button.dataset.confirmed;button.textContent='Убрать задачу'; } }, 4000);
        return;
      }
      button.disabled = true;
      try {
        if (action === 'export') options.download('/api/automation/jobs/' + encodeURIComponent(id) + '/export');
        else await options.api('/api/automation/jobs/' + encodeURIComponent(id), {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action})});
        if (action !== 'export') await jobs();
      } catch (error) { notify(error); }
      finally { button.disabled = false; }
    };
    $('btnSyncRefresh').onclick = jobs;
    $('btnReactionRefresh').onclick = () => history();
    $('btnReactionMore').onclick = () => history(true);
    $('reactionQuery').oninput = renderEvents;
    document.querySelector('[data-auto-tab="sync"]').addEventListener('click', jobs);
    document.querySelector('[data-auto-tab="reactions"]').addEventListener('click', () => history());
    document.addEventListener('ayulite:reaction', event => {
      const item = event.detail;
      if (options.session() && item.session_id !== options.session()) return;
      if (events.some(old => old.id === item.id)) return;
      events.unshift(item); renderEvents();
    });
    setInterval(() => {
      if (document.hidden) return;
      if (document.querySelector('[data-auto-tab="sync"].active') && $('view-stealth').classList.contains('active')) jobs();
      if (document.querySelector('[data-auto-tab="reactions"].active') && $('view-stealth').classList.contains('active')) history();
    }, 6000);
  }
  window.AyuAutomation = {mount};
})();
