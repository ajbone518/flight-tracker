// Pure helpers: grid maths, feed normalisation, search parsing.

const RADIUS_NM = 250;            // largest circle the feeds will answer
const LAT_STEP = 5.625;           // 32 rows
const HALF_LAT_NM = (LAT_STEP / 2) * 60;
const HALF_LON_NM = Math.sqrt(RADIUS_NM ** 2 - HALF_LAT_NM ** 2) * 0.99;

const rad = d => (d * Math.PI) / 180;
export const normLon = l => ((((l + 180) % 360) + 360) % 360) - 180;

/** Grid cells (each inside one 250 nm circle) covering a view, nearest the centre first. */
export function cellsFor({ south, west, north, east }) {
  const cells = [];
  const width = Math.min(360, east - west);
  const midLat = (south + north) / 2;
  const midLon = west + width / 2;
  const r0 = Math.max(0, Math.floor((south + 90) / LAT_STEP));
  const r1 = Math.min(31, Math.floor((north + 90) / LAT_STEP));
  for (let r = r0; r <= r1; r++) {
    const lat0 = -90 + r * LAT_STEP;
    const widest = lat0 < 0 && lat0 + LAT_STEP > 0 ? 0 : Math.min(Math.abs(lat0), Math.abs(lat0 + LAT_STEP));
    const cos = Math.max(0.05, Math.cos(rad(widest)));
    const cols = Math.ceil(360 / ((2 * HALF_LON_NM) / 60 / cos));
    const step = 360 / cols;
    const c0 = Math.floor((west + 180) / step);
    const c1 = Math.min(c0 + cols - 1, Math.floor((west + width + 180) / step));
    for (let c = c0; c <= c1; c++) {
      const lat = lat0 + LAT_STEP / 2;
      const rawLon = -180 + (c + 0.5) * step;
      const d = (lat - midLat) ** 2 + ((rawLon - midLon) * Math.cos(rad(midLat))) ** 2;
      cells.push({ key: `${r}:${((c % cols) + cols) % cols}`, lat, lon: normLon(rawLon), d });
    }
  }
  return cells.sort((a, b) => a.d - b.d);
}

export function inView(lat, lon, { south, west, north, east }) {
  if (lat < south || lat > north) return false;
  if (east - west >= 360) return true;
  return (((lon - west) % 360) + 360) % 360 <= east - west;
}

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = v => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null);

/** readsb-style feed payload -> our compact aircraft records. `time` is epoch seconds. */
export function normalise(payload, fallbackNow = Date.now() / 1000) {
  const list = payload.aircraft ?? payload.ac ?? [];
  let now = num(payload.now) ?? fallbackNow;
  if (now > 1e11) now /= 1000; // some feeds report milliseconds
  const out = [];
  for (const a of list) {
    const lat = num(a.lat), lon = num(a.lon), hex = str(a.hex);
    if (lat === null || lon === null || !hex) continue;
    const ground = a.alt_baro === 'ground';
    out.push({
      hex: hex.toLowerCase(),
      call: str(a.flight),
      reg: str(a.r),
      type: str(a.t),
      desc: str(a.desc),
      cat: str(a.category),
      lat, lon,
      alt: ground ? 0 : num(a.alt_baro) ?? num(a.alt_geom),
      ground,
      gs: num(a.gs),
      trk: num(a.track) ?? num(a.true_heading),
      vr: num(a.baro_rate) ?? num(a.geom_rate),
      sq: str(a.squawk),
      mil: Boolean((num(a.dbFlags) ?? 0) & 1),
      time: now - (num(a.seen_pos) ?? 0),
    });
  }
  return out;
}

/** Read "west,south,east,north"; returns null if it is not a sane box. */
export function parseBox(s) {
  const p = String(s ?? '').split(',').map(Number);
  if (p.length !== 4 || !p.every(Number.isFinite)) return null;
  const [west, south, east, north] = p;
  if (Math.abs(west) > 1000 || east <= west || north <= south) return null;
  return { west, south: Math.max(-90, south), east, north: Math.min(90, north) };
}

// Common two-letter flight-number prefixes -> the callsign prefix pilots use.
export const IATA_ICAO = {
  AA: 'AAL', AC: 'ACA', AF: 'AFR', AI: 'AIC', AM: 'AMX', AS: 'ASA', AT: 'RAM', AV: 'AVA', AY: 'FIN', AZ: 'ITY',
  B6: 'JBU', BA: 'BAW', BR: 'EVA', CA: 'CCA', CI: 'CAL', CM: 'CMP', CX: 'CPA', CZ: 'CSN', DL: 'DAL', DY: 'NOZ',
  EI: 'EIN', EK: 'UAE', ET: 'ETH', EW: 'EWG', EY: 'ETD', F9: 'FFT', FR: 'RYR', FX: 'FDX', G4: 'AAY', GA: 'GIA',
  HA: 'HAL', IB: 'IBE', JL: 'JAL', JQ: 'JST', KE: 'KAL', KL: 'KLM', LA: 'LAN', LH: 'DLH', LO: 'LOT', LX: 'SWR',
  LY: 'ELY', MH: 'MAS', MS: 'MSR', MU: 'CES', NH: 'ANA', NK: 'NKS', NZ: 'ANZ', OS: 'AUA', OZ: 'AAR', PC: 'PGT',
  PR: 'PAL', QF: 'QFA', QR: 'QTR', SA: 'SAA', SK: 'SAS', SN: 'BEL', SQ: 'SIA', SU: 'AFL', SV: 'SVA', TG: 'THA',
  TK: 'THY', TP: 'TAP', U2: 'EZY', UA: 'UAL', UX: 'AEA', VA: 'VOZ', VN: 'HVN', VS: 'VIR', VY: 'VLG', W6: 'WZZ',
  WN: 'SWA', WS: 'WJA', '5X': 'UPS', '6E': 'IGO',
};

/** Ordered feed lookups worth trying for what someone typed. */
export function searchPlan(raw) {
  const reg = String(raw ?? '').toUpperCase().trim().replace(/[^A-Z0-9-]/g, '');
  const q = reg.replace(/-/g, '');
  if (q.length < 2 || q.length > 10) return [];
  const plan = [];
  const m = /^([A-Z][A-Z0-9]|[0-9][A-Z])0*(\d{1,4}[A-Z]?)$/.exec(q);
  if (m && IATA_ICAO[m[1]]) plan.push(['callsign', IATA_ICAO[m[1]] + m[2]]);
  if (q.length >= 3) plan.push(['callsign', q], ['registration', reg]);
  if (/^[0-9A-F]{6}$/.test(q)) plan.push(['hex', q.toLowerCase()]);
  return plan;
}
