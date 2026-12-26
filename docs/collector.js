// Keeps the aircraft for the areas being watched up to date.
// Used by server.js for all open tabs, and by live.js inside a single browser tab.
import { cellsFor, inView, normalise, searchPlan } from './lib.js';

const WANTED_FOR = 12;       // seconds a cell stays on the list after a view asks
const DROP_AFTER = 90;       // seconds without a position before an aircraft goes
const TRAIL_POINTS = 1500;

export const now = () => Date.now() / 1000;
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** `ask(feed => path)` fetches from a feed; `state()` reports { feed, error }. */
export function createCollector({ ask, state, maxCells = 24, refresh = 4 }) {
  const aircraft = new Map();  // hex -> latest record
  const trails = new Map();    // hex -> [[time, lat, lon, alt], ...]
  const cells = new Map();     // key -> { lat, lon, wanted, fetched }

  function store(list) {
    for (const a of list) {
      const old = aircraft.get(a.hex);
      if (old && old.time >= a.time) continue;
      aircraft.set(a.hex, a);
      let t = trails.get(a.hex);
      if (!t) trails.set(a.hex, (t = []));
      const last = t[t.length - 1];
      if (!last || a.time - last[0] >= 8) {
        t.push([Math.round(a.time), a.lat, a.lon, a.alt]);
        if (t.length > TRAIL_POINTS) t.shift();
      }
    }
  }

  async function collect() {
    for (;;) {
      const t = now();
      let pick = null;
      for (const [key, c] of cells) {
        if (t - c.wanted > WANTED_FOR) { if (t - c.fetched > 60) cells.delete(key); continue; }
        if (t - c.fetched < refresh) continue;
        if (!pick || c.fetched < pick.fetched) pick = c; // stalest first, centre first on ties
      }
      if (!pick) { await sleep(150); continue; }
      try {
        store(normalise(await ask(f => f.point(pick.lat.toFixed(3), pick.lon.toFixed(3)))));
        pick.fetched = now();
      } catch { await sleep(2000); }
    }
  }

  const sweep = setInterval(() => {
    const t = now();
    for (const [hex, a] of aircraft) if (t - a.time > DROP_AFTER) aircraft.delete(hex);
    for (const [hex, tr] of trails) if (t - tr[tr.length - 1][0] > 1800) trails.delete(hex);
  }, 10_000);
  sweep.unref?.();
  collect();

  return {
    view(box) {
      const all = cellsFor(box), want = all.slice(0, maxCells), t = now();
      let ready = 0;
      for (const c of want) {
        const known = cells.get(c.key);
        if (known) { known.wanted = t; if (t - known.fetched < DROP_AFTER) ready++; }
        else cells.set(c.key, { lat: c.lat, lon: c.lon, wanted: t, fetched: 0 });
      }
      const list = [];
      for (const a of aircraft.values()) if (t - a.time < DROP_AFTER && inView(a.lat, a.lon, box)) list.push(a);
      return { now: t, aircraft: list, ready, cells: want.length, partial: all.length > want.length, ...state() };
    },
    trail: hex => trails.get(hex.toLowerCase()) ?? [],
    async search(q) {
      for (const [kind, value] of searchPlan(q)) {
        const found = normalise(await ask(f => f.find(kind, value)));
        if (found.length) { store(found); return found.slice(0, 8); }
      }
      return [];
    },
  };
}

const place = p => p && { iata: p.iata_code, icao: p.icao_code, name: p.name, city: p.municipality, lat: p.latitude, lon: p.longitude };
/** adsbdb callsign answer -> { airline, flight, from, to } or null. */
export function toRoute(response) {
  const r = response?.flightroute;
  return r ? { airline: r.airline?.name ?? null, flight: r.callsign_iata, from: place(r.origin), to: place(r.destination) } : null;
}
