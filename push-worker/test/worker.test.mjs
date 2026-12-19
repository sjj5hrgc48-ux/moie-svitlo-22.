import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { buildNotification, runScheduledAlerts } from '../src/index.js';
import { buildQueueTimeline, fingerprintText } from '../src/schedule.js';

const origin = 'https://sjj5hrgc48-ux.github.io';

test('health reports missing VAPID setup without exposing key material', async () => {
  const response = await worker.fetch(new Request('https://worker.test/health', { headers: { Origin: origin } }), {
    APP_ORIGIN: origin,
    SUBSCRIPTIONS: {}
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  const data = await response.json();
  assert.equal(data.pushReady, false);
  assert.equal(JSON.stringify(data).includes('PRIVATE_KEY'), false);
});

test('config only returns a public key when the Worker is fully configured', async () => {
  const response = await worker.fetch(new Request('https://worker.test/config', { headers: { Origin: origin } }), {
    APP_ORIGIN: origin,
    SUBSCRIPTIONS: {},
    VAPID_PUBLIC_KEY: 'PUBLIC-KEY',
    VAPID_PRIVATE_KEY: 'PRIVATE-KEY'
  });
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  const data = await response.json();
  assert.equal(data.enabled, true);
  assert.equal(data.publicKey, 'PUBLIC-KEY');
});

test('subscription writes reject requests from other origins', async () => {
  const response = await worker.fetch(new Request('https://worker.test/subscribe', {
    method: 'POST',
    headers: { Origin: 'https://malicious.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  }), {
    APP_ORIGIN: origin,
    SUBSCRIPTIONS: { async get() { return null; }, async put() {} }
  });
  assert.equal(response.status, 403);
});

const scheduledFixture = {
  queues: [{ id: 17, name: '2.2' }],
  time_series: [
    { id: 1, start: '00:00:00', end: '00:30:00' },
    { id: 2, start: '00:30:00', end: '01:00:00' },
    { id: 3, start: '01:00:00', end: '01:30:00' },
    { id: 4, start: '01:30:00', end: '02:00:00' }
  ],
  active: [{
    from: '2099-01-01T00:00:00.000000Z',
    to: '2099-01-01T23:59:00.000000Z',
    series: [{ outage_queue_id: 17, time_series_id: 2, type: 'OFF' }]
  }]
};

async function fingerprintOf(data) {
  const bytes = new TextEncoder().encode(fingerprintText(buildQueueTimeline(data, '2.2')));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function makeKv(record) {
  const state = { record: structuredClone(record), writes: 0, deletes: 0 };
  return {
    state,
    async list() { return { keys: [{ name: 'sub:test' }], list_complete: true }; },
    async get() { return structuredClone(state.record); },
    async put(key, value) { state.record = JSON.parse(value); state.writes += 1; },
    async delete() { state.record = null; state.deletes += 1; }
  };
}

test('scheduled checks do not write KV on every minute when the schedule is unchanged', async () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(scheduledFixture), { status: 200 });
  try {
    const fingerprint = await fingerprintOf(scheduledFixture);
    const kv = makeKv({
      subscription: { endpoint: 'https://push.example/subscription', keys: { p256dh: 'x', auth: 'y' } },
      preferences: { queueName: '2.2', notifyChanges: false, notifyOutage: false, notifyRestore: false, reminderMinutes: [] },
      lastFingerprint: fingerprint,
      sentReminders: []
    });
    await runScheduledAlerts({ SUBSCRIPTIONS: kv, SCHEDULE_URL: 'https://schedule.example/data', VAPID_PUBLIC_KEY: 'public', VAPID_PRIVATE_KEY: 'private' });
    assert.equal(kv.state.writes, 0);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('first scheduled check stores its baseline fingerprint exactly once', async () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(scheduledFixture), { status: 200 });
  try {
    const kv = makeKv({
      subscription: { endpoint: 'https://push.example/subscription', keys: { p256dh: 'x', auth: 'y' } },
      preferences: { queueName: '2.2', notifyChanges: false, notifyOutage: false, notifyRestore: false, reminderMinutes: [] },
      lastFingerprint: null,
      sentReminders: []
    });
    await runScheduledAlerts({ SUBSCRIPTIONS: kv, SCHEDULE_URL: 'https://schedule.example/data', VAPID_PUBLIC_KEY: 'public', VAPID_PRIVATE_KEY: 'private' });
    assert.equal(kv.state.writes, 1);
    assert.ok(kv.state.record.lastFingerprint);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('each selected reminder lead gets a clear message and a distinct notification tag', () => {
  const event = {
    kind: 'outage',
    startMs: Date.parse('2099-01-01T10:00:00.000Z'),
    state: 'OFF'
  };
  const early = buildNotification(event, '2.2', 15);
  const near = buildNotification(event, '2.2', 5);
  assert.match(early.body, /Через 15 хв/);
  assert.match(near.body, /Через 5 хв/);
  assert.notEqual(early.tag, near.tag);
});
