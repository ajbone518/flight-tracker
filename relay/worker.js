// Cloudflare Worker: passes flight lookups from your page to adsb.fi, adding the
// header browsers need. Only answers flight-data paths, and only for your page.
const PAGE = 'https://ajbone518.github.io';

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin');
    if (request.method !== 'GET' || origin !== PAGE) return new Response('Not allowed', { status: 403 });
    const headers = { 'Access-Control-Allow-Origin': PAGE, 'Content-Type': 'application/json', Vary: 'Origin' };
    const path = new URL(request.url).pathname;
    const point = /^\/v2\/point\/(-?[\d.]{1,8})\/(-?[\d.]{1,8})\/(\d{1,3})$/.exec(path);
    const find = /^\/v2\/(callsign|reg|hex)\/([A-Za-z0-9-]{2,10})$/.exec(path);
    if (!point && !find) return new Response('{"error":"Not found"}', { status: 404, headers });
    const target = point ? `v3/lat/${point[1]}/lon/${point[2]}/dist/${Math.min(250, point[3])}`
      : `v2/${find[1] === 'reg' ? 'registration' : find[1]}/${find[2]}`;
    const r = await fetch(`https://opendata.adsb.fi/api/${target}`, {
      headers: { 'User-Agent': 'flight-tracker-relay/1.0' }, cf: { cacheTtl: 3, cacheEverything: true },
    });
    return new Response(r.body, { status: r.status, headers });
  },
};
