import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { gunzipSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const artifact = process.env.KURO_ARTIFACT_PATH || path.resolve(here, '../public/airspace/kuro-claude-artifact.html');
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1365, height: 850 }, deviceScaleFactor: 1 });
  const errors = [];
  const external = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (/^https?:/.test(r.url())) external.push(r.url()); });
  await page.goto(pathToFileURL(artifact).href);
  await page.waitForFunction(() => window.__kuroArtifactReady);
  await settle(page);
  const ready = await page.evaluate(() => window.__kuroArtifactReady);
  assert.ok(ready?.ports >= 1, 'Artifact needs port candidates');
  assert.ok(ready?.routes >= 1, 'Artifact needs successful routes');
  const embedded = await page.evaluate(() => JSON.parse(document.getElementById('kuro-data').textContent));
  assert.equal(ready.connectors, embedded.connectors.length);
  assert.ok(ready.connectors > 0, 'Artifact includes model-clear site connection candidates');
  assert.ok((await page.evaluate(() => window.__kuroArtifactDebug.snapshot().visibleConnectorIds)).length > 0);
  await page.locator('#site-connectors').uncheck();
  await settle(page);
  assert.deepEqual(await page.evaluate(() => window.__kuroArtifactDebug.snapshot().visibleConnectorIds), []);
  await page.locator('#site-connectors').check();
  await settle(page);
  assert.deepEqual(ready.meshLayers.sort(), ['100', '140', '60']);
  await page.locator('#mesh-layer').selectOption('60');
  await settle(page);
  assert.match(await page.locator('#hud').innerText(), /mesh 60 m/);
  assert.equal(await page.locator('#port-filter option').count(), ready.ports + 1);
  assert.equal(await page.locator('#route-select option').count(), Math.min(200, ready.routes) + 1);
  await page.locator('#route-select').selectOption({ index: 1 });
  assert.match(await page.locator('#detail').innerText(), /Route length/);
  await page.locator('#route-select').selectOption('');
  await page.locator('#port-filter').selectOption({ index: 1 });
  assert.match(await page.locator('#detail').innerText(), /Demand proxy score/);
  const expectedPortRoutes = await page.evaluate(() => {
    const data = JSON.parse(document.getElementById('kuro-data').textContent);
    const id = document.getElementById('port-filter').value;
    return data.routes.filter(route => route.from === id || route.to === id).length;
  });
  assert.equal(await page.evaluate(() => window.__kuroArtifactDebug.snapshot().matchedCount), expectedPortRoutes);
  await page.locator('#port-filter').selectOption('');
  const lastRoute = await page.evaluate(() => JSON.parse(document.getElementById('kuro-data').textContent).routes.at(-1));
  await page.locator('#route-search').fill(lastRoute.id);
  assert.equal(await page.locator('#route-select option').count(), 2, 'search reaches routes outside the capped option list');
  await page.locator('#route-select').selectOption(lastRoute.id);
  await page.locator('#route-search').fill('');
  assert.equal(await page.locator('#route-select').inputValue(), lastRoute.id, 'selected route survives clearing search');
  assert.ok(await page.locator('#route-select option').count() <= 201);
  await settle(page);
  const burst = await page.evaluate(() => {
    const before = window.__kuroArtifactDebug.snapshot().frameCount;
    const control = document.getElementById('limit');
    for (let i = 0; i < 25; i++) { control.value = i % 2 ? '20' : '10'; control.dispatchEvent(new Event('input')); }
    return { before, immediate: window.__kuroArtifactDebug.snapshot() };
  });
  assert.equal(burst.immediate.frameCount, burst.before, 'input handlers defer drawing');
  assert.equal(burst.immediate.pending, true);
  await settle(page);
  const afterBurst = await page.evaluate(() => window.__kuroArtifactDebug.snapshot());
  assert.equal(afterBurst.frameCount, burst.before + 1, '25 input events coalesce into one frame');
  assert.equal(afterBurst.visibleIds.length, Math.min(10, ready.routes));
  assert.equal(new Set(afterBurst.visibleIds).size, afterBurst.visibleIds.length);
  assert.ok(afterBurst.visibleIds.includes(lastRoute.id), 'selected route counts toward the display limit');
  assert.match(await page.locator('#hud').innerText(), new RegExp(`^${afterBurst.visibleIds.length} / ${ready.routes} routes shown`));
  const portName = await page.evaluate(id => JSON.parse(document.getElementById('kuro-data').textContent).ports.find(port => port.id === id)?.name || id, lastRoute.from);
  await page.locator('#route-search').fill(portName);
  assert.ok(await page.evaluate(() => window.__kuroArtifactDebug.snapshot().matchedCount) > 0, 'port name search matches routes');
  const searchTokens = `${lastRoute.from} ${lastRoute.to}`;
  await page.locator('#route-search').fill(searchTokens);
  assert.ok(await page.locator('#route-select option').evaluateAll((options, id) => options.some(option => option.value === id), lastRoute.id), 'space-separated search tokens match');
  await page.locator('#route-search').fill('__no_matching_route__');
  await settle(page);
  assert.equal(await page.locator('#route-select option').count(), 1);
  assert.equal(await page.evaluate(() => window.__kuroArtifactDebug.snapshot().visibleIds.length), 0);
  await page.locator('#route-search').fill('');
  await page.locator('#limit').evaluate(element => { element.value = '100'; element.dispatchEvent(new Event('input')); });
  await page.locator('#mesh-layer').selectOption('100');
  await settle(page);
  const canvas = page.locator('canvas');
  const modeResults = [];
  for (const mode of ready.modes || ['primary']) {
    await page.locator('#route-mode').selectOption(mode);
    await settle(page);
    const expected = await page.evaluate(id => {
      const data=JSON.parse(document.getElementById('kuro-data').textContent);
      const mode=data.modes.find(m=>m.id===id);
      const routes=id==='primary'?data.routes:mode.routes;
      return { count:routes.length, successes:mode.successes, first:routes[0] };
    }, mode);
    const state=await page.evaluate(()=>window.__kuroArtifactDebug.snapshot());
    assert.equal(state.mode,mode);
    assert.equal(state.matchedCount,expected.count);
    assert.equal(expected.count,expected.successes,'all successful routes are included');
    assert.equal(state.visibleIds.length,Math.min(100,expected.count));
    if(expected.first){
      await page.locator('#route-search').fill(expected.first.id);
      await page.locator('#route-select').selectOption(expected.first.id);
      await settle(page);
      assert.match(await page.locator('#detail').innerText(),new RegExp(expected.first.id));
      const fromConnector = embedded.connectors.find(connector => connector.port === expected.first.from);
      if (fromConnector) {
        const endpoint = expected.first.points[0];
        const attachment = fromConnector.points.at(-1);
        const matches = Math.hypot(...endpoint.map((value, index) => value - attachment[index])) < 1;
        assert.equal((await page.evaluate(() => window.__kuroArtifactDebug.snapshot().visibleConnectorIds)).includes(fromConnector.port), matches,
          `connector visibility must match the selected ${mode} endpoint height`);
      }
      if(mode.startsWith('fixed'))assert.ok(expected.first.points.every(p=>p[1]===Number(mode.split('-')[1])));
      if(mode.startsWith('ramp'))assert.ok(expected.first.points.some((p,i,a)=>i>0&&p[1]!==a[i-1][1]&&(p[0]!==a[i-1][0]||p[2]!==a[i-1][2])));
      await page.locator('#route-search').fill('');
    }
    modeResults.push({mode,count:expected.count});
  }
  await page.locator('#route-mode').selectOption('primary');
  await settle(page);
  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 500 && box.height > 500);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2 + 30);
  await page.mouse.up();
  await page.mouse.wheel(0, -250);
  await settle(page);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  const screenshot = path.join(os.tmpdir(), 'kuro-claude-artifact-smoke.png');
  await page.screenshot({ path: screenshot });
  console.log(JSON.stringify({ ...ready, modeResults, screenshot, offline: true }));
  if (process.argv.includes('--stress')) {
    const html = fs.readFileSync(artifact, 'utf8');
    let original = JSON.parse(html.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1]);
    if(original.encoding==='gzip-base64')original=JSON.parse(gunzipSync(Buffer.from(original.payload,'base64')));
    for (const [routeCount, meshFactor] of [[original.routes.length, 1], [5000, 1], [5000, 10]]) {
      const data = { ...original,
        routes: Array.from({ length: routeCount }, (_, i) => ({ ...original.routes[i % original.routes.length], id: `stress-${i}` })),
        mesh: Object.fromEntries(Object.entries(original.mesh).map(([key, cells]) => [key, Array.from({ length: meshFactor }, () => cells).flat()])),
      };
      const encoded = JSON.stringify(data).replace(/</g, '\\u003c');
      const expanded = html.replace(/(<script[^>]*>)[\s\S]*?(<\/script>)/, (_, start, end) => start + encoded + end);
      const stressPage = await browser.newPage({ viewport: { width: 1365, height: 850 } });
      const started = performance.now();
      await stressPage.setContent(expanded);
      await stressPage.waitForFunction(() => window.__kuroArtifactReady);
      await settle(stressPage);
      const loadMs = Math.round(performance.now() - started);
      assert.ok(await stressPage.locator('#route-select option').count() <= 201);
      const rect = await stressPage.locator('canvas').boundingBox();
      await stressPage.mouse.move(rect.x + 300, rect.y + 300);
      await stressPage.mouse.down();
      const times = [];
      for (let i = 0; i < 14; i++) {
        await stressPage.evaluate(i => document.querySelector('canvas').dispatchEvent(new PointerEvent('pointermove', { clientX: 600 + i * 3, clientY: 300 + i, pointerId: 1 })), i);
        await settle(stressPage);
        if (i > 3) times.push(await stressPage.evaluate(() => window.__kuroArtifactDebug.snapshot().lastDrawMs));
      }
      await stressPage.mouse.up();
      console.log(JSON.stringify({ syntheticStress: true, routes: routeCount, meshFactor, bytes: Buffer.byteLength(expanded), loadMs, meanDrawMs: times.reduce((a, b) => a + b, 0) / times.length, maxDrawMs: Math.max(...times) }));
      await stressPage.close();
    }
  }
} finally {
  await browser.close();
}
