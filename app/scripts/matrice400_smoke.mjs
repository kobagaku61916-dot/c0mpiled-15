import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${process.env.KURO_VIEWER_URL || 'http://localhost:5173'}/?debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__kuroReady, null, { timeout: 120000 });
  const app = await page.evaluate(() => ({ model: window.__kuroPerf.drone_model, count: [...window.__kuroDebug.drones.values()].filter(d => d.obj.getObjectByName('DJI_Matrice_400_—_official_STEP_geometry')).length }));
  assert.equal(app.model, 'drone.glb');
  assert.ok(app.count > 0, 'official geometry must be attached to application drones');
  // Also render the exact application loader at inspection scale: the city view
  // deliberately enlarges aircraft, and is too distant to inspect CAD detail.
  const model = await page.evaluate(async () => {
    const THREE = window.__kuroDebug.THREE;
    const { loadDroneGLB } = await import('/drone.js');
    const model = await loadDroneGLB();
    const meshes = [];
    model.traverse(o => { if (o.isMesh) meshes.push({ name: o.name, vertices: o.geometry.attributes.position.count, triangles: o.geometry.index.count / 3 }); });
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dce4ed');
    scene.add(model, new THREE.HemisphereLight(0xffffff, 0x445566, 1.5));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(2, 4, 3); scene.add(light);
    const camera = new THREE.PerspectiveCamera(35, 1200 / 900, 0.01, 100);
    const extent = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
    const span = Math.max(extent.x, extent.y, extent.z);
    camera.position.set(span * 1.3, span * 0.9, span * 1.5); camera.lookAt(0, 0, 0);
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(1200, 900);
    renderer.domElement.style.cssText = 'position:fixed;inset:0;z-index:999999';
    document.body.append(renderer.domElement);
    renderer.render(scene, camera);
    return { meshes, bounds: new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3()).toArray() };
  });
  assert.equal(model.meshes.length, 1);
  assert.ok(model.meshes[0].name.includes('DJI_Matrice_400'));
  assert.ok(model.meshes[0].triangles > 1000);
  assert.ok(model.bounds.every(Number.isFinite));
  assert.ok(model.bounds[0] > 1.4 && model.bounds[0] < 1.6, 'retain official metre scale');
  assert.ok(model.bounds[1] > 0.4 && model.bounds[1] < 0.6, 'retain STEP Y-up orientation');
  assert.deepEqual(errors, []);
  const screenshot = join(tmpdir(), 'kuro-matrice400-smoke.png');
  await page.screenshot({ path: screenshot });
  console.log(JSON.stringify({ app, model, screenshot, errors }));
} finally { await browser.close(); }
