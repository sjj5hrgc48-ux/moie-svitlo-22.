import { buildPushPayload } from '@block65/webcrypto-web-push';
import { buildQueueTimeline, fingerprintText, stateLabel, transitionEvents } from './schedule.js';

const SUBSCRIPTION_PREFIX = 'sub:';
const SUBSCRIPTION_TTL_SECONDS = 60 * 60 * 24 * 120;
const RATE_LIMIT_PER_MINUTE = 20;
const VALID_QUEUE = /^[1-6]\.[1-2]$/;

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const headers = new Headers({
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400'
  });
  if (origin && origin === (env.APP_ORIGIN || 'https://sjj5hrgc48-ux.github.io')) {
    headers.set('Access-Control-Allow-Origin', origin);
  }
  return headers;
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function parsePreferences(value) {
  const input = value && typeof value === 'object' ? value : {};
  const queueName = String(input.queueName || '2.2').trim();
  if (!VALID_QUEUE.test(queueName)) throw new Error('Некоректна назва черги.');
  const allowedReminderMinutes = [5, 15, 30];
  const reminderMinutes = Array.isArray(input.reminderMinutes)
    ? [...new Set(input.reminderMinutes.map(Number).filter(item => allowedReminderMinutes.includes(item)))].sort((a, b) => a - b)
    : [15];
  return {
    queueName,
    notifyOutage: input.notifyOutage !== false,
    notifyRestore: input.notifyRestore !== false,
    notifyChanges: input.notifyChanges !== false,
    reminderMinutes
  };
}

function validateSubscription(value) {
  const sub = value && typeof value === 'object' ? value : {};
  let endpoint;
  try { endpoint = new URL(String(sub.endpoint || '')); }
  catch { throw new Error('Push-підписка має некоректну адресу.'); }
  if (endpoint.protocol !== 'https:') throw new Error('Push endpoint повинен використовувати HTTPS.');
  const keys = sub.keys && typeof sub.keys === 'object' ? sub.keys : {};
  if (typeof keys.p256dh !== 'string' || keys.p256dh.length < 40 || keys.p256dh.length > 256 ||
      typeof keys.auth !== 'string' || keys.auth.length < 16 || keys.auth.length > 128) {
    throw new Error('Push-підписка не містить коректних ключів шифрування.');
  }
  return {
    endpoint: endpoint.toString(),
    expirationTime: sub.expirationTime ?? null,
    keys: { p256dh: keys.p256dh, auth: keys.auth }
  };
}

async function enforceRateLimit(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const bucket = Math.floor(Date.now() / 60000);
  const key = 'rate:' + await sha256Hex(ip + ':' + bucket);
  const count = Number(await env.SUBSCRIPTIONS.get(key) || 0);
  if (count >= RATE_LIMIT_PER_MINUTE) return false;
  await env.SUBSCRIPTIONS.put(key, String(count + 1), { expirationTtl: 120 });
  return true;
}

function vapidConfig(env) {
  return {
    subject: env.VAPID_SUBJECT || env.APP_ORIGIN || 'https://sjj5hrgc48-ux.github.io',
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY
  };
}

async function sendPush(env, subscription, notification) {
  const vapid = vapidConfig(env);
  if (!vapid.publicKey || !vapid.privateKey) return { sent: false, gone: false, status: 503 };
  try {
    const init = await buildPushPayload({
      data: JSON.stringify(notification),
      options: { ttl: 3600 }
    }, subscription, vapid);
    const response = await fetch(subscription.endpoint, init);
    if (response.status === 404 || response.status === 410) return { sent: false, gone: true, status: response.status };
    return { sent: response.ok, gone: false, status: response.status };
  } catch (error) {
    console.error('Web Push delivery failed:', error?.message || String(error));
    return { sent: false, gone: false, status: 0 };
  }
}

async function loadSchedule(env) {
  const response = await fetch(env.SCHEDULE_URL, {
    headers: { Accept: 'application/json', 'User-Agent': 'MoieSvitlo-Push/1.0' },
    cf: { cacheTtl: 0, cacheEverything: false }
  });
  if (!response.ok) throw new Error('Schedule fetch returned HTTP ' + response.status);
  const data = await response.json();
  if (!Array.isArray(data.queues) || !Array.isArray(data.time_series) || !Array.isArray(data.active)) {
    throw new Error('Schedule JSON has an unexpected structure.');
  }
  return data;
}

