import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQueueTimeline, category, fingerprintText, transitionEvents } from '../src/schedule.js';

const fixture = {
  queues: [{ id: 17, name: '2.2' }, { id: 18, name: '3.1' }],
  time_series: [
    { id: 1, start: '00:00:00', end: '00:30:00' },
    { id: 2, start: '00:30:00', end: '01:00:00' },
    { id: 3, start: '01:00:00', end: '01:30:00' },
    { id: 4, start: '01:30:00', end: '02:00:00' }
  ],
  active: [{
    from: '2026-12-18T22:00:00.000000Z',
    to: '2026-12-19T21:59:00.000000Z',
    series: [
      { outage_queue_id: 17, time_series_id: 2, type: 'OFF', updated_at: '2026-12-19T12:00:00Z' },
      { outage_queue_id: 17, time_series_id: 3, type: 'POSSIBLE_OUTAGE', updated_at: '2026-12-19T12:00:00Z' },
      { outage_queue_id: 17, time_series_id: 4, type: 'ENABLE', updated_at: '2026-12-19T12:00:00Z' },
      { outage_queue_id: 18, time_series_id: 1, type: 'OFF', updated_at: '2026-12-19T12:00:00Z' }
    ]
  }]
};

test('timeline maps queue ids to half-hourly states and defaults omitted records to ENABLE', () => {
  const slots = buildQueueTimeline(fixture, '2.2');
  assert.equal(slots.length, 4);
  assert.deepEqual(slots.map(slot => slot.state), ['ENABLE', 'OFF', 'POSSIBLE_OUTAGE', 'ENABLE']);
  assert.equal(slots[0].start, '00:00');
  assert.equal(slots[1].startMs - slots[0].startMs, 30 * 60 * 1000);
});

test('queue isolation prevents other queues from affecting the chosen schedule', () => {
  const slots = buildQueueTimeline(fixture, '3.1');
  assert.deepEqual(slots.map(slot => slot.state), ['OFF', 'ENABLE', 'ENABLE', 'ENABLE']);
  assert.deepEqual(buildQueueTimeline(fixture, '9.9'), []);
});

test('categories and transition reminders align with the PWA semantics', () => {
  assert.equal(category('OFF'), 'off');
  assert.equal(category('POSSIBLE_OUTAGE'), 'maybe');
  const events = transitionEvents(buildQueueTimeline(fixture, '2.2'));
  assert.deepEqual(events.map(event => event.kind), ['outage', 'outage', 'restore']);
  assert.equal(events[0].start, '00:30');
  assert.equal(events[2].start, '01:30');
});

test('fingerprint is stable for equivalent ordered time slots and changes when a state changes', () => {
  const first = buildQueueTimeline(fixture, '2.2');
  const textA = fingerprintText(first);
  const changed = structuredClone(fixture);
  changed.active[0].series[0].type = 'ENABLE';
  const textB = fingerprintText(buildQueueTimeline(changed, '2.2'));
  assert.notEqual(textA, textB);
});
