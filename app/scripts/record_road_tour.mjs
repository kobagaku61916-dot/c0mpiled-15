import { spawn } from 'node:child_process';
import { mkdir, rename, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('../../', import.meta.url));
const base = process.env.KURO_VIEWER_URL || 'http://localhost:5173';
const directory = path.join(root, 'factory/logs/video');
const stem = `kuro-carriageway-ramps-${new Date().toISOString().replace(/[:.]/g, '-')}`;
let server, browser;
async function ready() {
  try { return (await fetch(base, { signal: AbortSignal.timeout(1000) })).ok; } catch { return false; }
}
async function run(command, args) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${command}: ${code}\n${stderr}`)));
  });
}
try {
  await mkdir(directory, { recursive: true });
  if (!await ready()) {
    if (process.env.KURO_VIEWER_URL) throw new Error('Configured viewer URL is unavailable');
    server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'app', '--port', '5173'],
      { cwd: root, windowsHide: true, stdio: 'ignore' });
    for (let i = 0; i < 60 && !await ready(); i++) await new Promise(resolve => setTimeout(resolve, 500));
    if (!await ready()) throw new Error('Vite did not start');
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1,
    recordVideo: { dir: directory, size: { width: 1920, height: 1080 } } });
  const page = await context.newPage();
  const recordingStarted = Date.now();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const url = `${base}/?net=roads&airspaceData=expanded&debug=1&shot=1`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__kuroReady && window.__kuroRoadRoutesReady && window.__kuroDebug?.roadRoutes,
    null, { timeout: 120000 });
  const capture = await page.evaluate(async () => {
    const debug = window.__kuroDebug, roads = debug.roadRoutes;
    if (window.__kuroPerf?.drone_model !== 'drone.glb') throw new Error('Official GLB model must be loaded before recording');
    if (roads.ports.length !== 120 || roads.data.summary.port_pair_successes !== 4971) throw new Error('Latest dataset required');
    await roads.setAltitude('ramp140');
    const route = roads.matchingRoutes.find(r => r.id === 'RAMP140-P01-P03');
    if (route?.status !== 'success') throw new Error('Ramp example unavailable');
    await roads.setAltitude('primary');
    debug.scene.getObjectByName('legacy-network').visible = false;
    const style = document.createElement('style');
    style.textContent = `#side,#legend,#controls,#badge,#aco-legend,#export-menu{display:none!important}#app{display:block!important}#stage{width:100vw;height:100vh}#attrib{bottom:54px!important}.film-top{position:fixed;top:0;left:0;right:0;padding:30px 38px 48px;background:linear-gradient(#07121eee,transparent);color:white;pointer-events:none;font-family:"Yu Gothic",system-ui,sans-serif}.film-kicker{font-size:15px;letter-spacing:.12em;color:#b2e3ed}.film-top h1{margin:8px 0;font-size:34px}.film-top p{margin:6px 0;font-size:19px;color:#e1edf3}.film-bottom{position:fixed;bottom:0;left:0;right:0;padding:14px 38px;background:#07121ef5;color:#e0edf3;font:16px "Yu Gothic",system-ui,sans-serif}.film-profile{position:fixed;right:34px;bottom:88px;width:420px;background:#081826ed;color:white;border:1px solid #477081;border-radius:9px;padding:16px 20px;font:15px "Yu Gothic",system-ui,sans-serif}.film-profile svg{width:420px;height:115px;display:block}.film-progress{position:fixed;bottom:0;left:0;height:3px;background:#58dfd5;width:0}`;
    style.textContent += '.film-red-note{position:fixed;right:34px;top:32px;padding:9px 13px;background:#07121edb;color:#f7c8c8;font:15px "Yu Gothic",system-ui,sans-serif}';
    document.head.append(style);
    const redNote = document.createElement('div');
    redNote.className = 'film-red-note';
    redNote.textContent = 'Red buildings show collisions with the legacy SPEC route; they do not assess the new routes.';
    document.body.append(redNote);
    const overlay = document.createElement('div');
    overlay.innerHTML = '<div class="film-top"><div class="film-kicker">KŪRO / CARRIAGEWAY ROUTE STUDY</div><h1 id="film-title"></h1><p id="film-detail"></p><p id="film-sub"></p></div><div class="film-profile" id="film-profile">Assumed altitude profile / route progress<svg viewBox="0 0 420 115" id="film-chart"></svg><div id="film-height"></div></div><div class="film-bottom">Candidate route visualization only; no actual flight. The 10% grade is assumed. Permits, aircraft performance, takeoff and landing, and simultaneous operations remain unverified.</div><div class="film-progress" id="film-progress"></div>';
    document.body.append(overlay);
    window.dispatchEvent(new Event('resize'));
    const distance = [0];
    for (let i = 1; i < route.points.length; i++) distance.push(distance.at(-1) + Math.hypot(...route.points[i].map((v, j) => v - route.points[i - 1][j])));
    const coords = route.points.map((p, i) => `${35 + distance[i] / distance.at(-1) * 370},${100 - (p[1] - 100) * 1.8}`).join(' ');
    document.getElementById('film-chart').innerHTML = `<line x1="35" y1="100" x2="405" y2="100" stroke="#557380"/><line x1="35" y1="28" x2="405" y2="28" stroke="#557380" stroke-dasharray="4 4"/><text x="0" y="104" fill="white" font-size="12">100m</text><text x="0" y="32" fill="white" font-size="12">140m</text><polyline points="${coords}" fill="none" stroke="#ff9bd0" stroke-width="3"/><line id="film-cursor" x1="35" y1="15" x2="35" y2="105" stroke="white" stroke-width="2"/>`;
    const captions = {
      overview: ['New route candidates above carriageways', '120 candidate sites / 4,971 primary routes', 'Real Shibuya PLATEAU data. The screen samples 100 routes.'],
      approach: ['From primary routes to sloped climb and descent candidates', 'Change altitude while retaining the same carriageway attachment points', 'A separate search result from the legacy SPEC G/F/T/H demo'],
      ramp: ['100m → 140m → 100m', 'Climb, cruise, and descend along roads / maximum grade 10%', 'RAMP140-P01-P03: 400 m horizontal distance for a 40 m altitude change'],
      follow: ['Follow a sloped climb and descent route', 'Keep the original carriageway route and check building and official-zone intersections', 'Time-compressed route tracking. The aircraft is enlarged for visibility.'],
      profile: ['Change altitude along the route without moving its endpoints', 'Carriageway attachment → 140 m cruise → carriageway attachment', 'This is not a rooftop takeoff or landing connection. Turn performance is unverified.'],
      closing: ['4,448 sloped climb and descent candidates', '2,138 routes cruising at 60 m / 2,310 at 140 m', 'The screen samples 100 routes cruising at 140 m. This does not indicate operating capacity.'],
    };
    let chapter = '';
    const { createRoadTour } = await import('./tour.js');
    const tour = createRoadTour({ ...debug, roadRoutes: roads, route, droneModel: debug.drones.values().next().value?.model,
      onFrame: state => {
        if (chapter !== state.chapter) {
          chapter = state.chapter;
          const text = captions[chapter];
          document.getElementById('film-title').textContent = text[0];
          document.getElementById('film-detail').textContent = text[1];
          document.getElementById('film-sub').textContent = text[2];
        }
        document.getElementById('film-profile').style.display = ['ramp', 'follow', 'profile'].includes(chapter) ? 'block' : 'none';
        document.getElementById('film-height').textContent = state.height == null ? 'Altitude above assumed ground / actual AGL unverified' : `Assumed altitude at tracked point ${state.height.toFixed(1)} m`;
        const x = 35 + (state.progress || 0) * 370;
        document.getElementById('film-cursor').setAttribute('x1', x);
        document.getElementById('film-cursor').setAttribute('x2', x);
        document.getElementById('film-progress').style.width = `${state.time / 48 * 100}%`;
      } });
    window.__KURO_ROAD_TOUR_DONE = false;
    const began = performance.now(), startedAt = Date.now();
    function tick() {
      const elapsed = (performance.now() - began) / 1000;
      tour.update(elapsed);
      if (elapsed >= tour.duration) window.__KURO_ROAD_TOUR_DONE = true;
      else requestAnimationFrame(tick);
    }
    tick();
    return { startedAt, duration: tour.duration, routeId: route.id, ports: roads.ports.length,
      primarySuccesses: roads.data.summary.port_pair_successes, droneModel: window.__kuroPerf?.drone_model };
  });
  await page.waitForFunction(() => window.__KURO_ROAD_TOUR_DONE === true, null, { timeout: 70000 });
  const video = page.video();
  await context.close();
  const raw = path.join(directory, `${stem}-raw.webm`);
  await rename(await video.path(), raw);
  if (errors.length) throw new Error(errors.join('\n'));
  const preRoll = Math.max(0, (capture.startedAt - recordingStarted) / 1000);
  const mp4 = path.join(directory, `${stem}.mp4`);
  await run(process.env.FFMPEG || 'ffmpeg', ['-y', '-ss', String(preRoll), '-i', raw, '-t', String(capture.duration),
    '-an', '-vf', 'fps=25', '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
  const inputSha256 = {};
  for (const name of ['road-ports.json', 'road-routes.json', 'road-route-ramps.json']) {
    inputSha256[name] = createHash('sha256').update(await readFile(path.join(root, 'app/public/airspace-expanded', name))).digest('hex');
  }
  const metadata = { ...capture, generatedAt: new Date().toISOString(), dataDirectory: 'airspace-expanded', url,
    width: 1920, height: 1080, fps: 25, preRollSeconds: preRoll, output: mp4, rawCapture: raw, inputSha256,
    notice: 'Route visualization, not actual flight or approved aircraft operation; model enlarged and traversal time compressed' };
  await writeFile(path.join(directory, `${stem}.json`), JSON.stringify(metadata, null, 2));
  console.log(JSON.stringify(metadata, null, 2));
} finally {
  await browser?.close();
  server?.kill();
}
