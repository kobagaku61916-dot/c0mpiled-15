import { spawn } from 'node:child_process';
import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

// Latest road/ramp dataset is the default. Original SPEC choreography is opt-in.
if (!process.argv.includes('--legacy')) {
  await import('./record_road_tour.mjs');
  process.exit(0);
}

const root = fileURLToPath(new URL('../../', import.meta.url));
const base = 'http://localhost:5173';
const videoDir = path.join(root, 'factory', 'logs', 'video');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = path.join(videoDir, `spec-legacy-tour-${stamp}.webm`);
let server;
let browser;

async function serverReady() {
  try {
    const response = await fetch(base, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch { return false; }
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    if (await serverReady()) return;
    if (server?.exitCode != null) throw new Error(`Vite exited with code ${server.exitCode}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Vite did not become ready on port 5173');
}

try {
  await mkdir(videoDir, { recursive: true });
  if (!await serverReady()) {
    const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
    server = spawn(process.execPath, [vite, 'app', '--port', '5173'], { cwd: root, stdio: 'ignore' });
    await waitForServer();
  }

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1, recordVideo: { dir: videoDir, size: { width: 1920, height: 1080 } } });
  const page = await context.newPage();
  await page.goto(`${base}/?cam=iso&tour=1&shot=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  let done = false;
  try {
    await page.waitForFunction(() => window.__KURO_TOUR_DONE === true, null, { timeout: 70000, polling: 100 });
    done = true;
  } catch (error) {
    if (!/Timeout/.test(String(error))) throw error;
  }
  const video = page.video();
  await context.close();
  await rename(await video.path(), output);
  console.log(`${done ? 'Tour completed' : '70-second limit reached'}: ${output}`);
} finally {
  await browser?.close();
  if (server) {
    server.kill();
  }
}
