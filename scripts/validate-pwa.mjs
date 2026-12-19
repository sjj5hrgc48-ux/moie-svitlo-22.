import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const read = file => fs.readFileSync(file, 'utf8');
const html = read('index.html');
const app = read('app.js');
const manifest = JSON.parse(read('manifest.webmanifest'));
const schedule = JSON.parse(read('public-data/schedule.json'));

assert.equal(manifest.display, 'standalone', 'PWA must open as a standalone app');
assert.ok(manifest.start_url && manifest.scope, 'PWA start URL and scope are required');
assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0, 'PWA icon is required');
for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join('.', icon.src)), 'Missing PWA icon: ' + icon.src);

const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
const duplicateIds = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]).filter((id, i, all) => all.indexOf(id) !== i);
assert.equal(duplicateIds.length, 0, 'Duplicate HTML ids: ' + duplicateIds.join(', '));

const requiredIds = [...app.matchAll(/\$\(['"]#([A-Za-z][\w-]*)['"]/g)].map(match => match[1]);
const missingIds = [...new Set(requiredIds)].filter(id => !ids.has(id));
assert.deepEqual(missingIds, [], 'app.js references missing HTML ids: ' + missingIds.join(', '));

assert.match(html, /style\.css\?v=9/, 'HTML must request the current stylesheet version');
assert.match(html, /app\.js\?v=9/, 'HTML must request the current script version');
assert.match(read('sw.js'), /moie-svitlo-v9/, 'Service worker cache must be versioned');
assert.ok(fs.existsSync('icon.svg'), 'App icon file is missing');
assert.match(html, /push-config\\.js/, 'Push API configuration script must be loaded');
assert.match(html, /id="pushBtn"/, 'Background Push control is missing');
const symbolIds = new Set([...html.matchAll(/<symbol id="([^"]+)"/g)].map(match => match[1]));
const usedIcons = [...html.matchAll(/<use href="#([^"]+)"/g)].map(match => match[1]);
const missingIcons = [...new Set(usedIcons)].filter(id => !symbolIds.has(id));
assert.deepEqual(missingIcons, [], 'Missing SVG symbols: ' + missingIcons.join(', '));
assert.ok(/\\.ui-icon\\{[^}]*width:20px[^}]*height:20px/.test(read('style.css')), 'SVG icons must have explicit baseline dimensions');
assert.ok(fs.existsSync('push-config.js'), 'Push API configuration file is missing');

assert.ok(Array.isArray(schedule.queues), 'Official queue list is missing');
assert.ok(schedule.queues.some(queue => String(queue.name).trim() === '2.2'), 'Default queue 2.2 is missing from schedule data');
assert.equal(schedule.time_series?.length, 48, 'Expected 48 half-hour intervals in official data');

console.log('PWA validation passed:', {
  htmlIds: ids.size,
  queueCount: schedule.queues.length,
  timeIntervals: schedule.time_series.length,
  archivedDaysExpected: 7
});
