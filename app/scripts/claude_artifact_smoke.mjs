import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const artifact = path.resolve(here, '../public/airspace/kuro-claude-artifact.html');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 850 }, deviceScaleFactor: 1 });
  const errors = [];
  const external = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/^https?:/.test(r.url())) external.push(r.url()); });
  await page.goto(pathToFileURL(artifact).href);
  const ready = await page.evaluate(() => window.__kuroArtifactReady);
  assert.ok(ready?.ports >= 1, 'Artifact needs port candidates');
  assert.ok(ready?.routes >= 1, 'Artifact needs successful routes');
  assert.deepEqual(ready.meshLayers.sort(), ['100', '140', '60']);
  await page.locator('#mesh-layer').selectOption('60');
  assert.match(await page.locator('#hud').innerText(), /メッシュ 60 m/);
  assert.equal(await page.locator('#port-filter option').count(), ready.ports + 1);
  assert.equal(await page.locator('#route-select option').count(), ready.routes + 1);
  await page.locator('#route-select').selectOption({ index: 1 });
  assert.match(await page.locator('#detail').innerText(), /経路長/);
  await page.locator('#route-select').selectOption('');
  await page.locator('#port-filter').selectOption({ index: 1 });
  assert.match(await page.locator('#detail').innerText(), /需要代理スコア/);
  const canvas = page.locator('canvas');
  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 500 && box.height > 500);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2 + 30);
  await page.mouse.up();
  await page.mouse.wheel(0, -250);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  const screenshot = path.join(os.tmpdir(), 'kuro-claude-artifact-smoke.png');
  await page.screenshot({ path: screenshot });
  console.log(JSON.stringify({ ...ready, screenshot, offline: true }));
} finally {
  await browser.close();
}
