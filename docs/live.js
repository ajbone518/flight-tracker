// Live data without our own server: the browser asks a feed directly.
import { createCollector, now, sleep, toRoute } from './collector.js';

export const DIRECT = 'https://api.airplanes.live';

/** `base` is airplanes.live (with a key) or the address of your relay (no key). */
export function connect({ base, key }) {
  const feed = {
    point: (la, lo) => `/v2/point/${la}/${lo}/250`,
    find: (kind, v) => `/v2/${{ callsign: 'callsign', registration: 'reg', hex: 'hex' }[kind]}/${encodeURIComponent(v)}`,
  };
  let queue = Promise.resolve(), error = null, last = 0, fails = 0;
  const ask = make => {
    const run = queue.then(async () => {
      try {
        const r = await fetch(base + make(feed), { headers: key ? { 'X-API-Key': key } : {}, signal: AbortSignal.timeout(12_000) });
        if (r.status === 404) return { ac: [] };
        if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'the key or relay was refused' : r.status === 429 ? 'too many requests' : `HTTP ${r.status}`);
        const d = await r.json();
        fails = 0; error = null; last = now();
        return d;
      } catch (e) {
        fails++;
        error = e instanceof TypeError ? 'no connection' : e.message;
        throw new Error(`The flight data source failed: ${error}`);
      }
    });
    queue = run.catch(() => {}).then(() => sleep(fails ? Math.min(60_000, 2500 * 2 ** (fails - 1)) : 1300));
    return run;
  };
  const c = createCollector({ ask, maxCells: 12, refresh: 5, state: () => ({ feed: base, error: now() - last > 20 ? error : null }) });
  const routes = new Map();
  return {
    aircraft: async ([west, south, east, north]) => c.view({ west, south, east, north }),
    trail: async hex => c.trail(hex),
    search: q => c.search(q),
    async route(call) {
      if (!/^[A-Z0-9]{4,8}$/.test(call)) return null;
      if (!routes.has(call)) {
        const r = await fetch(`https://api.adsbdb.com/v0/callsign/${call}`);
        if (!r.ok && r.status !== 404 && r.status !== 400) throw new Error('Route lookup failed');
        routes.set(call, r.ok ? toRoute((await r.json()).response) : null);
      }
      return routes.get(call);
    },
  };
}
