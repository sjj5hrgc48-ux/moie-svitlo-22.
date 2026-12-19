import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';

const origin = 'https://sjj5hrgc48-ux.github.io';

test('health reports missing VAPID setup without exposing key material', async () => {
  const response = await worker.fetch(new Request('https://worker.test/health'), {
    APP_ORIGIN: origin,
    SUBSCRIPTIONS: {}
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.pushReady, false);
  assert.equal(JSON.stringify(data).includes('PRIVATE_KEY'), false);
});

test('config only returns a public key when the Worker is fully configured', async () => {
  const response = await worker.fetch(new Request('https://worker.test/config'), {
    APP_ORIGIN: origin,
    SUBSCRIPTIONS: {},
    VAPID_PUBLIC_KEY: 'PUBLIC-KEY',
    VAPID_PRIVATE_KEY: 'PRIVATE-KEY'
  });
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
