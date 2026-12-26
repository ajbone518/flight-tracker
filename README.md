# Flight tracker

A live aircraft map in the style of Flightradar24. No accounts, API keys or `npm install`.

## Run it

1. Install [Node.js](https://nodejs.org) 20 or newer.
2. In this folder, run `node server.js`.
3. Open http://localhost:3000.

To open it from a phone on the same Wi-Fi, start it with `HOST=0.0.0.0 node server.js` and visit
`http://<your computer's IP>:3000`. `PORT` changes the port. (PowerShell: `$env:HOST="0.0.0.0"; node server.js`.)
"Near me" only works on `localhost` or over HTTPS, because browsers restrict location access.

## Host it on GitHub Pages

In the repository: Settings, Pages, "Deploy from a branch", branch `main`, folder `/docs`, Save.
GitHub Pages cannot run `server.js`, so the page opens with a recording. Tap **Go live** and connect one of:

- **An airplanes.live API key**, requested from [airplanes.live](https://airplanes.live). It is saved only in your browser. Never commit it.
- **A relay**: create a Cloudflare Worker, paste in `relay/worker.js`, check that `PAGE` is your own
  `https://<name>.github.io` (no path), deploy, then paste the Worker's address into the page.
  It uses adsb.lol, because adsb.fi blocks requests from Cloudflare Workers.

## How it works

The collector (`docs/collector.js`) divides the world into cells, asks a community ADS-B feed for the cells people are looking at
(one request about every 1.3 seconds), and shares the result between all open tabs. The page projects each
aircraft along its heading between reports. Trails are built from what your server has seen since it started.

A city-sized view refreshes every few seconds. A continent-sized view fills in over about 30 seconds,
and beyond 24 cells only the middle of the view is loaded.

## Limits

- Coverage depends on volunteer receivers: dense over North America and Europe, thin over oceans, Africa and parts of Asia.
- Routes are looked up by callsign and can be missing or out of date. Listings that don't match the aircraft's position are flagged.
- No departure boards, delays or flight history, which come from paid airline and airport data.
- Not for navigation or safety use.

## Data and terms

| What | Source | Terms |
|---|---|---|
| Positions | [adsb.fi](https://github.com/adsbfi/opendata), falling back to [adsb.lol](https://www.adsb.lol) | adsb.fi: personal, non-commercial use, credit required. adsb.lol: ODbL |
| Positions with your key | [airplanes.live](https://airplanes.live) | See its site |
| Routes | [adsbdb](https://www.adsbdb.com) | Free public API |
| Street map | [OpenFreeMap](https://openfreemap.org), OpenStreetMap | Credit required |
| Satellite | [EOxCloudless](https://cloudless.eox.at) 2024 | CC BY-NC-SA 4.0, non-commercial |
| Airports | [OurAirports](https://ourairports.com/data/) | Public domain |

Running this as a public or commercial site would need different agreements for positions and imagery.

Tests: `node --test`
