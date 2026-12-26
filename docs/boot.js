// Works out where data comes from, then starts the app:
//   1. our own server (node server.js), 2. a source saved in this browser, 3. the recording.
import { connect, DIRECT } from './live.js';

const $ = id => document.getElementById(id);
const read = () => { try { return JSON.parse(localStorage.getItem('ft.source')); } catch { return null; } };

async function hasServer() {
  try {
    const r = await fetch('api/aircraft?bbox=0,0,1,1');
    return r.ok && Array.isArray((await r.json()).aircraft);
  } catch { return false; }
}

if (!await hasServer()) {
  const saved = read();
  if (saved) window.LIVE = connect(saved);
  else window.RECORDED = 'recorded.json';

  const box = $('connect');
  $('liveBtn').hidden = false;
  $('liveBtn').textContent = saved ? 'Data source' : 'Go live';
  $('forget').hidden = !saved;
  $('liveBtn').onclick = () => box.showModal();
  $('cancel').onclick = () => box.close();
  $('forget').onclick = () => { localStorage.removeItem('ft.source'); location.reload(); };
  $('connectForm').onsubmit = async e => {
    e.preventDefault();
    const v = $('sourceValue').value.trim(), msg = $('connectMsg');
    let source;
    if (/^https:\/\//i.test(v)) source = { base: new URL(v).origin, key: null };
    else if (/^[\w.~+/=-]{8,200}$/.test(v)) source = { base: DIRECT, key: v };
    else { msg.textContent = 'Paste an airplanes.live key, or a relay address starting with https://'; return; }
    msg.textContent = 'Testing the connection';
    try {
      const r = await fetch(`${source.base}/v2/point/40.7/-73.9/50`, { headers: source.key ? { 'X-API-Key': source.key } : {}, signal: AbortSignal.timeout(12_000) });
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'It was refused. Check the key or address.' : `It answered with error ${r.status}. Try again shortly.`);
      const d = await r.json();
      if (!Array.isArray(d.ac ?? d.aircraft)) throw new Error('It answered, but not with flight data.');
      localStorage.setItem('ft.source', JSON.stringify(source));
      location.reload();
    } catch (err) { msg.textContent = err instanceof TypeError ? 'Could not reach it. Check the address and your connection.' : err.message; }
  };
}
const s = document.createElement('script'); s.src = 'app.js'; document.body.append(s);
