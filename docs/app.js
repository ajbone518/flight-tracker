{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const RECORDED = window.RECORDED ?? null;   // set by boot.js when nothing live is connected
const NM = 1.852, R = Math.PI / 180;
const pref = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('ft.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ft.' + k, JSON.stringify(v)); } catch { /* storage off */ } },
};

// ---------- geography ----------
const dist = (a, b, c, d) => {
  const h = Math.sin((c - a) * R / 2) ** 2 + Math.cos(a * R) * Math.cos(c * R) * Math.sin((d - b) * R / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const near = (lon, ref) => lon + 360 * Math.round((ref - lon) / 360);   // same meridian, copy closest to ref
function arc(a, b, c, d) {                                             // great circle, unwrapped
  const w = dist(a, b, c, d) / 3440.065, pts = [];
  if (w < 1e-6) return [[a, b], [c, d]];
  let prev = b;
  for (let i = 0; i <= 64; i++) {
    const f = i / 64, A = Math.sin((1 - f) * w) / Math.sin(w), B = Math.sin(f * w) / Math.sin(w);
    const x = A * Math.cos(a * R) * Math.cos(b * R) + B * Math.cos(c * R) * Math.cos(d * R);
    const y = A * Math.cos(a * R) * Math.sin(b * R) + B * Math.cos(c * R) * Math.sin(d * R);
    const z = A * Math.sin(a * R) + B * Math.sin(c * R);
    prev = near(Math.atan2(y, x) / R, prev);
    pts.push([Math.atan2(z, Math.hypot(x, y)) / R, prev]);
  }
  return pts;
}

// ---------- data source: live server, or a recording in the preview ----------
const json = async url => {
  const r = await fetch(url);
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.error ?? `The server answered ${r.status}`);
  return d;
};
let tape = null;
const LOOP = 240;
const source = RECORDED ? {
  async aircraft() { return { now: Date.now() / 1000, aircraft: tape.aircraft, ready: 1, cells: 1 }; },
  async trail() { return []; },
  async route(call) {
    const r = tape.routes[call];
    const p = x => ({ iata: x[0], city: x[1], lat: x[2], lon: x[3] });
    return r ? { airline: r[0], flight: r[1], from: p(r[2]), to: p(r[3]) } : null;
  },
  async search() { return []; },
} : window.LIVE ?? {
  aircraft: box => json('api/aircraft?bbox=' + box.map(n => n.toFixed(3)).join(',')),
  trail: hex => json('api/trail?hex=' + encodeURIComponent(hex)),
  route: call => json('api/route?call=' + encodeURIComponent(call)),
  search: q => json('api/search?q=' + encodeURIComponent(q)),
};

// ---------- map ----------
const PLACES = [['New York', 40.75, -73.6, 8], ['Los Angeles', 33.95, -118.2, 8], ['London', 51.45, -0.3, 8], ['Tokyo', 35.5, 139.9, 8]];
const START = pref.get('view', null) ?? PLACES[0].slice(1);
const map = L.map('map', { zoomControl: false, worldCopyJump: true, minZoom: 3, maxZoom: 16, preferCanvas: true, zoomSnap: .5 })
  .setView([START[0], START[1]], START[2]);
L.control.zoom({ position: 'topright' }).addTo(map);
map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
const under = map.createPane('under'); under.style.zIndex = 350;
const lines = L.layerGroup().addTo(map);

const css = name => { // resolve a light-dark() variable to a real colour
  const s = document.createElement('i'); s.style.color = `var(${name})`; document.body.append(s);
  const c = getComputedStyle(s).color; s.remove(); return c;
};
const isDark = () => {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};
const BANDS = [ // from altitude in ft, label, colour on light map, colour on dark map
  [-Infinity, 'Ground', '#5d6870', '#97a3ab'], [1, '0', '#c74a00', '#ff9148'], [5000, '5k', '#9a7400', '#f2cf4a'],
  [15000, '15k', '#00805a', '#4fdba6'], [25000, '25k', '#0069b5', '#5cbcff'], [35000, '35k+', '#5a35b8', '#b9a0ff'],
];
let dark, satellite = false, ink = {}, base;
const feeds = '<a href="https://adsb.fi">adsb.fi</a>, <a href="https://adsb.lol">adsb.lol</a>, <a href="https://airplanes.live">airplanes.live</a>';
const credit = who => `${who} | Aircraft: ${feeds} | Routes: <a href="https://www.adsbdb.com">adsbdb</a>`;
const imagery = () => L.tileLayer('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg', {
  maxNativeZoom: 14, maxZoom: 16, attribution: credit('<a href="https://cloudless.eox.at">EOxCloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2024)'),
});
let baseNo = 0;
async function streets(d) {      // OpenFreeMap vector style, tinted to match the interface
  const no = ++baseNo;
  try {
    const style = await json(`https://tiles.openfreemap.org/styles/${d ? 'dark' : 'positron'}`);
    if (no !== baseNo) return;
    const tint = { background: ['background-color', css('--land')], water: ['fill-color', css('--sea')] };
    for (const l of style.layers) if (tint[l.id]) l.paint = { ...l.paint, [tint[l.id][0]]: tint[l.id][1] };
    base = L.maplibreGL({ style, attributionControl: false }).addTo(map);
    map.attributionControl.addAttribution(streetCredit);
  } catch (e) {                  // no WebGL, or the style is unreachable
    console.warn('Street map unavailable, using imagery', e);
    if (no === baseNo) base = imagery().addTo(map);
  }
}
const streetCredit = credit('<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org">OpenMapTiles</a>, data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>');
function theme() {
  const d = isDark();
  dark = d || satellite;
  ink = { pick: satellite ? '#ff5fae' : css('--pick'), halo: dark ? '#0c1319' : '#ffffff', text: dark ? '#eef3f6' : '#13212c' };
  $('scale').innerHTML = BANDS.map(b => `<span style="--c:${b[dark ? 3 : 2]}">${b[1]}</span>`).join('');
  if (base) base.remove();
  base = null; baseNo++; map.attributionControl.removeAttribution(streetCredit);
  if (RECORDED) {
    if (!tape) return;
    base = L.layerGroup([
      L.geoJSON(tape.land, { interactive: false, pane: 'under', style: { fillColor: css('--land'), fillOpacity: 1, color: css('--border'), weight: 1 },
        attribution: `Map: Natural Earth, US Census | Aircraft: ${feeds} | Routes: <a href="https://www.adsbdb.com">adsbdb</a>` }),
      L.geoJSON(tape.states, { interactive: false, pane: 'under', style: { fill: false, color: css('--border'), weight: .8 } }),
    ]).addTo(map);
  } else if (satellite) base = imagery().addTo(map);
  else streets(d);
  drawLines();
}
const band = a => { let c = BANDS[0]; if (!a.ground) for (const b of BANDS) if (Math.max(1, a.alt ?? 1) >= b[0]) c = b; return c[dark ? 3 : 2]; };

// ---------- aircraft ----------
const planes = new Map();
let clock = 0;                   // server time minus local time
let selected = null, airport = null, follow = false, route = null, trail = [], pickNo = 0;
const now = () => Date.now() / 1000 + clock;
const t0 = Date.now() / 1000;

function project(a, t) {         // carry the last report forward along its track
  let dt = RECORDED ? (t - t0) % LOOP : Math.max(0, Math.min(90, t - a.time));
  if (a.ground && !RECORDED) dt = Math.min(dt, 5);
  if (!a.gs || a.trk === null || (RECORDED && a.ground)) return [a.lat, a.lon];
  const d = a.gs * dt / 3600 / 60;
  return [a.lat + d * Math.cos(a.trk * R), a.lon + d * Math.sin(a.trk * R) / Math.max(.05, Math.cos(a.lat * R))];
}
function where(a, t) {           // projected position, easing out the jump of a fresh report
  const p = project(a, t);
  if (a.off) {
    const k = 1 - (performance.now() - a.offAt) / 1200;
    if (k > 0) { p[0] += a.off[0] * k; p[1] += a.off[1] * k; } else a.off = null;
  }
  return p;
}
function take(list) {
  const t = now();
  for (const n of list) {
    const o = planes.get(n.hex);
    if (o && !RECORDED && o.time !== n.time) {
      const a = where(o, t), b = project(n, t);
      const off = [a[0] - b[0], a[1] - b[1]];
      if (Math.abs(off[0]) < .2 && Math.abs(off[1]) < .2) { n.off = off; n.offAt = performance.now(); }
    } else if (o) continue;
    planes.set(n.hex, n);
    if (n.hex === selected && !RECORDED) {
      const l = trail[trail.length - 1];
      if (!l || n.time - l[0] >= 4) trail.push([n.time, n.lat, n.lon, n.alt]);
    }
  }
  if (!RECORDED) for (const [h, a] of planes) if (t - a.time > 90 && h !== selected) planes.delete(h);
}

const S = p => new Path2D(p);
const SHAPES = { // nose up, centred on 0,0
  jet: S('M0-12c1 0 1.6 1.6 1.6 3.5V-4L11 3.2V5.4L1.6 2.4V7.6L4.6 10V11.6L0 10.4-4.6 11.6V10L-1.6 7.6V2.4L-11 5.4V3.2L-1.6-4V-8.5C-1.6-10.4-1-12 0-12Z'),
  prop: S('M0-10c1.1 0 1.5 1.5 1.5 3V-4.5H11V-1.6L1.5-.6 1 7 4 8.6V10.4L0 9.6-4 10.4V8.6L-1 7-1.5-.6-11-1.6V-4.5H-1.5V-7C-1.5-8.5-1.1-10 0-10Z'),
  heli: S('M0-7c2.4 0 3.2 2 3.2 4S2 1.2 1 2V9.5H3V11H-3V9.5H-1V2C-2-1.2-3.2-1-3.2-3S-2.4-7 0-7ZM-9-10.2L-7.8-11.4 9 5.4 7.8 6.6ZM9-10.2L7.8-11.4-9 5.4-7.8 6.6Z'),
  dot: S('M0-4L4 0 0 4-4 0Z'),
};
const shape = a => /^C/.test(a.cat ?? '') || (a.ground && !a.type && !a.call) ? 'dot'
  : a.cat === 'A7' ? 'heli'
  : a.cat === 'A1' || /^B/.test(a.cat ?? '') || /^(AT[47]|DH8|C1[0-9]{2}|C20|PA|SR2|BE[1-9]|PC12|C208|DHC)/.test(a.type ?? '') ? 'prop' : 'jet';

const canvas = document.createElement('canvas'); canvas.id = 'planes'; map.getContainer().append(canvas);
const g = canvas.getContext('2d');
let drawn = [], count = 0;

// ---------- filters ----------
const F = Object.assign({ call: '', type: '', low: 0, high: 45000, ground: true, labels: true, metric: false }, pref.get('filters', {}));
const IATA = { AA:'AAL',AC:'ACA',AF:'AFR',AS:'ASA',B6:'JBU',BA:'BAW',CX:'CPA',DL:'DAL',EK:'UAE',EI:'EIN',EY:'ETD',F9:'FFT',FR:'RYR',FX:'FDX',HA:'HAL',IB:'IBE',JL:'JAL',KE:'KAL',KL:'KLM',LH:'DLH',LX:'SWR',NH:'ANA',NK:'NKS',QF:'QFA',QR:'QTR',SK:'SAS',SQ:'SIA',TK:'THY',U2:'EZY',UA:'UAL',VS:'VIR',W6:'WZZ',WN:'SWA','5X':'UPS' };
const shown = a => {
  if (a.hex === selected) return true;
  if (a.ground && !F.ground) return false;
  if (F.call) {
    const f = F.call.toUpperCase().trim(), pre = IATA[f.slice(0, 2)], c = a.call ?? '';
    if (!c.startsWith(f) && !(pre && c.startsWith(pre + f.slice(2)))) return false;
  }
  if (F.type && !(a.type ?? '').startsWith(F.type.toUpperCase().trim())) return false;
  const alt = a.ground ? 0 : a.alt ?? 0;
  return alt >= F.low && (F.high >= 45000 || alt <= F.high);
};

// ---------- drawing ----------
let last = 0, moving = false;
function draw(ts) {
  requestAnimationFrame(draw);
  if (ts - last < (moving ? 16 : 90)) return;
  last = ts;
  const { x: w, y: h } = map.getSize(), dpr = Math.min(2, devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const z = map.getZoom(), k = z < 5 ? .5 : z < 6.5 ? .65 : z < 8 ? .8 : z < 10 ? 1 : 1.25, mid = map.getCenter().lng, t = now();
  drawn = [];
  let pick = null;
  for (const a of planes.values()) {
    if (!shown(a)) continue;
    const p = where(a, t), q = map.latLngToContainerPoint([p[0], near(p[1], mid)]);
    if (q.x < -20 || q.y < -20 || q.x > w + 20 || q.y > h + 20) { if (a.hex === selected) pick = null; continue; }
    const d = { a, x: q.x, y: q.y };
    drawn.push(d);
    if (a.hex === selected) pick = d;
  }
  count = drawn.length;
  const label = F.labels && z >= 8 && count < 220;
  g.font = '600 12px Barlow, sans-serif'; g.lineJoin = 'round';
  for (const d of drawn) if (d !== pick) plane(d, k, band(d.a), label);
  if (pick) {
    plane(pick, k * 1.35, ink.pick, true);
  }
}
function plane({ a, x, y }, k, colour, label) {
  const s = k * (a.cat === 'A5' ? 1.3 : a.cat === 'A1' ? .85 : 1);
  g.save(); g.translate(x, y); g.rotate((a.trk ?? 0) * R); g.scale(s, s);
  const p = SHAPES[shape(a)];
  g.strokeStyle = ink.halo; g.lineWidth = 2.4 / s; g.stroke(p); g.fillStyle = colour; g.fill(p); g.restore();
  if (label && (a.call || a.reg)) {
    const txt = a.call ?? a.reg;
    g.strokeStyle = ink.halo; g.lineWidth = 3.5; g.strokeText(txt, x + 13 * k, y + 4); g.fillStyle = ink.text; g.fillText(txt, x + 13 * k, y + 4);
  }
}

// ---------- route and trail lines ----------
let trailLine = null;
function drawLines() {
  lines.clearLayers(); trailLine = null;
  const a = selected && planes.get(selected);
  if (!a) return;
  const line = (pts, o) => L.polyline(pts, { interactive: false, color: ink.pick, ...o }).addTo(lines);
  const pos = where(a, now());
  if (route && route.fits) {
    const from = [route.from.lat, near(route.from.lon, pos[1])], to = [route.to.lat, near(route.to.lon, pos[1])];
    line(arc(...from, ...pos), { weight: 2, opacity: trail.length > 1 ? .35 : .7 });
    line(arc(...pos, ...to), { weight: 2, opacity: .8, dashArray: '3 7' });
    for (const [p, e] of [[from, route.from], [to, route.to]])
      L.circleMarker(p, { radius: 6, weight: 3, color: ink.pick, fillColor: ink.halo, fillOpacity: 1, interactive: false })
        .bindTooltip(esc(e.iata), { permanent: true, direction: 'top', className: 'apt', offset: [0, -6] }).addTo(lines);
  }
  if (trail.length) {
    let ref = pos[1]; const pts = trail.map(p => [p[1], ref = near(p[2], ref)]); pts.push(pos);
    trailLine = line(pts, { weight: 3.5, opacity: 1 });
  }
}

// ---------- detail panel ----------
const fmt = n => Math.round(n).toLocaleString('en');
const height = a => a.ground ? 'On ground' : a.alt === null ? 'Unknown' : F.metric ? `${fmt(a.alt * .3048)} m` : `${fmt(a.alt)} ft`;
const speed = v => v === null || v === undefined ? 'Unknown' : F.metric ? `${fmt(v * NM)} km/h` : `${fmt(v)} kt`;
const length = n => F.metric ? `${fmt(n * NM)} km` : `${fmt(n)} nm`;
const climb = v => v === null ? 'Unknown' : Math.abs(v) < 200 ? 'Level' : `${v > 0 ? 'Up' : 'Down'} ${F.metric ? fmt(Math.abs(v) * .00508 * 10) / 10 + ' m/s' : fmt(Math.abs(v)) + ' ft/min'}`;
const compass = d => d === null ? 'Unknown' : `${Math.round(d) % 360}° ${['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(d / 45) % 8]}`;
const ALERTS = { 7500: 'Squawking 7500: unlawful interference', 7600: 'Squawking 7600: radio failure', 7700: 'Squawking 7700: general emergency' };

function openPanel(html) {
  $('panel').innerHTML = html; $('panel').hidden = false; $('panel').scrollTop = 0;
  $('close').onclick = close; $('filters').hidden = true; $('filterBtn').setAttribute('aria-expanded', false); place();
}
function place() { $('panel').style.top = innerWidth > 700 ? $('top').offsetTop + $('top').offsetHeight + 10 + 'px' : ''; }
function close() {
  selected = airport = route = null; follow = false; trail = []; pickNo++;
  $('panel').hidden = true; lines.clearLayers(); hash();
}
function hash() {
  const h = selected ? '#' + selected : airport ? '#' + airport[0].toLowerCase() : '';
  if (location.hash !== h) try { history.replaceState(null, '', h || location.pathname + location.search); } catch { /* embedded page */ }
}
async function select(hex, centre) {
  const a = planes.get(hex); if (!a) return;
  const no = ++pickNo;
  selected = hex; airport = null; route = null; trail = []; follow = false; hash();
  openPanel(`<header><h2>${esc(a.call ?? a.reg ?? 'No callsign')}</h2><p id="sub">${esc(a.desc ?? a.type ?? 'Aircraft type unknown')}</p><button id="close" aria-label="Close details">×</button></header>
    <div id="alert"></div><div id="route" class="route"><p class="note" style="padding:0">Looking up the route</p></div><dl id="facts" class="facts"></dl>
    <div class="acts"><button id="follow" aria-pressed="false">Follow</button><button id="whole">Show whole route</button></div><p id="age" class="note"></p>${a.reg ? `<p class="note"><a href="https://www.jetphotos.com/registration/${encodeURIComponent(a.reg)}" target="_blank" rel="noopener">Photos of ${esc(a.reg)}</a></p>` : ''}`);
  $('whole').hidden = true;
  $('follow').onclick = () => { follow = !follow; $('follow').setAttribute('aria-pressed', follow); if (follow) centreOn(); };
  $('whole').onclick = () => {
    follow = false; $('follow').setAttribute('aria-pressed', false);
    const p = where(planes.get(hex), now()), wide = innerWidth > 700;
    map.fitBounds(L.latLngBounds(arc(route.from.lat, near(route.from.lon, p[1]), route.to.lat, near(route.to.lon, p[1]))),
      { paddingTopLeft: wide ? [380, 60] : [30, 110], paddingBottomRight: wide ? [60, 80] : [30, innerHeight * .54] });
  };
  if (centre) { const p = where(a, now()); aim(p[0], p[1], Math.max(8, map.getZoom())); }
  refresh(); drawLines();
  source.trail(hex).then(t => { if (no === pickNo) { trail = t; drawLines(); } }).catch(() => {});
  let r = null, failed = false;
  if (a.call) try { r = await source.route(a.call); } catch { failed = true; }
  if (no !== pickNo) return;
  if (r?.from && r?.to) {
    const p = where(planes.get(hex) ?? a, now()), total = dist(r.from.lat, r.from.lon, r.to.lat, r.to.lon);
    r.total = total;
    // Schedules reuse callsigns; drop a listed route this aircraft plainly is not flying.
    r.fits = dist(r.from.lat, r.from.lon, ...p) + dist(...p, r.to.lat, r.to.lon) < total * 1.25 + 120;
    route = r;
    if (r.airline) $('sub').textContent = [r.airline, r.flight, a.desc ?? a.type].filter(Boolean).join(', ');
  }
  if (!route) $('route').innerHTML = `<p class="note" style="padding:0">${failed ? 'The route lookup did not answer.' : RECORDED && a.call ? 'No route was recorded for this flight.' : 'No published route for this flight.'}</p>`;
  else if (!route.fits) $('route').innerHTML = `<p class="note" style="padding:0">Listed as ${esc(route.from.iata)} to ${esc(route.to.iata)}, but the aircraft is nowhere near that route, so the listing is probably out of date.</p>`;
  $('whole').hidden = !route?.fits;
  refresh(); drawLines();
}
function aim(lat, lon, z, glide) { // centre a point in the part of the map the panel leaves free
  const shift = innerWidth > 700 ? [-185, 0] : [0, innerHeight * .19];
  const c = map.unproject(map.project([lat, near(lon, map.getCenter().lng)], z).add(shift), z);
  if (glide) map.panTo(c, { animate: true, duration: .8 }); else map.setView(c, z, { animate: false });
}
function centreOn() {
  const a = planes.get(selected); if (!a) return;
  const p = where(a, now()); aim(p[0], p[1], map.getZoom(), true);
}
function refresh() {
  if (airport) return nearby();
  const a = selected && planes.get(selected); if (!a) return;
  const t = now(), p = where(a, t);
  $('alert').innerHTML = ALERTS[a.sq] ? `<p class="alert">${ALERTS[a.sq]}</p>` : '';
  const row = (k, v, wide) => `<div${wide ? ' class="wide"' : ''}><dt>${k}</dt><dd>${esc(v)}</dd></div>`;
  $('facts').innerHTML = row('Altitude', height(a)) + row('Ground speed', speed(a.gs)) + row('Climb or descent', climb(a.ground ? 0 : a.vr)) + row('Heading', compass(a.trk))
    + row('Registration', a.reg ?? 'Unknown') + row('Type', a.type ?? 'Unknown') + row('Squawk', a.sq ?? 'None') + row('Mode S code', a.hex.toUpperCase())
    + row('Position', `${Math.abs(p[0]).toFixed(3)}° ${p[0] < 0 ? 'S' : 'N'}, ${Math.abs(p[1]).toFixed(3)}° ${p[1] < 0 ? 'W' : 'E'}`, true);
  const age = t - a.time;
  $('age').textContent = RECORDED ? 'Recorded report, projected forward along its heading.'
    : age > 90 ? 'Out of range of receivers. This is its last known position.' : age > 15 ? `Last report ${Math.round(age)} s ago, position estimated since.` : 'Reporting live.';
  if (route?.fits) {
    const left = dist(...p, route.to.lat, route.to.lon), done = dist(route.from.lat, route.from.lon, ...p);
    const pace = shape(a) === 'jet' && left > 250 && a.alt < 28000 ? Math.max(a.gs, 440) : a.gs; // still climbing: assume a cruise speed
    const mins = a.gs > 120 && !a.ground ? Math.round(left / pace * 60) : null;
    $('route').innerHTML = `<div class="ends"><div><b>${esc(route.from.iata)}</b>${esc(route.from.city)}</div><div><b>${esc(route.to.iata)}</b>${esc(route.to.city)}</div></div>
      <div class="track"><i style="width:${(100 * done / (done + left || 1)).toFixed(1)}%"></i></div>
      <div class="far"><span>${length(done)} from origin</span><span>${length(left)} to go${mins === null ? '' : `, about ${mins >= 60 ? Math.floor(mins / 60) + ' h ' : ''}${mins % 60} min`}</span></div>`;
  }
}

// ---------- airports ----------
let airports = [];
const aptLayer = L.layerGroup().addTo(map);
function showAirports() {
  aptLayer.clearLayers();
  const z = map.getZoom(); if (z < 6) return;
  const b = map.getBounds().pad(.1), mid = map.getCenter().lng;
  for (const p of airports) {
    if (!p[8] && z < 8) continue;
    const ll = [p[5], near(p[6], mid)];
    if (!b.contains(ll)) continue;
    L.circleMarker(ll, { radius: z < 8 ? 3.5 : 5.5, weight: 2, color: ink.text, fillColor: ink.halo, fillOpacity: 1 })
      .bindTooltip(`${esc(p[0])}, ${esc(p[2])}`, { className: 'apt', direction: 'top' }).on('click', e => { L.DomEvent.stop(e); if (!hit(e.containerPoint)) openAirport(p); }).addTo(aptLayer);
  }
}
function openAirport(p, go) {
  pickNo++; selected = null; route = null; trail = []; follow = false; airport = p; lines.clearLayers(); hash();
  openPanel(`<header><h2>${esc(p[0])}</h2><p>${esc(p[2])}</p><button id="close" aria-label="Close details">×</button></header>
    <dl class="facts"><div><dt>City</dt><dd>${esc(p[3] || 'Unknown')}, ${esc(p[4])}</dd></div><div><dt>ICAO code</dt><dd>${esc(p[1])}</dd></div><div><dt>Elevation</dt><dd>${F.metric ? fmt(p[7] * .3048) + ' m' : fmt(p[7]) + ' ft'}</dd></div><div><dt>On the ground now</dt><dd id="gnd"></dd></div></dl>
    <h3>Low traffic within 30 nm</h3><p class="note">Climbing and descending aircraft below 12,000 ft. Some may be using another airport.</p><div id="near"></div>`);
  if (go) aim(p[5], p[6], 10);
  nearby();
}
let nearHtml = '';
function nearby() {
  const t = now(), rows = []; let ground = 0;
  for (const a of planes.values()) {
    const d = dist(airport[5], airport[6], ...where(a, t));
    if (a.ground) { if (d < 3 && shape(a) !== 'dot') ground++; continue; }
    if (d < 30 && a.alt < 12000 && Math.abs(a.vr ?? 0) >= 200) rows.push([d, a]);
  }
  $('gnd').textContent = ground;
  rows.sort((a, b) => a[0] - b[0]);
  const html = rows.slice(0, 25).map(([d, a]) => `<button data-hex="${esc(a.hex)}">${esc(a.call ?? a.reg ?? a.hex)}<span>${a.vr > 0 ? 'Climbing' : 'Descending'}, ${height(a)}, ${length(d)}</span></button>`).join('') || '<p class="note">None right now.</p>';
  if (html !== nearHtml || !$('near').firstChild) $('near').innerHTML = nearHtml = html;
}
$('panel').addEventListener('click', e => { const b = e.target.closest('[data-hex]'); if (b) select(b.dataset.hex, true); });

// ---------- map interaction ----------
function hit(pt) {
  let best = null, bd = matchMedia('(pointer: coarse)').matches ? 26 : 17;
  for (const d of drawn) { const r = Math.hypot(d.x - pt.x, d.y - pt.y); if (r < bd) { bd = r; best = d.a; } }
  return best;
}
map.on('click', e => { const a = hit(e.containerPoint); if (a) select(a.hex); else { $('results').hidden = true; if (selected || airport) close(); } });
map.on('mousemove', e => { map.getContainer().style.cursor = hit(e.containerPoint) ? 'pointer' : ''; });
map.on('dragstart', () => { if (follow) { follow = false; $('follow')?.setAttribute('aria-pressed', false); } });
map.on('zoomstart', () => { canvas.style.opacity = 0; });
map.on('zoomend', () => { canvas.style.opacity = 1; last = 0; });
map.on('movestart', () => { moving = true; });
map.on('moveend', () => {
  moving = false; const c = map.getCenter(); pref.set('view', [c.lat, c.lng, map.getZoom()]);
  showAirports(); jumpState(); clearTimeout(timer); timer = setTimeout(poll, 250);
});

// ---------- search ----------
let sNo = 0, sTimer;
function local(q) {
  const u = q.toUpperCase().replace(/[^A-Z0-9]/g, ''), l = q.toLowerCase().trim(), pre = IATA[u.slice(0, 2)];
  const alt = pre && /^\d/.test(u.slice(2)) ? pre + u.slice(2) : null, out = [];
  if (!u) return out;
  const air = airports.filter(p => p[0] === u || p[1] === u);
  if (l.length > 2) for (const p of airports) { if (air.length >= 5) break; if (!air.includes(p) && (p[3].toLowerCase().startsWith(l) || p[2].toLowerCase().includes(l))) air.push(p); }
  for (const p of air) out.push({ p });
  for (const a of planes.values()) {
    if (out.length >= 9) break;
    if ((a.call ?? '').startsWith(u) || (alt && (a.call ?? '').startsWith(alt)) || (u.length > 2 && (a.reg ?? '').replace(/-/g, '').startsWith(u)) || a.hex.toUpperCase() === u) out.push({ a });
  }
  return out;
}
function list(items, msg) {
  const el = $('results'); el.hidden = false; $('filters').hidden = true; $('filterBtn').setAttribute('aria-expanded', false);
  el.innerHTML = items.map((i, n) => `<li><button data-n="${n}">${i.p ? `<span>${esc(i.p[0])}</span><small>${esc(i.p[2])}</small>` : `<span>${esc(i.a.call ?? i.a.reg ?? i.a.hex)}</span><small>${esc([i.a.reg, i.a.type].filter(Boolean).join(', '))}</small>`}</button></li>`).join('') + (msg ? `<li><p class="note">${esc(msg)}</p></li>` : '');
  el.onclick = e => { const b = e.target.closest('button'); if (b) go(items[b.dataset.n]); };
  place();
}
function go(i) {
  $('results').hidden = true; $('q').blur();
  if (i.p) openAirport(i.p, true); else { take([i.a]); select(i.a.hex, true); }
}
$('q').oninput = () => { sNo++; clearTimeout(sTimer); sTimer = setTimeout(() => { const q = $('q').value; if (!q.trim()) { $('results').hidden = true; place(); return; } const f = local(q); list(f, f.length ? '' : RECORDED ? 'Nothing in the recording matches.' : 'Not in view. Press Enter to search worldwide.'); }, 120); };
$('search').onsubmit = async e => {
  e.preventDefault(); clearTimeout(sTimer);
  const q = $('q').value, f = local(q), no = ++sNo; if (!q.trim()) return;
  if (f.length) return go(f[0]);
  if (RECORDED) return list([], 'Nothing in the recording matches.');
  list([], 'Searching worldwide');
  try {
    const r = await source.search(q); if (no !== sNo) return;
    if (r.length === 1) go({ a: r[0] }); else list(r.map(a => ({ a })), r.length ? '' : 'No aircraft is broadcasting that right now. It may not have departed, or may be out of receiver range.');
  } catch (err) { if (no === sNo) list([], err.message + '. Try again shortly.'); }
};

// ---------- filter controls ----------
const IDS = { fCall: 'call', fType: 'type', fLow: 'low', fHigh: 'high', fGround: 'ground', fLabels: 'labels', fMetric: 'metric' };
function filterText() {
  const f = n => F.metric ? `${fmt(n * .3048)} m` : `${fmt(n)} ft`;
  $('altText').textContent = F.low === 0 && F.high === 45000 ? 'any' : F.high === 45000 ? `above ${f(F.low)}` : `${f(F.low)} to ${f(F.high)}`;
  const on = F.call || F.type || F.low || F.high < 45000 || !F.ground;
  $('filterBtn').textContent = on ? 'Filters on' : 'Filters';
}
function putFilters() { for (const [id, k] of Object.entries(IDS)) { const e = $(id); e.type === 'checkbox' ? e.checked = F[k] : e.value = F[k]; } filterText(); }
for (const [id, k] of Object.entries(IDS)) $(id).addEventListener('input', e => {
  F[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' ? +e.target.value : e.target.value;
  if (F.low > F.high) { if (k === 'low') F.high = F.low; else F.low = F.high; putFilters(); }
  filterText(); pref.set('filters', F); refresh(); status();
});
$('reset').onclick = () => { Object.assign(F, { call: '', type: '', low: 0, high: 45000, ground: true }); putFilters(); pref.set('filters', F); };
$('filterBtn').onclick = () => { const h = !$('filters').hidden; $('filters').hidden = h; $('results').hidden = true; $('filterBtn').setAttribute('aria-expanded', !h); if (!h && !$('panel').hidden) close(); };

// ---------- region buttons ----------
$('jump').innerHTML = PLACES.map((p, i) => `<button data-i="${i}">${p[0]}</button>`).join('') + (RECORDED ? '' : '<button id="sat" aria-pressed="false">Satellite</button><button id="me">Near me</button>');
$('jump').onclick = e => { const i = e.target.dataset.i; if (i) { close(); map.setView([PLACES[i][1], PLACES[i][2]], PLACES[i][3]); } };
function jumpState() { const c = map.getCenter(); document.querySelectorAll('#jump [data-i]').forEach(b => { const p = PLACES[b.dataset.i]; b.setAttribute('aria-pressed', Math.abs(p[1] - c.lat) < 1.5 && Math.abs(p[2] - c.lng) < 2); }); }
if (!RECORDED) {
  $('sat').onclick = () => { satellite = !satellite; $('sat').setAttribute('aria-pressed', satellite); theme(); showAirports(); };
  $('me').onclick = () => map.locate({ setView: true, maxZoom: 9 });
  map.on('locationerror', () => { note = 'Your browser did not share a location.'; status(); setTimeout(() => { note = ''; }, 5000); });
}

// ---------- polling ----------
let timer, note = '', problem = '', info = null, busy = false, again = false;
function status() {
  const n = `${fmt(count)} aircraft in view`;
  if (RECORDED) { $('status').textContent = tape ? `${n}. Recorded ${tape.when}, not live` : 'Loading the recording'; return; }
  let s = note || problem;
  if (!s && info) s = info.ready < info.cells ? `${n}, loading area ${info.ready} of ${info.cells}` : info.partial ? `${n}. Zoom in to cover the edges` : `${n}, live`;
  $('status').textContent = s || 'Contacting the flight data feeds';
}
async function poll() {
  clearTimeout(timer);
  if (busy) { again = true; return; }
  if (document.hidden && !RECORDED) { timer = setTimeout(poll, 2000); return; }
  busy = true;
  try {
    const b = map.getBounds().pad(.08);
    const d = await source.aircraft([b.getWest(), Math.max(-89, b.getSouth()), b.getEast(), Math.min(89, b.getNorth())]);
    clock = d.now - Date.now() / 1000; info = d; take(d.aircraft);
    problem = d.error ? `Flight data feeds are not answering, retrying (${d.error})` : '';
  } catch (e) { problem = e instanceof TypeError ? 'Lost contact with the server, retrying' : e.message; }
  busy = false;
  if (!RECORDED || again) timer = setTimeout(poll, again ? 0 : info && info.ready < info.cells ? 1000 : 2000);
  again = false;
}
async function openHash() {
  const h = location.hash.slice(1).toLowerCase(); if (!h || h === selected) return;
  const p = airports.find(x => x[0].toLowerCase() === h);
  if (p) return openAirport(p, true);
  if (/^[0-9a-f]{6}$/.test(h)) {
    if (!planes.has(h)) take((await source.search(h).catch(() => [])).filter(a => a.hex === h));
    select(h, true);
  }
}
setInterval(() => { refresh(); status(); if (selected && !document.hidden) { drawLines(); if (follow) centreOn(); } }, 1000);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { theme(); showAirports(); });
new MutationObserver(() => { theme(); showAirports(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
addEventListener('hashchange', openHash);
addEventListener('resize', place);

async function start() {
  putFilters(); theme(); jumpState(); status(); requestAnimationFrame(draw);
  json('airports.json').then(a => { airports = a; showAirports(); if (!RECORDED) openHash(); }).catch(() => {});
  if (RECORDED) {
    try { tape = await json(RECORDED); } catch { $('status').textContent = 'The recording did not load. Reload the page to try again.'; return; }
    theme();
  }
  await poll();
  if (RECORDED && !location.hash && tape.feature) select(tape.feature, true);
}
start();
}