export function buildNotification(event, queueName, leadMinutes) {
  const date = new Date(event.startMs).toLocaleString('uk-UA', {
    timeZone: 'Europe/Kyiv',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
  const outage = event.kind === 'outage';
  return {
    title: outage ? 'Наближається відключення' : 'Наближається заживлення',
    body: (Number.isFinite(Number(leadMinutes)) ? 'Через ' + Number(leadMinutes) + ' хв. — ' : '') + 'черга ' + queueName + ': ' + date + ' — ' + stateLabel(event.state) + '.',
    tag: 'moie-' + event.kind + '-' + queueName + '-' + event.startMs + (Number.isFinite(Number(leadMinutes)) ? '-' + Number(leadMinutes) : ''),
    url: './'
  };
}

async function handleSubscribe(request, env) {
  if (request.headers.get('Origin') !== (env.APP_ORIGIN || 'https://sjj5hrgc48-ux.github.io')) {
    return json({ error: 'Запит відхилено: недозволене джерело.' }, 403);
  }
  if (!env.SUBSCRIPTIONS) return json({ error: 'Сховище підписок не налаштовано.' }, 503);
  if (!await enforceRateLimit(request, env)) return json({ error: 'Забагато запитів. Спробуйте пізніше.' }, 429);
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > 12000) return json({ error: 'Завеликий запит.' }, 413);

  let body;
  try { body = await request.json(); }
  catch { return json({ error: 'Некоректний JSON.' }, 400); }

  let subscription;
  let preferences;
  try {
    subscription = validateSubscription(body.subscription);
    preferences = parsePreferences(body.preferences);
  } catch (error) {
    return json({ error: error.message || 'Некоректні дані підписки.' }, 400);
  }

  const key = SUBSCRIPTION_PREFIX + await sha256Hex(subscription.endpoint);
  let existing = await env.SUBSCRIPTIONS.get(key, 'json');
  if (!existing) {
    existing = { lastFingerprint: null, sentReminders: [] };
  }
  const record = {
    subscription,
    preferences,
    lastFingerprint: existing.lastFingerprint || null,
    sentReminders: Array.isArray(existing.sentReminders) ? existing.sentReminders.slice(-100) : [],
    updatedAt: new Date().toISOString()
  };
  await env.SUBSCRIPTIONS.put(key, JSON.stringify(record), { expirationTtl: SUBSCRIPTION_TTL_SECONDS });
  return json({ ok: true, enabled: true });
}

async function handleUnsubscribe(request, env) {
  if (request.headers.get('Origin') !== (env.APP_ORIGIN || 'https://sjj5hrgc48-ux.github.io')) {
    return json({ error: 'Запит відхилено: недозволене джерело.' }, 403);
  }
  if (!env.SUBSCRIPTIONS) return json({ error: 'Сховище підписок не налаштовано.' }, 503);
  if (!await enforceRateLimit(request, env)) return json({ error: 'Забагато запитів. Спробуйте пізніше.' }, 429);
  let body;
  try { body = await request.json(); }
  catch { return json({ error: 'Некоректний JSON.' }, 400); }
  let endpoint;
  try {
    endpoint = new URL(String(body.endpoint || ''));
    if (endpoint.protocol !== 'https:') throw new Error();
  } catch {
    return json({ error: 'Некоректний push endpoint.' }, 400);
  }
  const key = SUBSCRIPTION_PREFIX + await sha256Hex(endpoint.toString());
  await env.SUBSCRIPTIONS.delete(key);
  return json({ ok: true });
}

async function handleRequest(request, env) {
  const headers = corsHeaders(request, env);
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (request.method === 'OPTIONS') {
    if (request.headers.get('Origin') !== (env.APP_ORIGIN || 'https://sjj5hrgc48-ux.github.io')) {
      return json({ error: 'Недозволене джерело.' }, 403);
    }
    return new Response(null, { status: 204, headers });
  }
  if (path === '/health' && request.method === 'GET') {
    const ready = !!(env.SUBSCRIPTIONS && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
    return withHeaders(json({ ok: true, pushReady: ready, storageReady: !!env.SUBSCRIPTIONS }), headers);
  }
  if (path === '/config' && request.method === 'GET') {
    const enabled = !!(env.SUBSCRIPTIONS && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
    return withHeaders(json({ enabled, publicKey: enabled ? env.VAPID_PUBLIC_KEY : null }), headers);
  }
  if (path === '/subscribe' && request.method === 'POST') {
    return withHeaders(await handleSubscribe(request, env), headers);
  }
  if (path === '/subscribe' && request.method === 'DELETE') {
    return withHeaders(await handleUnsubscribe(request, env), headers);
  }
  return withHeaders(json({ error: 'Not found' }, 404), headers);
}

function withHeaders(response, extraHeaders) {
  const headers = new Headers(response.headers);
  for (const [key, value] of extraHeaders.entries()) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

async function listSubscriptionKeys(kv) {
  const keys = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: SUBSCRIPTION_PREFIX, limit: 1000, cursor });
    keys.push(...page.keys.map(item => item.name));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return keys;
}

async function runScheduledAlerts(env) {
  if (!env.SUBSCRIPTIONS || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return;
  let schedule;
  try { schedule = await loadSchedule(env); }
  catch (error) {
    console.error('Could not read the official schedule:', error?.message || String(error));
    return;
  }

  const keys = await listSubscriptionKeys(env.SUBSCRIPTIONS);
  const now = Date.now();
  for (const key of keys) {
    const record = await env.SUBSCRIPTIONS.get(key, 'json');
    if (!record?.subscription?.endpoint || !record?.preferences?.queueName) continue;
    const queueName = record.preferences.queueName;
    const timeline = buildQueueTimeline(schedule, queueName);
    if (!timeline.length) continue;

    const fingerprint = await sha256Hex(fingerprintText(timeline));
    let lastFingerprint = record.lastFingerprint || null;
    let subscriptionGone = false;
    let shouldPersist = false;

    if (!lastFingerprint) {
      lastFingerprint = fingerprint;
      shouldPersist = true;
    } else if (lastFingerprint !== fingerprint) {
      if (record.preferences.notifyChanges !== false) {
        const result = await sendPush(env, record.subscription, {
          title: 'Графік черги ' + queueName + ' змінено',
          body: 'Оператор оновив опубліковані інтервали. Відкрий застосунок, щоб перевірити зміни.',
          tag: 'moie-schedule-' + queueName + '-' + fingerprint.slice(0, 18),
          url: './'
        });
        if (result.gone) {
          await env.SUBSCRIPTIONS.delete(key);
          subscriptionGone = true;
        } else if (result.sent) {
          lastFingerprint = fingerprint;
          shouldPersist = true;
        }
      } else {
        lastFingerprint = fingerprint;
        shouldPersist = true;
      }
    }
    if (subscriptionGone) continue;

    const sentReminders = new Set(Array.isArray(record.sentReminders) ? record.sentReminders : []);
    const events = transitionEvents(timeline);
    for (const event of events) {
      const enabled = event.kind === 'outage'
        ? record.preferences.notifyOutage !== false
        : record.preferences.notifyRestore !== false;
      if (!enabled) continue;
      for (const lead of record.preferences.reminderMinutes || []) {
        if (![5, 15, 30].includes(Number(lead))) continue;
        const reminderAt = event.startMs - Number(lead) * 60000;
        const dedupeKey = queueName + '|' + event.startMs + '|' + event.state + '|' + lead;
        if (now < reminderAt || now >= reminderAt + 180000 || sentReminders.has(dedupeKey)) continue;
        const result = await sendPush(env, record.subscription, buildNotification(event, queueName, Number(lead)));
        if (result.gone) {
          await env.SUBSCRIPTIONS.delete(key);
          subscriptionGone = true;
          break;
        }
        if (result.sent) {
          sentReminders.add(dedupeKey);
          shouldPersist = true;
        }
      }
      if (subscriptionGone) break;
    }
    if (subscriptionGone) continue;

    if (shouldPersist) {
      await env.SUBSCRIPTIONS.put(key, JSON.stringify({
        ...record,
        lastFingerprint,
        sentReminders: [...sentReminders].slice(-100),
        updatedAt: new Date().toISOString()
      }), { expirationTtl: SUBSCRIPTION_TTL_SECONDS });
    }
  }
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
  scheduled(controller, env, context) {
    context.waitUntil(runScheduledAlerts(env));
  }
};

export { runScheduledAlerts, handleRequest };
