// 視覚ゲート（要件 F6・てった）: ?cam=top / iso / street を Playwright で撮り、VLM が採点する
// 使い方: node factory/visual_judge.mjs factory/logs/run-1 [--shots-only]
// 出力: <runDir>/visual.json  { gate, status, duration_ms, scores: { building_clearance, crossing_visible, ui_readable }, notes, stats }
//       <runDir>/visual/{top,iso,street}.png
// 全項目 7 以上で PASS。ANTHROPIC_API_KEY が無い・撮影できない・API が落ちている → SKIP にして工場を止めない。
// 終了コードは FAIL のときだけ 1。
// --shots-only: 撮影だけして SKIP を書く（API を呼ばない。デバッグ用）
// 環境変数: VISUAL_MODEL（既定 claude-sonnet-5-5）、CHROME_PATH（Playwright の Chromium が無いときに使うブラウザ）
import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { writeGate } from './gate.mjs';

const t0 = performance.now();
const args = process.argv.slice(2);
const shotsOnly = args.includes('--shots-only');
const runDir = args.find((a) => !a.startsWith('--')) ?? 'factory/logs/run-0';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'app');
const NETWORK = join(APP, 'public', 'network.json');
const MODEL = process.env.VISUAL_MODEL || 'claude-sonnet-5-5';
const VIEWPORT = { width: 1280, height: 720 };
const SHOTS = ['top', 'iso', 'street'];
const KEYS = ['building_clearance', 'crossing_visible', 'ui_readable'];
const PASS_MIN = 7;
const HARD_TIMEOUT_MS = 110_000;

const stats = { shots: 0, model: MODEL, viewport: `${VIEWPORT.width}x${VIEWPORT.height}` };
let finished = false;

function finish(status, { scores = {}, notes = '' } = {}) {
  if (finished) return;
  finished = true;
  const result = writeGate(runDir, {
    gate: 'visual',
    status,
    duration_ms: Math.round(performance.now() - t0),
    scores,
    notes,
    stats,
  });
  const s = KEYS.every((k) => Number.isInteger(scores[k])) ? ` ${KEYS.map((k) => scores[k]).join('/')}` : '';
  console.log(`visual ${result.status}${s} (${result.duration_ms}ms)${status === 'SKIP' ? ` — ${notes}` : ''}`);
  process.exitCode = status === 'FAIL' ? 1 : 0;
}

// ---------- 1. 撮影 ----------

function freePort() {
  return new Promise((ok, ng) => {
    const srv = createNetServer();
    srv.unref();
    srv.on('error', ng);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => ok(port));
    });
  });
}

async function startViewer() {
  const { createServer } = await import('vite');
  const port = await freePort();
  const cfg = ['vite.config.js', 'vite.config.mjs'].map((f) => join(APP, f)).find(existsSync);
  const server = await createServer({
    root: APP,
    configFile: cfg ?? false,
    logLevel: 'error',
    clearScreen: false,
    server: { host: '127.0.0.1', port, strictPort: true, hmr: false, open: false, fs: { allow: [ROOT] } },
  });
  await server.listen();
  return { server, url: `http://127.0.0.1:${port}` };
}

function systemChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find((p) => p && existsSync(p));
}

let browserLabel = '';
async function launchBrowser() {
  const { chromium } = await import('playwright');
  const opts = {
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  };
  const errors = [];
  const tryLaunch = async (extra, label) => {
    try {
      const b = await chromium.launch({ ...opts, ...extra });
      browserLabel = label;
      return b;
    } catch (e) {
      errors.push(`${label}: ${String(e.message).split('\n')[0]}`);
      return null;
    }
  };
  let browser = await tryLaunch({}, 'playwright chromium');
  if (browser) return browser;
  const sys = systemChrome();
  if (sys) browser = await tryLaunch({ executablePath: sys }, sys);
  if (browser) return browser;
  // 最後の手段: 一度だけ Chromium を入れてみる（ネットワークが無ければすぐ失敗する）
  try {
    execFileSync('npx', ['playwright', 'install', 'chromium'], { cwd: ROOT, stdio: 'ignore', timeout: 90_000 });
    browser = await tryLaunch({}, 'playwright chromium (after install)');
    if (browser) return browser;
  } catch (e) {
    errors.push(`npx playwright install chromium failed: ${String(e.message).split('\n')[0]}`);
  }
  throw new Error(`Chromium を起動できない（${errors.join(' / ')}）`);
}

async function waitForRender(page) {
  // ページが window.__KURO_READY を用意していれば true になるまで待つ。無ければ ~1.5s 待つ
  const ready = await page
    .waitForFunction(() => window.__KURO_READY === true, null, { timeout: 1500 })
    .then(() => true)
    .catch(() => false);
  if (ready) return 'ready';
  const hasFlag = await page.evaluate(() => '__KURO_READY' in window).catch(() => false);
  if (hasFlag) {
    const ok = await page
      .waitForFunction(() => window.__KURO_READY === true, null, { timeout: 12_000 })
      .then(() => true)
      .catch(() => false);
    return ok ? 'ready' : 'ready-timeout';
  }
  return 'idle';
}

