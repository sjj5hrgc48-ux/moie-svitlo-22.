const SLOT_MS = 30 * 60 * 1000;

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.items)) return value.items;
  return [];
}

function parseMinutes(value) {
  const match = /^(\\d{1,2}):(\\d{2})/.exec(String(value || ''));
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function category(state) {
  if (state === 'ENABLE') return 'light';
  if (state === 'OFF' || state === 'SURE_OFF') return 'off';
  if (state === 'PROBABLY_OFF' || state === 'POSSIBLE_OUTAGE') return 'maybe';
  if (state === 'SWITCH' || state === 'SWITCHING') return 'switch';
  return 'unknown';
}

export function stateLabel(state) {
  const labels = {
    ENABLE: 'Є світло',
    OFF: 'Додаткове відключення',
    SURE_OFF: 'Прогнозоване відключення',
    PROBABLY_OFF: 'Ймовірне відключення',
    POSSIBLE_OUTAGE: 'Можливе відключення',
    SWITCH: 'Перемикання',
    SWITCHING: 'Перемикання'
  };
  return labels[state] || 'Немає даних';
}

export function buildQueueTimeline(data, queueName) {
  const queues = asArray(data?.queues);
  const timeSeries = asArray(data?.time_series)
    .map(item => ({ ...item, startMinutes: parseMinutes(item.start), endMinutes: parseMinutes(item.end) }))
    .filter(item => item.startMinutes !== null)
    .sort((a, b) => a.startMinutes - b.startMinutes);
  const active = asArray(data?.active);
  const queue = queues.find(item => String(item.name).trim() === String(queueName).trim());
  if (!queue || !timeSeries.length || !active.length) return [];

  const slots = [];
  for (const day of active) {
    const base = Date.parse(day?.from || '');
    if (!Number.isFinite(base)) continue;
    const stateByTime = new Map();
    for (const item of asArray(day.series)) {
      if (Number(item.outage_queue_id) !== Number(queue.id)) continue;
      const id = Number(item.time_series_id);
      if (!Number.isFinite(id)) continue;
      const previous = stateByTime.get(id);
      if (!previous || String(item.updated_at || '') >= String(previous.updated_at || '')) {
        stateByTime.set(id, item);
      }
    }

    for (const interval of timeSeries) {
      const record = stateByTime.get(Number(interval.id));
      const startMs = base + interval.startMinutes * 60 * 1000;
      const durationMinutes = interval.endMinutes === null
        ? 30
        : (interval.endMinutes - interval.startMinutes + 1440) % 1440 || 30;
      slots.push({
        startMs,
        endMs: startMs + durationMinutes * 60 * 1000,
        state: record?.type || 'ENABLE',
        start: String(interval.start).slice(0, 5),
        end: String(interval.end || '').slice(0, 5)
      });
    }
  }
  return slots.sort((a, b) => a.startMs - b.startMs);
}

export function fingerprintText(slots) {
  return slots.map(slot => String(slot.startMs) + ':' + String(slot.state)).join('|');
}

export function transitionEvents(slots) {
  const events = [];
  for (let index = 1; index < slots.length; index += 1) {
    const previous = slots[index - 1];
    const current = slots[index];
    if (current.startMs - previous.endMs > 60 * 1000) continue;
    const from = category(previous.state);
    const to = category(current.state);
    if (from === to) continue;

    let kind = null;
    if (to === 'off' || to === 'maybe') kind = 'outage';
    else if (to === 'light' && (from === 'off' || from === 'maybe' || from === 'switch')) kind = 'restore';
    if (!kind) continue;

    events.push({
      kind,
      startMs: current.startMs,
      start: current.start,
      state: current.state,
      fromState: previous.state
    });
  }
  return events;
}

export const SLOT_DURATION_MS = SLOT_MS;
