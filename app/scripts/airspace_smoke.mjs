import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

// Requires the viewer running on localhost:5173; uses installed Chrome.
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const base = process.env.KURO_VIEWER_URL || 'http://localhost:5173';
  await page.goto(`${base}/?airspace=1&cam=top&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__kuroReady && document.querySelector('#airspace-legend table'), null, { timeout: 60000 });
  const legend = page.locator('#airspace-legend');
  assert.match(await legend.innerText(), /candidate airspace mesh/);
  assert.equal(await page.locator('#airspace-mode').inputValue(), 'conditional');
  assert.equal(await page.locator('#airspace-scenario-label').isVisible(), false);
  for (const altitude of ['60', '100', '140', 'all']) {
    await page.selectOption('#airspace-alt', altitude);
    const visible = await page.evaluate(() => window.__kuroDebug.scene.getObjectByName('airspace').children.filter(c => c.userData.alt_m !== undefined && c.visible).map(c => c.userData.alt_m));
    assert.deepEqual(visible.sort((a, b) => a - b), altitude === 'all' ? [60, 100, 140] : [Number(altitude)]);
  }
  await page.selectOption('#airspace-mode', 'conservative');
  await page.waitForFunction(() => !document.querySelector('#airspace-mode').disabled);
  assert.equal(await page.locator('#airspace-scenario-label').isVisible(), true);
  for (const scenario of ['wind-0', 'wind-5', 'wind-10', 'static']) {
    await page.selectOption('#airspace-scenario', scenario);
    await page.waitForFunction(() => !document.querySelector('#airspace-scenario').disabled && document.querySelector('#airspace-status').textContent === '');
    const names = await page.evaluate(() => window.__kuroDebug.scene.getObjectByName('airspace').children.filter(c => c.userData.alt_m !== undefined && c.visible).map(c => c.name));
    assert.equal(names.length, 3);
    assert.ok(names.every(name => name.startsWith(`airspace-conservative-${scenario}-`)));
  }
  await page.selectOption('#airspace-mode', 'conditional');
  await page.waitForFunction(() => !document.querySelector('#airspace-mode').disabled);
  await page.selectOption('#airspace-alt', '100');
  const dataPath = new URL('../public/airspace-expanded/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', dataPath), 'utf8'));
  const layer = manifest.modes.find(m => m.id === 'conditional').layers.find(l => l.alt_m === 100);
  const cells = await readFile(new URL(layer.file, dataPath));
  let target, nearest = Infinity;
  cells.forEach((cls, index) => {
    if (cls !== 4) return;
    const x = manifest.x0 + (index % manifest.nx + 0.5) * manifest.cell_m;
    const z = manifest.z0 + (Math.floor(index / manifest.nx) + 0.5) * manifest.cell_m;
    if (x * x + z * z < nearest) { nearest = x * x + z * z; target = { x, z }; }
  });
  assert.ok(target);
  const inspected = await page.evaluate(({ x, z }) => window.__kuroDebug.airspace.inspectCell(x, z, 100), target);
  assert.equal(inspected.class, 4);
  for (const reason of ['AUTHORIZATION_UNVERIFIED', 'AIRCRAFT_ENVELOPE_UNVERIFIED', 'REGULATORY_COVERAGE_UNVERIFIED']) assert.ok(inspected.reasons.includes(reason));
  const screen = await page.evaluate(({ x, z }) => {
    const { THREE, camera } = window.__kuroDebug;
    const p = new THREE.Vector3(x, 100, -z).project(camera);
    const rect = document.querySelector('#stage canvas').getBoundingClientRect();
    return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
  }, target);
  await page.mouse.click(screen.x, screen.y);
  assert.match(await page.locator('#airspace-cell').innerText(), /permissions and approvals are unverified/);
  assert.match(await page.locator('#airspace-cell').innerText(), /temporary-zone/);
  await page.click('#airspacebtn');
  assert.equal(await page.evaluate(() => window.__kuroDebug.scene.getObjectByName('airspace').visible), false);
  await page.click('#airspacebtn');
  await page.selectOption('#airspace-alt', '100');
  await mkdir('factory/logs/run-airspace', { recursive: true });
  await page.screenshot({ path: 'factory/logs/run-airspace/preview.png' });
  assert.deepEqual(errors, []);
  console.log('PASS: modes, altitude, wind, candidate reasons, cell click, toggle, no page errors; screenshot factory/logs/run-airspace/preview.png');
} finally {
  await browser.close();
}
