(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const pad = value => String(value).padStart(2, '0');
  const PREFS_KEY = 'moie-svitlo-prefs-v8';
  const REMINDERS_KEY = 'moie-svitlo-reminders-v8';
  const SNAPSHOT_PREFIX = 'moie-svitlo-snapshot-v8-';
  const APP_URL = 'https://sjj5hrgc48-ux.github.io/moie-svitlo-22./';
  const PUSH_API_URL = String(window.MOIE_PUSH_API_URL || '').trim().replace(/\/+$/, '');
  let pushServerConfig = null;
  let pushSubscription = null;

  function iconMarkup(name) {
    return '<svg class="ui-icon' + (name === 'bolt' ? ' ui-icon-solid' : '') + '" aria-hidden="true" focusable="false"><use href="#icon-' + name + '"></use></svg>';
  }
  function base64UrlToBytes(value) {
    const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  }
  const DEFAULT_PREFS = {
    queueName: '2.2',
    theme: 'dark',
    refreshMinutes: 5,
    notifyOutage: true,
    notifyRestore: true,
    notifyChanges: true,
    reminderMinutes: [15]
  };

  const COLORS = {
    ENABLE: '#8fe47b',
    OFF: '#b93645',
    SURE_OFF: '#ef8998',
    PROBABLY_OFF: '#ef8998',
    POSSIBLE_OUTAGE: '#f0e98b',
    SWITCH: '#c9a93c',
    SWITCHING: '#c9a93c',
    UNKNOWN: '#536273'
  };
  const NAMES = {
    ENABLE: 'Є світло',
    OFF: 'Додаткове відключення',
    SURE_OFF: 'Прогнозоване відключення',
    PROBABLY_OFF: 'Ймовірне відключення',
    POSSIBLE_OUTAGE: 'Можливе відключення',
    SWITCH: 'Заживлення / знеструмлення',
    SWITCHING: 'Заживлення / знеструмлення',
    UNKNOWN: 'Немає даних'
  };

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }
  function writeJSON(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { return false; }
  }
  function dateKey(date = new Date()) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }
  function dateFromKey(key) {
    const parts = String(key).split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return new Date(NaN);
    return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
  }
  function shiftDate(key, amount) {
    const d = dateFromKey(key);
    d.setDate(d.getDate() + amount);
    return dateKey(d);
  }
  function dayKeyFromRecord(day) {
    const d = new Date(day?.from || '');
    return Number.isNaN(d.getTime()) ? '' : dateKey(d);
  }
  function shortDate(key) {
    const d = dateFromKey(key);
    return Number.isNaN(d.getTime()) ? key : d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' });
  }
  function fullDate(key) {
    const d = dateFromKey(key);
    return Number.isNaN(d.getTime()) ? key : d.toLocaleDateString('uk-UA', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  function formatTime(value) {
    return String(value || '').slice(0, 5);
  }
  function formatHours(minutes) {
    if (!Number.isFinite(minutes)) return '—';
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (!h && !m) return '0 год';
    if (!h) return m + ' хв';
    if (!m) return h + ' год';
    return h + ' год ' + m + ' хв';
  }
  function durationText(minutes) {
    if (minutes < 60) return minutes + ' хв';
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours + ' год' + (rest ? ' ' + rest + ' хв' : '');
  }
  function asList(value) {
    if (Array.isArray(value)) return value;
    if (value && Array.isArray(value.data)) return value.data;
    if (value && Array.isArray(value.items)) return value.items;
    return [];
  }
  function stateText(state) { return NAMES[state] || (state ? 'Невідомий статус' : 'Немає даних'); }
  function category(state) {
    if (state === 'ENABLE') return 'light';
    if (state === 'OFF' || state === 'SURE_OFF') return 'off';
    if (state === 'PROBABLY_OFF' || state === 'POSSIBLE_OUTAGE') return 'maybe';
    if (state === 'SWITCH' || state === 'SWITCHING') return 'switch';
    return 'unknown';
  }
  function colorFor(state) { return COLORS[state] || COLORS.UNKNOWN; }

  let prefs = { ...DEFAULT_PREFS, ...readJSON(PREFS_KEY, {}) };
  if (!Array.isArray(prefs.reminderMinutes)) prefs.reminderMinutes = [15];
  prefs.reminderMinutes = prefs.reminderMinutes.filter(v => [5, 15, 30].includes(Number(v))).map(Number);
  let scheduleData = null;
  let queueId = null;
  let timeSeries = [];
  let dayStore = new Map();
  let selectedDate = dateKey();
  let lastFetch = 0;
  let isLoading = false;
  let serviceWorkerRegistration = null;
  let toastTimer = null;
  let reminderTimer = null;
  let refreshTimer = null;
  let changeNoticeTimer = null;
  let notificationPermission = ('Notification' in window) ? Notification.permission : 'unsupported';

  const todayKey = () => dateKey();
  const tomorrowKey = () => shiftDate(todayKey(), 1);
  const isInstalledPWA = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

  function savePrefs() { writeJSON(PREFS_KEY, prefs); }
  function applyTheme() {
    if (prefs.theme === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', prefs.theme);
    const themeColor = prefs.theme === 'light' ? '#f1f5f7' : '#090d12';
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', themeColor);
  }
  function showToast(message, duration = 3600) {
    const node = $('#toast');
    node.textContent = message;
    node.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.hidden = true; }, duration);
  }
  function setSourceStatus(message, state = 'normal') {
    $('#sourceState').textContent = message;
    $('#sourceDot').className = 'source-dot' + (state === 'good' ? ' good' : state === 'bad' ? ' bad' : '');
  }

  function activeRecords(data) {
    return asList(data?.active);
  }
  function registerDays(data, prefer = true) {
    for (const day of activeRecords(data)) {
      const key = dayKeyFromRecord(day);
      if (!key) continue;
      if (prefer || !dayStore.has(key)) dayStore.set(key, day);
    }
  }
  function findDay(key) { return dayStore.get(key) || null; }
  function getQueueList() {
    return asList(scheduleData?.queues).slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'uk', { numeric: true }));
  }
  function findQueue(name) {
    return getQueueList().find(q => String(q.name).trim() === String(name).trim()) || null;
  }
  function populateQueueSelects() {
    const queues = getQueueList();
    const found = findQueue(prefs.queueName);
    if (!found && queues.length) prefs.queueName = String(queues.find(q => String(q.name) === '2.2')?.name || queues[0].name);
    const value = prefs.queueName;
    ['#homeQueue', '#scheduleQueue', '#statsQueue', '#settingsQueue'].forEach(selector => {
      const select = $(selector);
      if (!select) return;
      select.innerHTML = '';
      queues.forEach(q => {
        const option = document.createElement('option');
        option.value = String(q.name);
        option.textContent = String(q.name);
        select.appendChild(option);
      });
      select.value = value;
    });
    const q = findQueue(value);
    queueId = q ? Number(q.id) : null;
    ['#dialQueue'].forEach(selector => { const e = $(selector); if (e) e.textContent = value; });
    savePrefs();
  }
  function getSlotsForDay(day) {
    if (!day || !queueId || !timeSeries.length) return [];
    const records = asList(day.series || day.schedule);
    const bySlot = new Map();
    for (const record of records) {
      const id = Number(record.time_series_id ?? record.timeSeriesId ?? record.slot_id);
      const qid = Number(record.outage_queue_id ?? record.outageQueueId);
      if (qid === queueId && Number.isFinite(id)) bySlot.set(id, String(record.type || record.status || 'UNKNOWN').toUpperCase());
    }
    return timeSeries.map(slot => ({
      id: Number(slot.id),
      start: formatTime(slot.start || slot.from || '00:00'),
      end: formatTime(slot.end || slot.to || '00:30'),
      state: bySlot.get(Number(slot.id)) || 'ENABLE'
    })).sort((a, b) => a.start.localeCompare(b.start));
  }
  function metricsFor(slots) {
    const result = { light: 0, off: 0, probable: 0, possible: 0, switching: 0, unknown: 0, total: slots.length * 30 };
    slots.forEach(slot => {
      switch (slot.state) {
        case 'ENABLE': result.light += 30; break;
        case 'OFF':
        case 'SURE_OFF': result.off += 30; break;
        case 'PROBABLY_OFF': result.probable += 30; break;
        case 'POSSIBLE_OUTAGE': result.possible += 30; break;
        case 'SWITCH':
        case 'SWITCHING': result.switching += 30; break;
        default: result.unknown += 30; break;
      }
    });
    return result;
  }
  function getRuns(slots) {
    if (!slots.length) return [];
    const runs = [];
    let start = 0;
    for (let i = 1; i <= slots.length; i++) {
      if (i === slots.length || slots[i].state !== slots[start].state) {
        const endSlot = slots[i - 1];
        const startMin = start * 30;
        const endMin = i * 30;
        runs.push({
          state: slots[start].state,
          start: slots[start].start,
          end: endSlot.end,
          startMin,
          endMin,
          duration: endMin - startMin
        });
        start = i;
      }
    }
    return runs;
  }
  function timeAt(key, minutes) {
    const d = dateFromKey(key);
    d.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    return d;
  }
  function currentRunInfo(key, runs) {
    const now = new Date();
    const minute = now.getHours() * 60 + now.getMinutes();
    if (key !== todayKey()) return { minute, current: null, next: runs.find(r => r.startMin >= minute) || null };
    const current = runs.find(r => r.startMin <= minute && r.endMin > minute) || null;
    const next = runs.find(r => r.startMin > minute) || null;
    return { minute, current, next };
  }
  function countdownTo(target) {
    const ms = Math.max(0, target.getTime() - Date.now());
    const mins = Math.floor(ms / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    return pad(Math.floor(mins / 60)) + ':' + pad(mins % 60) + ':' + pad(seconds);
  }
  function eventLabel(run) {
    if (!run) return 'Немає запланованих змін';
    const c = category(run.state);
    if (c === 'light') return 'Заживлення';
    if (c === 'off') return 'Відключення';
    if (c === 'maybe') return stateText(run.state);
    if (c === 'switch') return 'Перемикання';
    return stateText(run.state);
  }
  function eventRow(run, isCurrent = false) {
    const start = run.start;
    const end = run.end;
    const label = isCurrent ? 'Зараз · ' + stateText(run.state) : eventLabel(run);
    const sub = (isCurrent ? 'Поточний інтервал' : 'Початок о ' + start) + ' · до ' + end;
    const row = document.createElement('div');
    row.className = 'event-row ' + category(run.state);
    row.innerHTML = '<span class="event-time">' + (isCurrent ? 'Зараз' : start) + '</span><span class="event-description"><i class="event-mark"></i><span><b></b><small></small></span></span><span class="event-duration"></span>';
    $('b', row).textContent = label;
    $('small', row).textContent = sub;
    $('.event-duration', row).textContent = durationText(run.duration);
    return row;
  }
  function renderHome() {
    const key = todayKey();
    const day = findDay(key);
    const slots = getSlotsForDay(day);
    $('#todayDate').textContent = fullDate(key);
    $('#homeQueue').value = prefs.queueName;
    if (!slots.length) {
      $('#current').textContent = 'Очікуємо дані';
      $('#currentDetail').textContent = 'Для цієї доби немає опублікованого графіка';
      $('#statusSymbol').className = 'status-symbol';
      $('#statusSymbol').innerHTML = iconMarkup('bolt');
      $('#nextTitle').textContent = 'Немає даних';
      $('#nextAt').textContent = '—';
      $('#timer').textContent = '—';
      $('#lightHours').textContent = '—';
      $('#offHours').textContent = '—';
      $('#uncertainHours').textContent = '—';
      $('#todayEvents').innerHTML = '<div class="empty-state">Офіційний графік на сьогодні ще не опублікований.</div>';
    } else {
      const mins = new Date().getHours() * 60 + new Date().getMinutes();
      const index = Math.min(47, Math.floor(mins / 30));
      const current = slots[index];
      const runs = getRuns(slots);
      const info = currentRunInfo(key, runs);
      const categoryNow = category(current.state);
      $('#current').textContent = stateText(current.state);
      $('#currentDetail').textContent = current.state === 'ENABLE'
        ? 'За опублікованим графіком живлення має бути'
        : current.state === 'POSSIBLE_OUTAGE'
          ? 'Можливе відключення, не підтверджене'
          : current.state === 'PROBABLY_OFF'
            ? 'Ймовірне відключення за графіком'
            : current.state === 'OFF' || current.state === 'SURE_OFF'
              ? 'Період позначений як відключення'
              : 'Перехідний інтервал за графіком';
      $('#statusSymbol').className = 'status-symbol' + (categoryNow === 'off' ? ' off' : categoryNow === 'maybe' ? ' maybe' : '');
      $('#statusSymbol').className = 'status-symbol' + (categoryNow === 'off' ? ' off' : categoryNow === 'maybe' ? ' maybe' : categoryNow === 'switch' ? ' switch' : '');
      $('#statusSymbol').innerHTML = iconMarkup(categoryNow === 'light' ? 'bolt' : categoryNow === 'off' ? 'moon' : categoryNow === 'switch' ? 'arrows' : categoryNow === 'maybe' ? 'clock' : 'help');
      const next = info.next;
      if (next) {
        const target = timeAt(key, next.startMin);
        $('#nextLabel').textContent = 'НАСТУПНА ЗМІНА';
        $('#nextTitle').textContent = eventLabel(next);
        $('#nextAt').textContent = shortDate(key) + ' · ' + next.start + ' — ' + next.end;
        $('#timer').textContent = countdownTo(target);
      } else {
        $('#nextLabel').textContent = 'ДО КІНЦЯ ДОБИ';
        $('#nextTitle').textContent = 'Змін не заплановано';
        $('#nextAt').textContent = 'Перевір графік на завтра';
        $('#timer').textContent = '—';
      }
      const m = metricsFor(slots);
      $('#lightHours').textContent = formatHours(m.light);
      $('#offHours').textContent = formatHours(m.off);
      $('#uncertainHours').textContent = formatHours(m.probable + m.possible);
      const upcoming = runs.filter(run => run.endMin > mins).slice(0, 4);
      const list = $('#todayEvents');
      list.innerHTML = '';
      if (upcoming.length) upcoming.forEach(run => list.appendChild(eventRow(run, run.startMin <= mins)));
      else list.innerHTML = '<div class="empty-state">Немає наступних інтервалів у доступних даних.</div>';
    }
    const tomorrow = findDay(tomorrowKey());
    const tomorrowSlots = getSlotsForDay(tomorrow);
    const tomorrowPanel = $('#tomorrowPreview');
    if (!tomorrowSlots.length) {
      tomorrowPanel.innerHTML = '<span class="muted">Графік на наступну добу ще не опублікований.</span>';
    } else {
      const m = metricsFor(tomorrowSlots);
      tomorrowPanel.innerHTML =
        '<div class="tomorrow-head"><b>' + fullDate(tomorrowKey()) + '</b><span>' + formatHours(m.light) + ' зі світлом</span></div>' +
        renderTrack(m) +
        '<div class="track-legend"><span>Відключення: ' + formatHours(m.off) + '</span><span>Можливі: ' + formatHours(m.probable + m.possible) + '</span></div>';
    }
    const fetched = scheduleData?.fetched_at ? new Date(scheduleData.fetched_at) : null;
    $('#refreshAge').textContent = fetched && !Number.isNaN(fetched.getTime())
      ? Math.max(0, Math.floor((Date.now() - fetched.getTime()) / 60000)) + ' хв тому'
      : '—';
  }
  function renderTrack(m) {
    const total = m.total || 1440;
    const segments = [
      ['light', m.light], ['off', m.off], ['maybe', m.probable + m.possible], ['switch', m.switching], ['unknown', m.unknown]
    ];
    return '<div class="mini-track" aria-label="Розподіл інтервалів">' + segments.filter(s => s[1] > 0).map(s => '<span class="track-' + s[0] + '" style="width:' + (s[1] / total * 100).toFixed(2) + '%"></span>').join('') + '</div>';
  }

  function drawDial(slots) {
    const svg = $('#dial');
    if (!svg) return;
    const cx = 180, cy = 180, inner = 116, outer = 143;
    let markup = '<circle cx="180" cy="180" r="143" fill="none" stroke="var(--line)" stroke-width="1.5"/>';
    if (!slots.length) {
      markup += '<circle cx="180" cy="180" r="130" fill="none" stroke="var(--line)" stroke-width="17" stroke-dasharray="3 5"/>';
    } else {
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2 - Math.PI / 2;
        const b = ((i + .78) / 48) * Math.PI * 2 - Math.PI / 2;
        const p1 = [cx + inner * Math.cos(a), cy + inner * Math.sin(a)];
        const p2 = [cx + outer * Math.cos(a), cy + outer * Math.sin(a)];
        const p3 = [cx + outer * Math.cos(b), cy + outer * Math.sin(b)];
        const p4 = [cx + inner * Math.cos(b), cy + inner * Math.sin(b)];
        const state = slots[i]?.state || 'UNKNOWN';
        markup += '<path d="M' + p1[0] + ' ' + p1[1] + ' L' + p2[0] + ' ' + p2[1] +
          ' A' + outer + ' ' + outer + ' 0 0 1 ' + p3[0] + ' ' + p3[1] +
          ' L' + p4[0] + ' ' + p4[1] + ' A' + inner + ' ' + inner + ' 0 0 0 ' + p1[0] + ' ' + p1[1] +
          'Z" fill="' + colorFor(state) + '" stroke="var(--panel)" stroke-width="1.2"/>';
      }
    }
    for (let h = 0; h < 24; h++) {
      const a = h * Math.PI / 12 - Math.PI / 2;
      const x = 180 + 164 * Math.cos(a);
      const y = 180 + 164 * Math.sin(a);
      markup += '<text x="' + x + '" y="' + (y + 4) + '" text-anchor="middle" fill="var(--muted)" font-size="10" font-weight="650">' + pad(h) + '</text>';
    }
    svg.innerHTML = markup;
  }
  function renderSchedule() {
    const key = selectedDate;
    const day = findDay(key);
    const slots = getSlotsForDay(day);
    $('#date').value = key;
    $('#dateTitle').textContent = key === todayKey() ? 'Сьогодні' : fullDate(key);
    $('#scheduleQueue').value = prefs.queueName;
    $('#dialQueue').textContent = prefs.queueName;
    drawDial(slots);
    const summary = $('#summary');
    const rows = $('#rows');
    rows.innerHTML = '';
    if (!slots.length) {
      $('#dialStatus').textContent = 'Немає даних';
      summary.textContent = 'Архів графіка на цю дату ще недоступний.';
      for (let i = 0; i < 48; i++) {
        const start = pad(Math.floor(i / 2)) + (i % 2 ? ':30' : ':00');
        const end = i === 47 ? '00:00' : pad(Math.floor((i + 1) / 2)) + ((i + 1) % 2 ? ':30' : ':00');
        const tr = document.createElement('tr');
        tr.innerHTML = '<td>' + start + '–' + end + '</td><td class="state">Немає даних</td>';
        rows.appendChild(tr);
      }
      return;
    }
    const m = metricsFor(slots);
    $('#dialStatus').textContent = 'Офіційні дані';
    summary.textContent = 'Світло за графіком: ' + formatHours(m.light) + ' · підтверджені відключення: ' + formatHours(m.off);
    slots.forEach((slot, index) => {
      const tr = document.createElement('tr');
      if (key === todayKey() && index === Math.floor((new Date().getHours() * 60 + new Date().getMinutes()) / 30)) tr.className = 'current-row';
      const time = slot.start + '–' + slot.end;
      tr.innerHTML = '<td></td><td class="state"></td>';
      $('td:first-child', tr).textContent = time;
      $('td:last-child', tr).textContent = stateText(slot.state);
      $('td:last-child', tr).style.color = colorFor(slot.state);
      rows.appendChild(tr);
    });
  }

  function renderBreakdown(m) {
    const values = [
      ['Є світло', m.light, COLORS.ENABLE],
      ['Підтверджені відключення', m.off, COLORS.OFF],
      ['Ймовірні відключення', m.probable, COLORS.PROBABLY_OFF],
      ['Можливі відключення', m.possible, COLORS.POSSIBLE_OUTAGE],
      ['Перемикання', m.switching, COLORS.SWITCH]
    ];
    $('#statsBreakdown').innerHTML = values.map(item =>
      '<div class="breakdown-row"><span><i style="background:' + item[2] + '"></i>' + item[0] + '</span><b>' + formatHours(item[1]) + '</b></div>'
    ).join('');
  }
  function renderStats() {
    const today = todayKey();
    const todaySlots = getSlotsForDay(findDay(today));
    if (!todaySlots.length) {
      $('#statsTodayLight').textContent = '—';
      $('#statsTodayBar').style.width = '0%';
      $('#statsTodayOff').textContent = '— відключення';
      $('#statsTodayMaybe').textContent = '— можливі';
      $('#statsBreakdown').innerHTML = '<div class="empty-state">Немає даних на сьогодні.</div>';
    } else {
      const m = metricsFor(todaySlots);
      $('#statsTodayLight').textContent = formatHours(m.light);
      $('#statsTodayBar').style.width = (m.light / 1440 * 100).toFixed(1) + '%';
      $('#statsTodayOff').textContent = formatHours(m.off) + ' відключення';
      $('#statsTodayMaybe').textContent = formatHours(m.probable + m.possible) + ' можливі';
      renderBreakdown(m);
    }
    const container = $('#weeklyStats');
    container.innerHTML = '';
    for (let offset = 6; offset >= 0; offset--) {
      const key = shiftDate(today, -offset);
      const slots = getSlotsForDay(findDay(key));
      const row = document.createElement('div');
      row.className = 'week-row';
      if (!slots.length) {
        row.innerHTML = '<span class="week-day">' + (offset === 0 ? 'Сьогодні' : shortDate(key)) + '</span><div class="stats-track"></div><span class="week-hours">Немає</span>';
      } else {
        const m = metricsFor(slots);
        const text = formatHours(m.light);
        row.innerHTML = '<span class="week-day">' + (offset === 0 ? 'Сьогодні' : shortDate(key)) + '</span><div class="stats-track"></div><span class="week-hours">' + text + '</span>';
        const track = $('.stats-track', row);
        [
          ['light', m.light], ['off', m.off], ['maybe', m.probable + m.possible], ['switch', m.switching], ['unknown', m.unknown]
        ].filter(x => x[1] > 0).forEach(x => {
          const span = document.createElement('span');
          span.className = 'track-' + x[0];
          span.style.width = (x[1] / 1440 * 100).toFixed(2) + '%';
          track.appendChild(span);
        });
      }
      container.appendChild(row);
    }
    $('#statsQueue').value = prefs.queueName;
  }

  function renderAll() {
    renderHome();
    renderSchedule();
    renderStats();
    syncSettingsUI();
  }
  function syncSettingsUI() {
    $('#settingsQueue').value = prefs.queueName;
    $('#themeSelect').value = prefs.theme;
    $('#refreshSelect').value = String(prefs.refreshMinutes);
    $('#notifyOutage').checked = !!prefs.notifyOutage;
    $('#notifyRestore').checked = !!prefs.notifyRestore;
    $('#notifyChanges').checked = !!prefs.notifyChanges;
    $$('.reminder-minute').forEach(input => { input.checked = prefs.reminderMinutes.includes(Number(input.value)); });
    updateNotificationStatus();
    updatePushUI();
  }
  function setView(name) {
    const valid = ['home', 'schedule', 'stats', 'settings'].includes(name) ? name : 'home';
    $$('.view').forEach(view => view.classList.toggle('active', view.id === 'view-' + valid));
    $$('.tab').forEach(tab => tab.classList.toggle('active', tab.dataset.view === valid));
    if (valid === 'schedule') renderSchedule();
    if (valid === 'stats') renderStats();
    if (valid === 'settings') syncSettingsUI();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function setQueue(name) {
    if (!findQueue(name)) return;
    prefs.queueName = String(name);
    savePrefs();
    populateQueueSelects();
    renderAll();
    processReminders();
    syncPushPreferences();
  }

  function currentSnapshot() {
    const snapshot = {};
    for (const [key, day] of dayStore.entries()) {
      const slots = getSlotsForDay(day);
      if (slots.length) snapshot[key] = slots.map(slot => slot.state);
    }
    return snapshot;
  }
  function compareSnapshots(oldSnapshot, newSnapshot) {
    const changes = [];
    Object.keys(newSnapshot).forEach(key => {
      const before = oldSnapshot?.[key];
      const after = newSnapshot[key];
      if (!Array.isArray(before)) return;
      after.forEach((state, i) => {
        if (before[i] && before[i] !== state) {
          const slot = timeSeries.find(s => Number(s.id) === i + 1);
          changes.push({ date: key, time: slot ? formatTime(slot.start) : pad(Math.floor(i / 2)) + (i % 2 ? ':30' : ':00'), oldState: before[i], newState: state });
        }
      });
    });
    return changes;
  }
  function showChanges(changes) {
    if (!changes.length) return;
    const first = changes[0];
    const banner = $('#changeBanner');
    banner.innerHTML = '';
    const b = document.createElement('b');
    b.textContent = 'Графік оновлено · змінено інтервалів: ' + changes.length;
    const p = document.createElement('span');
    p.textContent = shortDate(first.date) + ', ' + first.time + ': ' + stateText(first.oldState) + ' → ' + stateText(first.newState) + (changes.length > 1 ? ' та інші зміни' : '');
    banner.append(b, p);
    banner.hidden = false;
    clearTimeout(changeNoticeTimer);
    changeNoticeTimer = setTimeout(() => { banner.hidden = true; }, 12000);
    showToast('Графік оновлено: змінено інтервалів — ' + changes.length + '.');
    if (prefs.notifyChanges && notificationPermission === 'granted' && !pushSubscription) {
      sendNotification('Графік черги ' + prefs.queueName + ' змінено', p.textContent, 'schedule-change-' + first.date + '-' + Date.now());
    }
  }
  function loadHistoryFor(key) {
    if (dayStore.has(key)) return Promise.resolve();
    return fetch('./public-data/history/' + key + '.json?ts=' + Date.now(), { cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (data) registerDays(data, false); })
      .catch(() => {});
  }
  async function loadRecentHistory() {
    const dates = Array.from({ length: 7 }, (_, i) => shiftDate(todayKey(), -i));
    await Promise.all(dates.map(loadHistoryFor));
  }

  async function loadSchedule({ quiet = false } = {}) {
    if (isLoading) return;
    isLoading = true;
    const refresh = $('#refresh');
    refresh.classList.add('loading');
    if (!quiet) setSourceStatus('ЗАВАНТАЖЕННЯ ОФІЦІЙНИХ ДАНИХ…');
    try {
      const response = await fetch('./public-data/schedule.json?ts=' + Date.now(), { cache: 'no-store' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.json();
      const queues = asList(data.queues);
      const series = asList(data.time_series);
      const active = activeRecords(data);
      if (!queues.length || series.length < 48 || !active.length) throw new Error('Офіційна відповідь неповна');
      const previous = readJSON(SNAPSHOT_PREFIX + prefs.queueName, null);
      scheduleData = data;
      timeSeries = series.slice().sort((a, b) => formatTime(a.start).localeCompare(formatTime(b.start)));
      dayStore = new Map();
      registerDays(data, true);
      populateQueueSelects();
      await loadRecentHistory();
      // Latest data takes precedence over older archived copies.
      registerDays(scheduleData, true);
      const nextSnapshot = currentSnapshot();
      const changes = compareSnapshots(previous, nextSnapshot);
      if (previous) showChanges(changes);
      writeJSON(SNAPSHOT_PREFIX + prefs.queueName, nextSnapshot);
      lastFetch = Date.now();
      const stamp = data.fetched_at ? new Date(data.fetched_at) : new Date();
      const stampText = Number.isNaN(stamp.getTime()) ? '' : stamp.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });
      setSourceStatus('ОФІЦІЙНІ ДАНІ', 'good');
      $('#updatedAt').textContent = stampText ? 'оновлено о ' + stampText : '';
      renderAll();
      updateAppBadge();
      processReminders();
    } catch (error) {
      console.error('Помилка завантаження графіка:', error);
      setSourceStatus('НЕ ВДАЛОСЯ ОНОВИТИ ДАНІ', 'bad');
      if (!scheduleData) {
        $('#updatedAt').textContent = 'Перевір з’єднання';
        renderAll();
      } else {
        showToast('Не вдалося оновити графік. Показую останні завантажені дані.');
      }
    } finally {
      isLoading = false;
      refresh.classList.remove('loading');
    }
  }

  function updateNotificationStatus() {
    const button = $('#notifyBtn');
    const status = $('#notifyStatus');
    if (notificationPermission === 'granted') {
      button.textContent = 'Сповіщення дозволені';
      status.textContent = 'Дозволені';
      status.classList.add('allowed');
    } else if (notificationPermission === 'denied') {
      button.textContent = 'Дозвіл вимкнено в налаштуваннях iPhone';
      status.textContent = 'Заблоковані';
      status.classList.remove('allowed');
    } else if (notificationPermission === 'unsupported') {
      button.textContent = 'Сповіщення недоступні в цьому браузері';
      status.textContent = 'Недоступні';
      status.classList.remove('allowed');
    } else {
      button.textContent = 'Увімкнути сповіщення';
      status.textContent = 'Не ввімкнені';
      status.classList.remove('allowed');
    }
  }
  function pushPreferences() {
    return {
      queueName: prefs.queueName,
      notifyOutage: !!prefs.notifyOutage,
      notifyRestore: !!prefs.notifyRestore,
      notifyChanges: !!prefs.notifyChanges,
      reminderMinutes: prefs.reminderMinutes.filter(value => [5, 15, 30].includes(Number(value))).map(Number)
    };
  }
  function updatePushUI() {
    const button = $('#pushBtn');
    const status = $('#pushStatus');
    const info = $('#pushInfoText');
    if (!button || !status || !info) return;
    if (!PUSH_API_URL) {
      button.disabled = true;
      button.textContent = 'Сервер Push ще не підключений';
      status.textContent = 'Не налаштовано';
      status.classList.remove('allowed');
      info.textContent = 'Сервер Push підготовлено в проєкті, але його ще потрібно розгорнути в Cloudflare та вказати адресу сервера. До цього фонові сповіщення не надсилатимуться.';
      return;
    }
    if (!pushServerConfig?.enabled) {
      button.disabled = true;
      button.textContent = 'Сервер Push недоступний';
      status.textContent = 'Недоступний';
      status.classList.remove('allowed');
      info.textContent = 'Не вдалося підтвердити сервер Push. Локальні сповіщення залишаються доступними, якщо застосунок відкритий.';
      return;
    }
    const supported = !!(serviceWorkerRegistration?.pushManager && 'Notification' in window);
    button.disabled = !supported;
    button.textContent = pushSubscription ? 'Вимкнути фонові Push' : 'Підключити фонові Push';
    status.textContent = pushSubscription ? 'Підключені' : (supported ? 'Готові до підключення' : 'Не підтримуються');
    status.classList.toggle('allowed', !!pushSubscription);
    info.textContent = pushSubscription
      ? 'Цей пристрій зареєстрований для отримання сповіщень після закриття застосунку. Налаштування черги й типів повідомлень синхронізуються автоматично.'
      : 'Після підключення сервер надсилатиме сповіщення про зміни графіка та вибрані нагадування. На iPhone застосунок має бути доданий на початковий екран.';
  }
  async function pushRequest(path, method = 'GET', body = null) {
    const response = await fetch(PUSH_API_URL + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store'
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Помилка сервера Push: ' + response.status);
    return data;
  }
  async function syncPushPreferences() {
    if (!PUSH_API_URL || !pushSubscription || !pushServerConfig?.enabled) return;
    try {
      await pushRequest('/subscribe', 'POST', {
        subscription: pushSubscription.toJSON(),
        preferences: pushPreferences()
      });
    } catch (error) {
      console.warn('Не вдалося оновити налаштування Push:', error);
    }
  }
  async function setupPushStatus() {
    if (!PUSH_API_URL) {
      updatePushUI();
      return;
    }
    try {
      const config = await pushRequest('/config');
      pushServerConfig = config;
      if (config.enabled && typeof config.publicKey === 'string' && config.publicKey.length > 40 && serviceWorkerRegistration?.pushManager) {
        pushSubscription = await serviceWorkerRegistration.pushManager.getSubscription();
        if (pushSubscription) await syncPushPreferences();
      } else if (config.enabled) {
        pushServerConfig = { enabled: false };
      }
    } catch (error) {
      console.warn('Сервер Push поки недоступний:', error);
      pushServerConfig = { enabled: false };
    }
    updatePushUI();
  }
  async function togglePushSubscription() {
    if (!PUSH_API_URL || !pushServerConfig?.enabled || !serviceWorkerRegistration?.pushManager) return;
    try {
      if (pushSubscription) {
        await pushRequest('/subscribe', 'DELETE', { endpoint: pushSubscription.endpoint });
        await pushSubscription.unsubscribe();
        pushSubscription = null;
        updatePushUI();
        showToast('Фонові Push-повідомлення вимкнено для цього пристрою.');
        return;
      }
      if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !isInstalledPWA()) {
        showToast('На iPhone спочатку додай застосунок на початковий екран і відкрий його з іконки.');
        return;
      }
      if (!('Notification' in window) || !('PushManager' in window)) {
        showToast('Цей браузер не підтримує Web Push.');
        return;
      }
      const permission = await Notification.requestPermission();
      notificationPermission = permission;
      updateNotificationStatus();
      if (permission !== 'granted') {
        showToast('Дозвіл на сповіщення не надано.');
        return;
      }
      const registration = serviceWorkerRegistration;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToBytes(pushServerConfig.publicKey)
      });
      try {
        await pushRequest('/subscribe', 'POST', {
          subscription: subscription.toJSON(),
          preferences: pushPreferences()
        });
      } catch (error) {
        await subscription.unsubscribe().catch(() => {});
        throw error;
      }
      pushSubscription = subscription;
      updatePushUI();
      await sendNotification('Push-повідомлення підключено', 'Цей пристрій готовий отримувати фонові сповіщення.', 'moie-push-connected');
      showToast('Фонові Push-повідомлення підключено.');
    } catch (error) {
      console.error('Помилка підключення Push:', error);
      showToast(error.message || 'Не вдалося підключити Push-повідомлення.');
      updatePushUI();
    }
  }
  async function sendNotification(title, body, tag) {
    if (notificationPermission !== 'granted') return;
    const options = { body, tag, icon: './icon.svg', badge: './icon.svg', data: { url: APP_URL }, renotify: false };
    try {
      if ('serviceWorker' in navigator) {
        const registration = serviceWorkerRegistration || await navigator.serviceWorker.ready;
        await registration.showNotification(title, options);
      } else if ('Notification' in window) {
        new Notification(title, options);
      }
    } catch (error) {
      console.warn('Не вдалося показати сповіщення:', error);
    }
  }
  async function enableNotifications() {
    if (!('Notification' in window)) {
      showToast('Цей браузер не підтримує сповіщення. На iPhone додай сайт на початковий екран і відкрий його звідти.');
      return;
    }
    if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !isInstalledPWA()) {
      showToast('Спочатку додай «Моє світло» на початковий екран iPhone та відкрий його з іконки.');
      return;
    }
    try {
      notificationPermission = await Notification.requestPermission();
      updateNotificationStatus();
      if (notificationPermission === 'granted') {
        await sendNotification('Сповіщення увімкнено', 'Нагадування для черги ' + prefs.queueName + ' налаштовані.', 'moie-notification-test');
        showToast('Дозвіл на сповіщення надано.');
      } else {
        showToast('Дозвіл на сповіщення не надано.');
      }
    } catch {
      showToast('Не вдалося запросити дозвіл на сповіщення.');
    }
  }

  function getReminderEvents() {
    const events = [];
    [todayKey(), tomorrowKey()].forEach(key => {
      const slots = getSlotsForDay(findDay(key));
      if (!slots.length) return;
      const runs = getRuns(slots);
      runs.forEach((run, index) => {
        if (index === 0) return;
        const previousState = runs[index - 1].state;
        if (run.state === previousState) return;
        const from = category(previousState);
        const to = category(run.state);
        let kind = null;
        if (to === 'off' || to === 'maybe') kind = 'outage';
        else if (to === 'light' && (from === 'off' || from === 'maybe' || from === 'switch')) kind = 'restore';
        if (!kind) return;
        events.push({ key, run, kind, target: timeAt(key, run.startMin) });
      });
    });
    return events;
  }
  function processReminders() {
    if (notificationPermission !== 'granted' || !prefs.reminderMinutes.length || pushSubscription) return;
    const sent = readJSON(REMINDERS_KEY, []);
    const sentSet = new Set(Array.isArray(sent) ? sent : []);
    const now = Date.now();
    for (const event of getReminderEvents()) {
      if (event.kind === 'outage' && !prefs.notifyOutage) continue;
      if (event.kind === 'restore' && !prefs.notifyRestore) continue;
      for (const lead of prefs.reminderMinutes) {
        const reminderAt = event.target.getTime() - lead * 60000;
        if (now < reminderAt || now >= reminderAt + 90000) continue;
        const key = prefs.queueName + '|' + event.key + '|' + event.run.start + '|' + event.run.state + '|' + lead;
        if (sentSet.has(key)) continue;
        sentSet.add(key);
        const title = event.kind === 'outage' ? 'Наближається відключення' : 'Наближається заживлення';
        sendNotification(title, 'Черга ' + prefs.queueName + ': о ' + event.run.start + ' — ' + stateText(event.run.state) + '. Через ' + lead + ' хв.', 'reminder-' + btoa(unescape(encodeURIComponent(key))).slice(0, 55));
      }
    }
    writeJSON(REMINDERS_KEY, [...sentSet].slice(-120));
  }
  async function updateAppBadge() {
    if (!('setAppBadge' in navigator) && !('clearAppBadge' in navigator)) return;
    const slots = getSlotsForDay(findDay(todayKey()));
    if (!slots.length) return;
    const nowIndex = Math.floor((new Date().getHours() * 60 + new Date().getMinutes()) / 30);
    const remaining = getRuns(slots).filter(run => run.endMin > nowIndex * 30 && (run.state === 'OFF' || run.state === 'SURE_OFF')).length;
    try {
      if (remaining && navigator.setAppBadge) await navigator.setAppBadge(remaining);
      else if (navigator.clearAppBadge) await navigator.clearAppBadge();
    } catch {}
  }

  function bindEvents() {
    $$('.tab').forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
    $$('[data-open-view]').forEach(button => button.addEventListener('click', () => {
      if (button.dataset.dayOffset === '1') selectedDate = tomorrowKey();
      else if (button.dataset.openView === 'schedule') selectedDate = todayKey();
      setView(button.dataset.openView);
    }));
    ['#homeQueue', '#scheduleQueue', '#statsQueue', '#settingsQueue'].forEach(selector => {
      $(selector).addEventListener('change', event => setQueue(event.target.value));
    });
    $('#refresh').addEventListener('click', () => loadSchedule());
    $('#prev').addEventListener('click', () => { selectedDate = shiftDate(selectedDate, -1); renderSchedule(); });
    $('#nextDay').addEventListener('click', () => { selectedDate = shiftDate(selectedDate, 1); renderSchedule(); });
    $('#today').addEventListener('click', () => { selectedDate = todayKey(); renderSchedule(); });
    $('#date').addEventListener('change', event => {
      if (!event.target.value) return;
      selectedDate = event.target.value;
      loadHistoryFor(selectedDate).then(renderSchedule);
      renderSchedule();
    });
    $('#themeSelect').addEventListener('change', event => {
      prefs.theme = event.target.value; savePrefs(); applyTheme();
    });
    $('#refreshSelect').addEventListener('change', event => {
      const value = Number(event.target.value);
      prefs.refreshMinutes = [3, 5, 10].includes(value) ? value : 5;
      savePrefs();
      clearInterval(refreshTimer);
      refreshTimer = setInterval(() => loadSchedule({ quiet: true }), prefs.refreshMinutes * 60000);
      showToast('Інтервал перевірки змінено.');
    });
    ['notifyOutage', 'notifyRestore', 'notifyChanges'].forEach(id => {
      $('#' + id).addEventListener('change', event => {
        prefs[id] = event.target.checked;
        savePrefs();
        syncPushPreferences();
      });
    });
    $$('.reminder-minute').forEach(input => input.addEventListener('change', () => {
      prefs.reminderMinutes = $$('.reminder-minute:checked').map(item => Number(item.value)).sort((a, b) => a - b);
      savePrefs();
      syncPushPreferences();
    }));
    $('#notifyBtn').addEventListener('click', enableNotifications);
    $('#pushBtn').addEventListener('click', togglePushSubscription);
    $('#shareBtn').addEventListener('click', shareApp);
    $('#shareInstall').addEventListener('click', shareApp);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        if (Date.now() - lastFetch > 60000) loadSchedule({ quiet: true });
        processReminders();
      }
    });
    window.addEventListener('online', () => loadSchedule({ quiet: true }));
  }
  async function shareApp() {
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Моє світло 2.2', text: 'Графік електропостачання Миколаївобленерго, черга ' + prefs.queueName, url: APP_URL });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(APP_URL);
        showToast('Адресу сайту скопійовано.');
      } else {
        showToast(APP_URL, 6000);
      }
    } catch (error) {
      if (error?.name !== 'AbortError') showToast('Не вдалося відкрити меню поширення.');
    }
  }

  async function startServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
      serviceWorkerRegistration = await navigator.serviceWorker.register('./sw.js');
      await navigator.serviceWorker.ready;
      await setupPushStatus();
    } catch (error) {
      console.warn('Service Worker недоступний:', error);
    }
  }
  function init() {
    applyTheme();
    bindEvents();
    syncSettingsUI();
    setView('home');
    startServiceWorker();
    loadSchedule();
    refreshTimer = setInterval(() => loadSchedule({ quiet: true }), prefs.refreshMinutes * 60000);
    reminderTimer = setInterval(processReminders, 10000);
    setInterval(() => {
      if (scheduleData) {
        renderHome();
        if ($('#view-schedule').classList.contains('active') && selectedDate === todayKey()) renderSchedule();
      }
    }, 1000);
    if (window.matchMedia) {
      const media = window.matchMedia('(prefers-color-scheme: light)');
      media.addEventListener?.('change', () => { if (prefs.theme === 'system') applyTheme(); });
    }
  }
  init();
})();