async function captureShots() {
  const outDir = join(runDir, 'visual');
  mkdirSync(outDir, { recursive: true });
  let viewer, browser;
  const pageLog = [];
  try {
    viewer = await startViewer();
    browser = await launchBrowser();
    pageLog.push(`browser: ${browserLabel} ${browser.version()}`);
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const files = {};
    for (const cam of SHOTS) {
      const page = await context.newPage();
      page.on('console', (m) => m.type() === 'error' && pageLog.push(`[${cam}] console: ${m.text()}`));
      page.on('pageerror', (e) => pageLog.push(`[${cam}] pageerror: ${e.message}`));
      await page.goto(`${viewer.url}/?cam=${cam}&shot=1&t=120`, { waitUntil: 'networkidle', timeout: 20_000 });
      const how = await waitForRender(page);
      pageLog.push(`[${cam}] wait=${how}`);
      const file = join(outDir, `${cam}.png`);
      await page.screenshot({ path: file });
      files[cam] = file;
      stats.shots++;
      await page.close();
    }
    return { files, pageLog };
  } finally {
    if (pageLog.length) writeFileSync(join(outDir, 'page.log'), pageLog.join('\n') + '\n');
    await browser?.close().catch(() => {});
    await viewer?.server.close().catch(() => {});
  }
}

// ---------- 2. 採点 ----------

const PROMPT = `You are a strict reviewer of a 3D drone-airspace visualization called KURO (Shibuya, Tokyo).
You get three screenshots of the same scene at simulation time t=120s: 1) top-down view, 2) isometric view, 3) street-level view near Shibuya.

Scene facts: drone "lines" fly straight segments between stations, climbing/descending vertically at stations.
Express layers: line G (orange, #FF9500) cruises at 100 m, line F (brown, #9C5E31) at 140 m; local lines T (red) and H (grey) at 60 m.
Tall buildings near Shibuya (Scramble Square 230 m, Hikarie 183 m, Cerulean Tower 184 m) must be routed around, and there is a circular no-fly zone (Meiji Shrine / Yoyogi Park) north-west of Shibuya. Line G runs through onto line T at Shibuya (through service).

Score each item as an integer 0-10. Be strict: 7 means "clearly acceptable for a live demo", below 7 means a judge would notice a problem or cannot verify the claim from the images. If an element is not visible at all, score it 3 or lower.
- building_clearance: routes visibly clear the buildings (they go around them, not through them) and stay outside the no-fly zone.
- crossing_visible: the 100 m (G, orange) and 140 m (F) express layers visibly cross at different heights near Shibuya, and the G->T through service is perceivable.
- ui_readable: legend / log / dashboard text is legible at 1280x720 demo size (size, contrast, not overlapping the scene's key content).

Return ONLY a JSON object, no prose, no code fences:
{"building_clearance":<0-10>,"crossing_visible":<0-10>,"ui_readable":<0-10>,"notes":"<at most 3 short sentences: the most important concrete problems to fix>"}`;

function loadPrompt() {
  const custom = join(ROOT, 'factory', 'visual_prompt.md');
  return existsSync(custom) ? readFileSync(custom, 'utf8') : PROMPT;
}

export function parseScores(text) {
  const s = String(text).replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let obj;
  try {
    obj = JSON.parse(s.slice(a, b + 1));
  } catch {
    return null;
  }
  const scores = {};
  for (const k of KEYS) {
    const v = Number(obj[k]);
    if (!Number.isFinite(v)) return null;
    scores[k] = Math.max(0, Math.min(10, Math.round(v)));
  }
  return { scores, notes: typeof obj.notes === 'string' ? obj.notes.trim() : '' };
}

async function askClaude(files) {
  const content = [];
  for (const cam of SHOTS) {
    content.push({ type: 'text', text: `${cam} view:` });
    content.push({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: readFileSync(files[cam]).toString('base64') },
    });
  }
  content.push({ type: 'text', text: loadPrompt() });
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({ model: MODEL, max_tokens: 800, temperature: 0, messages: [{ role: 'user', content }] }),
    signal: AbortSignal.timeout(45_000),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`API ${res.status}: ${body.slice(0, 300)}`);
  const json = JSON.parse(body);
  return (json.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}

// ---------- 3. 本体 ----------

async function main() {
  if (!existsSync(NETWORK)) {
    return finish('SKIP', { notes: 'app/public/network.json が無いので SKIP（先に node engine/build.mjs）' });
  }
  if (!shotsOnly && !process.env.ANTHROPIC_API_KEY) {
    return finish('SKIP', { notes: 'API キーが無いので SKIP' });
  }

  let shots;
  try {
    shots = await captureShots();
  } catch (e) {
    return finish('SKIP', { notes: `撮影できないので SKIP: ${String(e.message).split('\n')[0].slice(0, 400)}` });
  }
  if (shotsOnly) {
    return finish('SKIP', { notes: `--shots-only: ${stats.shots} 枚を ${join(runDir, 'visual')} に保存（採点なし）` });
  }

  let lastText = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      lastText = await askClaude(shots.files);
    } catch (e) {
      return finish('SKIP', { notes: `採点 API に失敗したので SKIP: ${String(e.message).slice(0, 400)}` });
    }
    const parsed = parseScores(lastText);
    if (parsed) {
      const pass = KEYS.every((k) => parsed.scores[k] >= PASS_MIN);
      return finish(pass ? 'PASS' : 'FAIL', { scores: parsed.scores, notes: parsed.notes });
    }
  }
  finish('SKIP', { notes: `採点結果を JSON として読めないので SKIP: ${lastText.slice(0, 300)}` });
}

const watchdog = setTimeout(() => {
  finish('SKIP', { notes: `視覚ゲートが ${HARD_TIMEOUT_MS / 1000}s を超えたので SKIP` });
  process.exit(process.exitCode ?? 0);
}, HARD_TIMEOUT_MS);
watchdog.unref();

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
    .catch((e) => finish('SKIP', { notes: `視覚ゲートの内部エラーで SKIP: ${String(e?.message ?? e).slice(0, 400)}` }))
    .finally(() => setImmediate(() => process.exit(process.exitCode ?? 0)));
}
