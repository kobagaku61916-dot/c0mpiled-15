import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Run with the Vite viewer on localhost:5173.
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const base = process.env.KURO_VIEWER_URL || 'http://localhost:5173';
  await page.goto(`${base}/?net=roads&debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__kuroReady && window.__kuroRoadRoutesReady, null, { timeout: 60000 });
  const state = await page.evaluate(() => {
    const road = window.__kuroDebug.roadRoutes;
    const paths = window.__kuroDebug.scene.getObjectByName('road-generated-paths');
    return {
      summary: road.data.summary,
      successCount: road.data.routes.filter(route => route.status === 'success').length,
      portCount: road.ports.length,
      siteMarkers: road.group.getObjectByName('road-ports').children.filter(item => item.userData.kind === 'site').length,
      attachMarkers: road.group.getObjectByName('road-ports').children.filter(item => item.userData.kind === 'attach').length,
      attachCount: road.ports.filter(port => Array.isArray(port.route_attach_position)).length,
      roadVisible: road.group.visible,
      pathCount: road.visibleRouteIds.length,
      drawObjects: paths.children.length,
      oldNetworkVisible: window.__kuroDebug.scene.getObjectByName('legacy-network')?.visible,
      legend: document.querySelector('#roads-legend').textContent,
      connectorObjects: road.group.getObjectByName('road-site-connectors-proposed')?.children.length,
      visibleConnectors: road.group.getObjectByName('road-site-connectors-proposed')?.children.filter(item => item.visible).length,
    };
  });
  assert.equal(state.roadVisible, true);
  assert.equal(state.pathCount, Math.min(50, state.successCount));
  assert.ok(state.drawObjects <= 1, 'batch routes use one drawing object');
  assert.equal(state.oldNetworkVisible, false);
  assert.equal(state.siteMarkers, state.portCount);
  assert.equal(state.attachMarkers, state.attachCount);
  const connectorFile = state.portCount === 120 ? '/airspace-expanded/road-site-connectors.json' : '/airspace/road-site-connectors.json';
  const connectorData = await page.evaluate(async file => (await (await fetch(file)).json()), connectorFile);
  const modelClear = connectorData.connectors.filter(item => item.status === 'model_clear_candidate');
  assert.equal(connectorData.summary.port_count, state.portCount);
  assert.equal(state.connectorObjects, modelClear.length * 2, 'each clear connector has a proposed line and an unverified departure stem');
  assert.ok(state.visibleConnectors > 0 && state.visibleConnectors <= state.connectorObjects);
  assert.match(state.legend, /proposed site connection, model-clear only/);
  assert.ok(await page.locator('#roads-route option').count() <= 201, 'large route lists stay bounded');
  assert.match(state.legend, /Road-overhead 3D routes/);
  assert.match(state.legend, new RegExp(`Station requests: ${state.summary.station_successes} / ${state.summary.station_requests} successful`));
  assert.match(state.legend, new RegExp(`arbitrary-road demonstrations: ${state.summary.demonstration_routes} cases`));
  if (state.portCount === 120) {
    await page.selectOption('#roads-altitude', '140');
    await page.waitForFunction(() => window.__kuroDebug.roadRoutes.activeAltitude === '140');
    assert.equal(await page.evaluate(() => window.__kuroDebug.roadRoutes.group.getObjectByName('road-site-connector-proposed-P01')?.visible), false,
      'a connector at 100 m must not appear joined to a 140 m endpoint');
    const altitudeState = await page.evaluate(() => {
      const successful = window.__kuroDebug.roadRoutes.matchingRoutes.filter(route => route.status === 'success');
      return { count: successful.length, allAt140: successful.every(route => route.points.every(point => point[1] === 140)),
        visible: window.__kuroDebug.roadRoutes.visibleRouteIds.length };
    });
    assert.equal(altitudeState.count, 4971);
    assert.equal(altitudeState.visible, 50);
    assert.ok(altitudeState.allAt140);
    await page.selectOption('#roads-altitude', 'ramp140');
    await page.waitForFunction(() => window.__kuroDebug.roadRoutes.activeAltitude === 'ramp140');
    const rampState = await page.evaluate(async () => {
      const road = window.__kuroDebug.roadRoutes;
      const source = await (await fetch('/airspace-expanded/road-route-ramps.json')).json();
      return { successes: road.matchingRoutes.filter(route => route.status === 'success').length,
        expectedSuccesses: Object.entries(source.summary.successes_by_cruise_altitude).find(([altitude]) => Number(altitude) === 140)?.[1],
        example: road.matchingRoutes.find(route => route.id === 'RAMP140-P01-P03') };
    });
    assert.equal(rampState.successes, rampState.expectedSuccesses);
    assert.ok(rampState.successes > 2000);
    assert.equal(rampState.example.status, 'success');
    assert.equal(rampState.example.points[0][1], 100);
    assert.equal(rampState.example.points.at(-1)[1], 100);
    assert.ok(rampState.example.points.some(point => point[1] === 140));
    assert.ok(rampState.example.points.some((point, index, points) => index > 0
      && point[1] !== points[index - 1][1] && point[0] !== points[index - 1][0]));
    await page.fill('#roads-search', rampState.example.id);
    await page.selectOption('#roads-route', rampState.example.id);
    assert.equal(await page.evaluate(() => window.__kuroDebug.roadRoutes.group.getObjectByName('road-site-connector-proposed-P01')?.visible), true,
      'the connector reappears when the selected ramp endpoint matches its attachment');
    assert.match(await page.locator('#roads-selection').textContent(), /10.0%/);
    await page.click('#roads-focus');
    await page.screenshot({ path: 'app/road-routes-ramp.png' });
    await page.fill('#roads-search', '');
    await page.selectOption('#roads-altitude', 'primary');
    await page.waitForFunction(() => window.__kuroDebug.roadRoutes.activeAltitude === 'primary');
  }
  await page.selectOption('#roads-limit', '20');
  assert.equal(await page.evaluate(() => window.__kuroDebug.roadRoutes.visibleRouteIds.length), Math.min(20, state.successCount));
  const successfulId = await page.evaluate(() => window.__kuroDebug.roadRoutes.data.routes.find(route => route.status === 'success')?.id);
  if (successfulId) {
    await page.selectOption('#roads-route', successfulId);
    assert.deepEqual(await page.evaluate(() => window.__kuroDebug.roadRoutes.visibleRouteIds), [successfulId]);
    assert.equal(await page.evaluate(() => window.__kuroDebug.scene.getObjectByName('road-generated-paths').children.length), 3);
    assert.match(await page.locator('#roads-selection').textContent(), /Distance to road/);
    await page.click('#roads-focus');
  }
  const lateId = await page.evaluate(() => window.__kuroDebug.roadRoutes.data.routes
    .filter(route => route.kind === 'demand_port_pair' && route.status === 'success').at(-1)?.id);
  if (lateId) {
    await page.fill('#roads-search', lateId);
    await page.selectOption('#roads-route', lateId);
    assert.deepEqual(await page.evaluate(() => window.__kuroDebug.roadRoutes.visibleRouteIds), [lateId]);
    await page.fill('#roads-search', '');
  }
  const failedId = await page.evaluate(() => window.__kuroDebug.roadRoutes.data.routes.find(route => route.status !== 'success')?.id);
  if (failedId) {
    await page.selectOption('#roads-route', failedId);
    assert.equal(await page.evaluate(() => window.__kuroDebug.roadRoutes.visibleRouteIds.length), 0);
    assert.match(await page.locator('#roads-selection').textContent(), /failed/);
  }
  if (state.portCount) {
    const portId = await page.evaluate(() => window.__kuroDebug.roadRoutes.ports[0].id);
    await page.selectOption('#roads-port', portId);
    assert.ok(await page.evaluate(id => window.__kuroDebug.roadRoutes.matchingRoutes.every(route => route.from_port === id || route.to_port === id), portId));
    assert.ok(await page.evaluate(() => {
      const road = window.__kuroDebug.roadRoutes;
      const size = road.bounds.getSize(new window.__kuroDebug.THREE.Vector3());
      return Math.max(size.x, size.z) < 250;
    }), 'focusing a selected port frames its site and road attachment');
    assert.equal(await page.locator('#roads-route').inputValue(), 'all');
    assert.equal(await page.evaluate(() => Boolean(window.__kuroDebug.scene.getObjectByName('road-selected-port-label'))), true);
    await page.uncheck('#roads-ports');
    assert.equal(await page.evaluate(() => window.__kuroDebug.scene.getObjectByName('road-ports').visible), false);
    await page.check('#roads-ports');
    await page.selectOption('#roads-port', 'all');
  }
  await page.selectOption('#roads-route', 'all');
  await page.check('#roads-legacy');
  assert.equal(await page.evaluate(() => window.__kuroDebug.scene.getObjectByName('legacy-network').visible), true);
  await page.uncheck('#roads-legacy');
  await page.click('#roadsbtn');
  assert.equal(await page.evaluate(() => window.__kuroDebug.scene.getObjectByName('legacy-network').visible), true);
  await page.click('#roadsbtn');
  await page.selectOption('#roads-limit', '50');
  await page.click('#roads-focus');
  await page.screenshot({ path: 'app/road-routes-smoke.png' });
  if (state.portCount) {
    const point = await page.evaluate(() => {
      const debug = window.__kuroDebug;
      const port = debug.roadRoutes.ports[0];
      const marker = debug.scene.getObjectByName(`road-port-${port.id}`);
      const position = marker.getWorldPosition(new debug.THREE.Vector3()).project(debug.camera);
      const rect = document.querySelector('#stage canvas').getBoundingClientRect();
      return { x: rect.left + (position.x + 1) * rect.width / 2, y: rect.top + (1 - position.y) * rect.height / 2 };
    });
    await page.mouse.click(point.x, point.y);
    assert.notEqual(await page.locator('#roads-port').inputValue(), 'all', 'map port symbol selects a port');
    const selected = await page.evaluate(() => window.__kuroDebug.roadRoutes.data.routes.filter(route => route.kind === 'demand_port_pair' && route.status === 'success').sort((a, b) => b.length_m - a.length_m)[0]);
    if (selected) {
      await page.selectOption('#roads-port', selected.from_port);
      await page.selectOption('#roads-route', selected.id);
      await page.click('#roads-focus');
      await page.screenshot({ path: 'app/road-routes-selected.png' });
    }
  }
  assert.deepEqual(errors, []);
  console.log(`PASS: ${state.pathCount} visible / ${state.successCount} successful routes, ${state.portCount} ports; batch limit, individual route, failures, port filtering and legacy restore checked`);
} finally {
  await browser.close();
}
