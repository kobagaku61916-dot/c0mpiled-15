import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

// Requires the viewer running on localhost:5173; uses installed Chrome.
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://localhost:5173/?airspace=1&cam=top&debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__kuroReady && document.querySelector('#airspace-legend table'), null, { timeout: 60000 });
  const legend = page.locator('#airspace-legend');
  assert.match(await legend.innerText(), /空域候補メッシュ/);
  for (const altitude of ['60', '100', '140', 'all']) {
    await page.selectOption('#airspace-alt', altitude);
    const visible = await page.evaluate(() => window.__kuroDebug.scene.getObjectByName('airspace').children.filter(c => c.userData.alt_m !== undefined && c.visible).map(c => c.userData.alt_m));
    assert.deepEqual(visible.sort((a, b) => a - b), altitude === 'all' ? [60, 100, 140] : [Number(altitude)]);
  }
  for (const scenario of ['wind-0', 'wind-5', 'wind-10', 'static']) {
    await page.selectOption('#airspace-scenario', scenario);
    await page.waitForFunction(() => !document.querySelector('#airspace-scenario').disabled && document.querySelector('#airspace-status').textContent === '');
    const names = await page.evaluate(() => window.__kuroDebug.scene.getObjectByName('airspace').children.filter(c => c.userData.alt_m !== undefined && c.visible).map(c => c.name));
    assert.equal(names.length, 3);
    assert.ok(names.every(name => name.startsWith(`airspace-${scenario}-`)));
  }
  await page.click('#airspacebtn');
  assert.equal(await page.evaluate(() => window.__kuroDebug.scene.getObjectByName('airspace').visible), false);
  await page.click('#airspacebtn');
  await page.selectOption('#airspace-alt', '100');
  await mkdir('factory/logs/run-airspace', { recursive: true });
  await page.screenshot({ path: 'factory/logs/run-airspace/preview.png' });
  assert.deepEqual(errors, []);
  console.log('PASS: altitude, wind scenarios, toggle, no page errors; screenshot factory/logs/run-airspace/preview.png');
} finally {
  await browser.close();
}
