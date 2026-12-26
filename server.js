// Flight tracker server: serves the page, collects positions from community
// ADS-B feeds at a polite rate, and shares one cache between every open tab.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseBox } from './docs/lib.js';
import { createCollector, now, sleep, toRoute } from './docs/collector.js';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '127.0.0.1';
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'docs');

// ---- Feeds: one request at a time, with back-off when one says no ----
const feeds = [
  { name: 'adsb.fi', base: 'https://opendata.adsb.fi/api', gap: 1.3,
    point: (la, lo) => `/v3/lat/${la}/lon/${lo}/dist/250`, find: (k, v) => `/v2/${k}/${encodeURIComponent(v)}` },
  { name: 'adsb.lol', base: 'https://api.adsb.lol', gap: 1.5,
    point: (la, lo) => `/v2/point/${la}/${lo}/250`, find: (k, v) => `/v2/${k}/${encodeURIComponent(v)}` },
].map(f => ({ ...f, queue: Promise.resolve(), retryAt: 0, fails: 0 }));

let lastGood = null, lastError = null;

async function getJSON(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'flight-tracker/1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}

/** Take a turn on a feed: never overlapping, and at least `gap` seconds between starts. */
function turn(f, url) {
  const run = f.queue.then(async () => {
    if (f.retryAt > now()) throw Object.assign(new Error('paused'), { skipped: true });
    const started = now();
    try { return await getJSON(url); }
    finally { f.open = sleep(Math.max(0, started + f.gap - now()) * 1000); }
  });
  f.queue = run.catch(() => {}).then(() => f.open);
  return run;
}

async function ask(feedPath) {
  for (const f of feeds) {
    if (f.retryAt > now()) continue;
    try {
      const data = await turn(f, f.base + feedPath(f));
      f.fails = 0;
      lastGood = { feed: f.name, time: now() };
      return data;
    } catch (e) {
      if (e.skipped) continue;
      if (e.status === 404) return { ac: [] };
      f.fails++;
      f.retryAt = now() + Math.min(300, 4 * 2 ** (f.fails - 1));
      lastError = `${f.name}: ${e.message}`;
      console.warn(`[feed] ${lastError}; pausing it for ${Math.round(f.retryAt - now())} s`);
    }
  }
  throw new Error('No flight data feed is answering right now');
}

const collector = createCollector({
  ask,
  state: () => ({ feed: lastGood?.feed ?? null, error: (!lastGood || now() - lastGood.time > 20) && lastError ? lastError : null }),
});

// ---- Route lookups (adsbdb), cached ----
const lookups = new Map();
async function lookup(kind, id) {
  const key = `${kind}/${id}`, hit = lookups.get(key);
  if (hit && hit.until > now()) return hit.value;
  let value = null, ttl = 6 * 3600;
  try {
    value = (await getJSON(`https://api.adsbdb.com/v0/${key}`)).response ?? null;
    if (typeof value !== 'object') value = null;
  } catch (e) {
    if (e.status !== 404 && e.status !== 400) ttl = 30;
  }
  if (lookups.size > 5000) lookups.delete(lookups.keys().next().value);
  lookups.set(key, { value, until: now() + ttl });
  return value;
}

const api = {
  aircraft(q) {
    const box = parseBox(q.get('bbox'));
    return box ? [200, collector.view(box)] : [400, { error: 'bbox must be west,south,east,north' }];
  },
  trail: q => [200, collector.trail(String(q.get('hex')))],
  async route(q) {
    const call = String(q.get('call') ?? '').toUpperCase();
    return [200, /^[A-Z0-9]{3,8}$/.test(call) ? toRoute(await lookup('callsign', call)) : null];
  },
  search: async q => [200, await collector.search(q.get('q'))],
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.txt': 'text/plain' };

const server = http.createServer(async (req, res) => {
  const send = (code, body, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  };
  try {
    if (req.method !== 'GET') return send(405, '{"error":"GET only"}');
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5);
      if (!Object.hasOwn(api, name)) return send(404, '{"error":"Not found"}');
      const [code, data] = await api[name](url.searchParams);
      return send(code, JSON.stringify(data));
    }
    const file = path.join(PUBLIC, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(PUBLIC + path.sep)) return send(404, 'Not found', 'text/plain');
    send(200, await readFile(file), TYPES[path.extname(file)] ?? 'application/octet-stream');
  } catch (e) {
    if (res.headersSent) return res.end();
    if (e.code === 'ENOENT' || e.code === 'EISDIR' || e instanceof URIError) return send(404, 'Not found', 'text/plain');
    send(502, JSON.stringify({ error: e.message }));
  }
});

server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Try: PORT=3001 node server.js` : e);
  process.exit(1);
});
server.listen(PORT, HOST, () => console.log(`Flight tracker running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
