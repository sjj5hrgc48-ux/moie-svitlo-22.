import fs from 'node:fs';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const html = fs.readFileSync('index.html', 'utf8');
const app = fs.readFileSync('app.js', 'utf8');
const fixture = JSON.parse(fs.readFileSync('public-data/schedule.json', 'utf8'));

const dom = new JSDOM(html, {
  url: 'https://example.test/moie-svitlo/',
  runScripts: 'outside-only',
  pretendToBeVisual: true
});
const w = dom.window;

let currentFixture = fixture;
w.fetch = async url => {
  if (String(url).includes('/history/')) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => currentFixture };
};
w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
w.scrollTo = () => {};
w.setInterval = () => 1;
w.clearInterval = () => {};
w.Notification = class Notification {
  static permission = 'default';
  static async requestPermission() { return 'granted'; }
  constructor(title, options) { this.title = title; this.options = options; }
};
const registration = { async showNotification() {} };
Object.defineProperty(w.navigator, 'serviceWorker', {
  configurable: true,
  value: { register: async () => registration, ready: Promise.resolve(registration) }
});

w.eval(app);
await new Promise(resolve => setTimeout(resolve, 40));

assert.equal(w.document.querySelectorAll('#rows tr').length, 48, 'Schedule view should render all 48 half-hour slots');
assert.equal(w.document.querySelectorAll('#homeQueue option').length, fixture.queues.length, 'All official queues should be selectable');
assert.equal(w.document.querySelectorAll('#weeklyStats .week-row').length, 7, 'Statistics should render a seven-day view');
assert.ok(w.document.querySelector('#current').textContent.length > 0, 'Dashboard must show a current status label');
assert.equal(w.document.querySelectorAll('#dial path').length, 48, 'Daily dial should render 48 segments');
const symbols = new Set([...w.document.querySelectorAll('.icon-library symbol')].map(item => item.id));
for (const use of w.document.querySelectorAll('.icon-library ~ main use, main use')) {
  const reference = use.getAttribute('href');
  assert.ok(reference?.startsWith('#') && symbols.has(reference.slice(1)), 'Every in-app SVG icon must resolve to an existing symbol');
}
assert.equal(w.document.querySelector('#pushBtn').disabled, true, 'Background Push must remain disabled until a server URL is configured');
assert.equal(w.document.querySelector('#statusSymbol .ui-icon').getAttribute('viewBox'), '0 0 24 24', 'Status icon must use the standard 24px SVG coordinate system');
assert.match(w.document.querySelector('#icon-bolt path').getAttribute('d'), /M14 2\.5 4\.5 13/, 'Bolt glyph must use the expanded visual area');

const changed = JSON.parse(JSON.stringify(fixture));
const changedRecord = changed.active[0].series.find(item => Number(item.outage_queue_id) === 17);
assert.ok(changedRecord, 'Fixture must contain queue 2.2 intervals');
changedRecord.type = changedRecord.type === 'OFF' ? 'ENABLE' : 'OFF';
currentFixture = changed;
w.document.querySelector('#refresh').click();
await new Promise(resolve => setTimeout(resolve, 40));
assert.equal(w.document.querySelector('#changeBanner').hidden, false, 'A changed official interval should be highlighted');

const queue = w.document.querySelector('#homeQueue');
queue.value = '1.1';
queue.dispatchEvent(new w.Event('change', { bubbles: true }));
assert.equal(w.document.querySelector('#settingsQueue').value, '1.1', 'Queue selection should sync across views');

w.document.querySelector('[data-view="settings"]').click();
assert.ok(w.document.querySelector('#view-settings').classList.contains('active'), 'Settings navigation should work');
w.document.querySelector('#themeSelect').value = 'light';
w.document.querySelector('#themeSelect').dispatchEvent(new w.Event('change', { bubbles: true }));
assert.equal(w.document.documentElement.getAttribute('data-theme'), 'light', 'Theme setting should apply');

dom.window.close();
console.log('PWA browser smoke test passed: dashboard, schedule, stats, queue switching, change detection, icon references and Push guard.');
