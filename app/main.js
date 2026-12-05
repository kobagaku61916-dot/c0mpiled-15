// 3D ビューアと管制ダッシュボード（要件 F4・F8・F9・てった）
// URL: ?cam=top|iso|street  ?t=<秒> で時刻を固定  ?shot=1 で操作 UI を隠して時刻を固定（Playwright 撮影用）  ?speed=<倍速>
//      ?theme=night で従来の暗いダッシュボード（既定は昼の実写寄り）  ?fake=1 で開発用の偽 PLATEAU データを使う
// 座標は渋谷駅原点のメートル（x = 東、z = 北、y = 高度）。Three.js では (x, y, -z)。
// ビルは PLATEAU（国交省 3D 都市モデル 2025・渋谷区）の実データ app/public/plateau_buildings.json。無ければ SPEC.md の3棟の箱。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { positionAt } from '../engine/trajectory.mjs';
import { stubPositionAt } from './stub.js';
import { loadSpecInBrowser } from './spec.js';
import { fetchPlateau, buildPlateau, loadLod2, checkConflicts } from './plateau.js';
import { loadAco } from './aco.js';
import { loadAirspace } from './airspace.js';
import { makeProceduralDrone, loadDroneGLB, makeGLBDrone, DRONE_SPAN } from './drone.js';

const T0 = performance.now();
const q = new URLSearchParams(location.search);
const SHOT = q.get('shot') === '1';
const NIGHT = q.get('theme') === 'night';
const FAKE = q.get('fake') === '1';
const T_FIXED = q.has('t') ? Number(q.get('t')) : SHOT ? 120 : null;
let camName = q.get('cam') ?? 'iso';
let speed = Number(q.get('speed') ?? 10);
let playing = T_FIXED == null;
let aco = null, acoLoading = null; // ACO network（下の setAco で読む）
let airspace = null, airspaceLoading = null, airspaceOn = false;
if (SHOT) document.body.classList.add('shot');
document.body.classList.toggle('night', NIGHT);

const loadingEl = document.getElementById('loading');
const setLoading = (s) => { if (loadingEl) { loadingEl.textContent = s; loadingEl.style.display = s ? 'block' : 'none'; } };
setLoading('Loading network…');

const network = await fetch('./network.json', { cache: 'no-store' }).then((r) => r.json());
const spec = loadSpecInBrowser();
const V = (x, y, z) => new THREE.Vector3(x, y, -z); // 仕様座標 → Three.js
const lineById = Object.fromEntries(network.lines.map((l) => [l.id, l]));
const zone = spec.safety?.station_zone_m ?? 150;
const clearance = spec.safety?.building_clearance_m ?? 30;

// ---------- テーマ（昼: 霞んだ東京の午後 / 夜: 従来のダッシュボード） ----------
const TH = NIGHT
  ? { zenith: '#0b0d12', horizon: '#121722', fog: '#0b0d12', ground: '#10151e', grid: [0x2a3446, 0x182030, 1], hemi: ['#9fb0d0', '#1a2030', 0.9], sun: ['#c8d4ff', 0.6], shadows: false, exposure: 1.0 }
  : { zenith: '#6f9cc8', horizon: '#dfe5e8', fog: '#d9e0e4', ground: '#77797b', grid: [0xffffff, 0xffffff, 0.07], hemi: ['#d4e3f2', '#8b857a', 1.15], sun: ['#fff0da', 2.7], shadows: true, exposure: 1.0 };

// ---------- renderer / scene ----------
const stage = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: SHOT });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = TH.exposure;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = TH.shadows;
renderer.shadowMap.type = THREE.PCFShadowMap;
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(TH.fog);
scene.fog = new THREE.Fog(TH.fog, 3000, 9000);
const camera = new THREE.PerspectiveCamera(45, 1, 2, 40000);

// 空（地平線ほど白く霞むグラデーション + 太陽のにじみ）。カメラに追従させる
const SUN_DIR = new THREE.Vector3(-0.62, 0.55, 0.56).normalize(); // 南西の空、仰角 ~33°（午後）
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(30000, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { zenith: { value: new THREE.Color(TH.zenith) }, horizon: { value: new THREE.Color(TH.horizon) }, sunDir: { value: SUN_DIR }, sunAmt: { value: NIGHT ? 0 : 1 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: `uniform vec3 zenith; uniform vec3 horizon; uniform vec3 sunDir; uniform float sunAmt; varying vec3 vDir;
      void main(){
        float h = max(vDir.y, 0.0);
        vec3 c = mix(horizon, zenith, pow(smoothstep(0.0, 1.0, h), 0.6));
        float s = max(dot(normalize(vDir), sunDir), 0.0);
        c += sunAmt * vec3(1.0, 0.93, 0.8) * (pow(s, 900.0) * 3.0 + pow(s, 12.0) * 0.16);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }),
);
sky.renderOrder = -1;
sky.frustumCulled = false;
scene.add(sky);

const hemi = new THREE.HemisphereLight(TH.hemi[0], TH.hemi[1], TH.hemi[2]);
scene.add(hemi);
const sun = new THREE.DirectionalLight(TH.sun[0], TH.sun[1]);
sun.castShadow = TH.shadows;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 1.2;
sun.shadow.radius = 2.5;
sun.shadow.camera.near = 100;
sun.shadow.camera.far = 9000;
scene.add(sun, sun.target);
function aimSun(target, half) {
  sun.target.position.set(target.x, 0, target.z);
  sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 4000);
  const c = sun.shadow.camera;
  c.left = c.bottom = -half; c.right = c.top = half;
  c.updateProjectionMatrix();
}

// 地面（アスファルトの灰色 + ごく薄い 100m グリッド）
const ground = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000), new THREE.MeshStandardMaterial({ color: TH.ground, roughness: 0.97, metalness: 0 }));
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.3;
ground.receiveShadow = true;
scene.add(ground);
const grid = new THREE.GridHelper(NIGHT ? 12000 : 9000, NIGHT ? 60 : 90, TH.grid[0], TH.grid[1]);
grid.material.transparent = true;
grid.material.opacity = TH.grid[2];
grid.material.depthWrite = false;
grid.position.set(750, 0.05, -700);
scene.add(grid);

// ---------- labels（画面上で一定サイズのスプライト） ----------
function label(text, { color = '#e8ebf0', bg = 'rgba(10,13,20,0.78)', size = 30, h = 0.032 } = {}) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const font = `600 ${size}px system-ui, "Noto Sans CJK JP", sans-serif`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + size;
  c.width = w; c.height = Math.ceil(size * 1.6);
  ctx.font = font;
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect(0, 0, c.width, c.height, size * 0.35); ctx.fill();
  ctx.fillStyle = color; ctx.textBaseline = 'middle';
  ctx.fillText(text, size / 2, c.height / 2 + 1);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true, toneMapped: false, fog: false }));
  sp.scale.set((h * c.width) / c.height, h, 1);
  sp.renderOrder = 10;
  sp.center.set(0.5, 0);
  return sp;
}

// 俯瞰（top）では渋谷駅まわりが重なるので隠すラベル / top だけで出すもの
const closeUpLabels = [];
const topOnly = [];

// ---------- PLATEAU ビル ----------
const attrib = document.getElementById('attrib');
const perf = { network_ms: Math.round(performance.now() - T0) };
const plateauUrl = FAKE ? './plateau_buildings.fake.json' : './plateau_buildings.json';
const tFetch = performance.now();
const doc = await fetchPlateau(plateauUrl, (got, total) =>
  setLoading(total ? `Loading PLATEAU buildings… ${Math.round((100 * got) / total)}%` : `Loading PLATEAU buildings… ${(got / 1e6).toFixed(1)} MB`),
);
perf.fetch_ms = Math.round(performance.now() - tFetch);
let plateau = null;
if (doc) {
  const tBuild = performance.now();
  // LOD2 を先に読み、読めた建物だけ LOD1 の箱を省く（読めなければ全部 LOD1 で描く）
  const lod = FAKE ? null : await loadLod2({ night: NIGHT, onProgress: (f) => setLoading(`Loading LOD2 roofs and walls… ${Math.round(f * 100)}%`) });
  const lodOk = lod && lod.failed === 0 && lod.buildings > 0;
  if (!lodOk) doc.lod2 = []; // 1つでも読めなければ LOD2 は使わず、全部 LOD1 の箱で描く（穴を空けない）
  plateau = await buildPlateau(doc, { night: NIGHT, onProgress: (f) => setLoading(`Building 3D city… ${Math.round(f * 100)}%`) });
  perf.build_ms = Math.round(performance.now() - tBuild);
  perf.buildings = plateau.count;
  perf.meshes = plateau.meshes;
  perf.triangles = plateau.tris;
  scene.add(plateau.group);
  if (lodOk) { scene.add(lod.group); perf.lod2_buildings = lod.buildings; perf.lod2_triangles = lod.tris; }
  const fake = /FAKE/i.test(doc.source ?? '') || FAKE;
  attrib.innerHTML = `Buildings: PLATEAU (MLIT) 2025, Shibuya ward (LOD2 within 1 km, LOD1 beyond)${fake ? ' <b class="warn">· FAKE dev data</b>' : ''}`;
} else {
  // フォールバック: SPEC.md の3棟の箱
  for (const b of spec.buildings) {
    const [w, d] = b.size;
    const geo = new THREE.BoxGeometry(w, b.height, d);
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: NIGHT ? 0x8fb3d9 : 0xc9c5bc, transparent: NIGHT, opacity: NIGHT ? 0.55 : 1, roughness: 0.8 }));
    m.position.copy(V(b.pos[0], b.height / 2, b.pos[1]));
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    const l = label(`${b.name} ${b.height}m`, { size: 26, h: 0.026, color: '#cfe3ff' });
    l.position.copy(V(b.pos[0], b.height + 6, b.pos[1]));
    scene.add(l);
    closeUpLabels.push(l);
  }
  attrib.innerHTML = `<b class="warn">PLATEAU data not loaded</b> (${plateauUrl.slice(2)}) — showing SPEC.md boxes`;
}

// ---------- 駅（屋上のヘリパッド） ----------
function padTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#3b3f45'; g.beginPath(); g.arc(128, 128, 126, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#ffffff'; g.lineWidth = 12; g.beginPath(); g.arc(128, 128, 104, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = '#ffd23f'; g.lineWidth = 6; g.beginPath(); g.arc(128, 128, 120, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#ffffff';
  g.fillRect(78, 66, 22, 124); g.fillRect(156, 66, 22, 124); g.fillRect(78, 117, 100, 22);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const padMat = new THREE.MeshStandardMaterial({ map: padTexture(), roughness: 0.7, transparent: true, polygonOffset: true, polygonOffsetFactor: -2 });
const stationMat = new THREE.MeshStandardMaterial({ color: NIGHT ? 0x5d6b80 : 0xb9b6ae, roughness: 0.85 });
for (const s of network.stations) {
  // 駅ビル（屋上の高さ = roof_m）。実データのビルと重なってもよいよう細めの塔にする
  const box = new THREE.Mesh(new THREE.BoxGeometry(46, s.roof_m, 46), stationMat);
  box.position.copy(V(s.pos[0], s.roof_m / 2, s.pos[1]));
  box.castShadow = box.receiveShadow = true;
  scene.add(box);
  const pad = new THREE.Mesh(new THREE.CircleGeometry(30, 48), padMat);
  pad.rotation.x = -Math.PI / 2;
  pad.position.copy(V(s.pos[0], s.roof_m + 0.6, s.pos[1]));
  pad.receiveShadow = true;
  scene.add(pad);
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(31, 31, 1.2, 48), stationMat);
  deck.position.copy(V(s.pos[0], s.roof_m, s.pos[1]));
  scene.add(deck);
  const l = label(`${s.id} ${s.name}`, { size: 26, h: 0.026 });
  l.position.copy(V(s.pos[0], s.roof_m + 8, s.pos[1]));
  scene.add(l);
}

// ---------- 飛行禁止区域（SPEC.md から。network.json には無い） ----------
for (const n of spec.no_fly) {
  const r = n.radius_m;
  const cyl = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, 150, 64, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff3b4e, transparent: true, opacity: NIGHT ? 0.12 : 0.1, side: THREE.DoubleSide, depthWrite: false }),
  );
  cyl.position.copy(V(n.center[0], 75, n.center[1]));
  scene.add(cyl);
  for (const [y, wdt] of [[1, 12], [150, 8]]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - wdt, r, 96), new THREE.MeshBasicMaterial({ color: 0xff3b4e, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(V(n.center[0], y, n.center[1]));
    scene.add(ring);
  }
  const l = label(`NO-FLY ${n.name}`, { size: 26, h: 0.026, color: '#ff8a96' });
  l.position.copy(V(n.center[0], 160, n.center[1]));
  scene.add(l);
}

// ---------- 路線（細く光るチューブ + うっすらした縦のカーテン） ----------
function tube(points, color, radius, mat) {
  const path = new THREE.CurvePath();
  for (let i = 1; i < points.length; i++) path.add(new THREE.LineCurve3(points[i - 1], points[i]));
  const geo = new THREE.TubeGeometry(path, Math.max(8, points.length * 8), radius, 10, false);
  return new THREE.Mesh(geo, mat ?? new THREE.MeshBasicMaterial({ color, toneMapped: false }));
}
const glowMat = (color, opacity) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
function curtain(points, color) {
  const pos = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, b.x, 0, b.z, a.x, a.y, a.z, b.x, 0, b.z, a.x, 0, a.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: NIGHT ? 0.1 : 0.07, side: THREE.DoubleSide, depthWrite: false }));
}
function nearestStation(x, z) {
  let best = null, bd = Infinity;
  for (const s of network.stations) {
    const d = Math.hypot(s.pos[0] - x, s.pos[1] - z);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
for (const l of network.lines) {
  const color = new THREE.Color(l.color);
  const express = l.altitude_m >= 100;
  for (const dir of ['down', 'up']) {
    const tr = l.tracks[dir];
    if (!tr?.length) continue;
    const pts = tr.map(([x, y, z]) => V(x, y, z));
    if (pts.length > 1) {
      scene.add(tube(pts, color, express ? 2.6 : 2.0));
      scene.add(tube(pts, color, express ? 5.5 : 4.5, glowMat(color, NIGHT ? 0.3 : 0.14)));
      const fat = tube(pts, color, 18); // top（俯瞰）だけで使う太線
      fat.visible = false;
      topOnly.push(fat);
      scene.add(fat);
      scene.add(curtain(pts, color));
    }
    // 駅での垂直昇降
    for (const p of [tr[0], tr[tr.length - 1]]) {
      const s = nearestStation(p[0], p[2]);
      scene.add(tube([V(p[0], s.roof_m, p[2]), V(p[0], p[1], p[2])], color, 1.5));
    }
  }
  // 路線と高度のラベル（down の一番長い区間の中ほど）
  const tr = l.tracks.down;
  let bi = 1, bl = 0;
  for (let i = 1; i < tr.length; i++) {
    const d = Math.hypot(tr[i][0] - tr[i - 1][0], tr[i][2] - tr[i - 1][2]);
    if (d > bl) { bl = d; bi = i; }
  }
  const a = tr[bi - 1], b = tr[bi];
  const lb = label(`${l.id} ${l.name} · ${l.altitude_m}m`, { size: 28, h: 0.028, color: '#111', bg: l.color });
  lb.position.copy(V(a[0] + (b[0] - a[0]) * 0.7, l.altitude_m + 10, a[2] + (b[2] - a[2]) * 0.7));
  scene.add(lb);
}

// ---------- 立体交差（別レイヤーの路線どうしが平面で交わる点）の強調 ----------
function segX(p1, p2, p3, p4) {
  const d = (p2[0] - p1[0]) * (p4[2] - p3[2]) - (p2[2] - p1[2]) * (p4[0] - p3[0]);
  if (Math.abs(d) < 1e-9) return null;
  const u = ((p3[0] - p1[0]) * (p4[2] - p3[2]) - (p3[2] - p1[2]) * (p4[0] - p3[0])) / d;
  const v = ((p3[0] - p1[0]) * (p2[2] - p1[2]) - (p3[2] - p1[2]) * (p2[0] - p1[0])) / d;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  return [p1[0] + u * (p2[0] - p1[0]), p1[2] + u * (p2[2] - p1[2])];
}
const crossings = [];
const outsideStationZone = ([x, z]) => network.stations.every((s) => Math.hypot(s.pos[0] - x, s.pos[1] - z) > zone);
for (let i = 0; i < network.lines.length; i++) {
  for (let j = i + 1; j < network.lines.length; j++) {
    const A = network.lines[i], B = network.lines[j];
    if (A.altitude_m === B.altitude_m) continue;
    for (const da of ['down', 'up']) for (const db of ['down', 'up']) {
      const ta = A.tracks[da], tb = B.tracks[db];
      for (let a = 1; a < ta.length; a++) for (let b = 1; b < tb.length; b++) {
        const p = segX(ta[a - 1], ta[a], tb[b - 1], tb[b]);
        if (p && outsideStationZone(p)) crossings.push({ p, lo: Math.min(A.altitude_m, B.altitude_m), hi: Math.max(A.altitude_m, B.altitude_m), A, B });
      }
    }
  }
}
const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, toneMapped: false });
let mainCrossing = null;
for (const c of crossings) {
  const [x, z] = c.p;
  const link = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, c.hi - c.lo, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
  link.position.copy(V(x, (c.hi + c.lo) / 2, z));
  scene.add(link);
  for (const y of [c.lo, c.hi]) {
    const r = new THREE.Mesh(new THREE.TorusGeometry(11, 1.4, 8, 32), ringMat);
    r.rotation.x = Math.PI / 2;
    r.position.copy(V(x, y, z));
    scene.add(r);
  }
}
// 渋谷駅にいちばん近い急行どうし（G × F）の交差群をまとめてラベルにする
const expressX = crossings.filter((c) => c.A.altitude_m >= 100 && c.B.altitude_m >= 100);
if (expressX.length) {
  const near = expressX.filter((c) => Math.hypot(...c.p) < 800);
  const group = near.length ? near : expressX;
  const p = [0, 1].map((k) => group.reduce((acc, c) => acc + c.p[k], 0) / group.length);
  mainCrossing = { ...group[0], p };
}
if (mainCrossing) {
  const [x, z] = mainCrossing.p;
  const l = label(`Grade-separated crossing · ${[mainCrossing.A, mainCrossing.B].sort((a, b) => a.altitude_m - b.altitude_m).map((l) => `${l.id} ${l.altitude_m}m`).join(' × ')} (Δ${mainCrossing.hi - mainCrossing.lo}m)`, { size: 28, h: 0.03, color: '#fff', bg: 'rgba(10,13,20,0.72)' });
  l.position.copy(V(x, mainCrossing.hi + 45, z));
  scene.add(l);
  closeUpLabels.push(l);
}

// ---------- 経路 × PLATEAU ビルの干渉チェック（ビューア専用の診断） ----------
let conflictSummary = null;
window.__kuroConflicts = [];
if (plateau) {
  const tC = performance.now();
  const { conflicts, buildingIds } = checkConflicts(network, plateau, { clearance, zone, step: 10 });
  perf.conflict_ms = Math.round(performance.now() - tC);
  plateau.setConflict(buildingIds);
  window.__kuroConflicts = conflicts.map(({ line, dir, x, z, alt, building_h }) => ({ line, dir, x, z, alt, building_h }));
  conflictSummary = network.lines.map((l) => [l.id, new Set(conflicts.filter((c) => c.line === l.id).map((c) => c.building)).size]);
  console.log(`PLATEAU conflicts (building h + ${clearance}m > track alt, outside ${zone}m station zones): ${conflictSummary.map(([id, n]) => `${id} ${n}`).join(' · ')}`, window.__kuroConflicts);
  // 衝突点に小さな赤い印
  const mark = new THREE.MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false });
  const markGeo = new THREE.SphereGeometry(5, 12, 8);
  for (const c of conflicts) {
    const m = new THREE.Mesh(markGeo, mark);
    m.position.copy(V(c.x, c.alt, c.z));
    scene.add(m);
  }
}

// ---------- drones ----------
let usingStub = false;
const badge = document.getElementById('badge');
function pos(trip, t) {
  if (!usingStub) {
    try {
      return positionAt(network, trip, t);
    } catch (e) {
      usingStub = true;
      badge.style.display = 'block';
      console.warn('positionAt が使えないので viewer の trajectory stub に切り替えます:', e.message);
    }
  }
  return stubPositionAt(network, trip, t);
}
const tripById = Object.fromEntries(network.trips.map((t) => [t.id, t]));
const firstT = (tr) => tr.stops[0].arr;
const lastT = (tr) => tr.stops[tr.stops.length - 1].dep ?? tr.stops[tr.stops.length - 1].arr;
const tStart = Math.min(...network.trips.map(firstT));
const tEnd = Math.max(...network.trips.map(lastT)) + 20;

const glb = await loadDroneGLB();
perf.drone_model = glb ? 'drone.glb' : 'procedural';
function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const glowTex = glowTexture();
const MIN_PX = 30; // 機体スパンの画面上の最小サイズ（px）

const drones = new Map(); // drone id -> { trips, obj, model, ... }
for (const trip of network.trips) {
  const id = trip.drone ?? trip.id;
  if (!drones.has(id)) drones.set(id, { id, trips: [] });
  drones.get(id).trips.push(trip);
}
for (const d of drones.values()) {
  d.trips.sort((a, b) => firstT(a) - firstT(b));
  const first = lineById[d.trips[0].line]?.color ?? '#ffffff';
  d.kit = glb ? makeGLBDrone(glb, first) : makeProceduralDrone(first);
  d.obj = new THREE.Group();
  d.model = d.kit.root;
  d.obj.add(d.model);
  d.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: first, transparent: true, opacity: NIGHT ? 0.9 : 0.75, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: false, toneMapped: false, fog: false }));
  d.glow.scale.set(0.05, 0.05, 1);
  d.obj.add(d.glow);
  d.drop = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]), new THREE.LineBasicMaterial({ color: NIGHT ? 0xffffff : 0x30343a, transparent: true, opacity: 0.35 }));
  d.obj.add(d.drop);
  d.labels = {};
  scene.add(d.obj);
}
function droneLabel(d, text, color) {
  const key = `${text}|${color}`;
  if (!d.labels[key]) d.labels[key] = label(text, { size: 24, h: 0.024, color: '#111', bg: color });
  if (d.cur !== key) {
    if (d.curLabel) d.obj.remove(d.curLabel);
    d.curLabel = d.labels[key];
    d.obj.add(d.curLabel);
    d.cur = key;
  }
}
// 直通運転: through_from の前の便が着いてから次の便が出るまで、同じ機体として駅で待たせる
function droneState(d, t) {
  for (const trip of d.trips) {
    if (t >= firstT(trip) && t <= lastT(trip)) {
      const p = pos(trip, t);
      if (p) return { p, trip };
    }
    const prev = trip.through_from && tripById[trip.through_from];
    if (prev && t > lastT(prev) && t < firstT(trip)) {
      const p = pos(trip, firstT(trip)) ?? pos(prev, lastT(prev));
      if (p) return { p, trip, transfer: prev };
    }
  }
  return null;
}
const tmpV = new THREE.Vector3();
function updateDrones(t, wall) {
  let flying = 0;
  const pxPerM = (dist) => stage.clientHeight / (2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  for (const d of drones.values()) {
    const s = droneState(d, t);
    d.obj.visible = !!s;
    if (!s) continue;
    flying++;
    const line = lineById[s.trip.line];
    if (d.color !== line.color) {
      d.color = line.color;
      d.kit.accent.color.set(line.color);
      d.kit.accent.emissive?.set(line.color);
      d.glow.material.color.set(line.color);
    }
    d.obj.position.copy(V(s.p.x, s.p.y, s.p.z));
    // 進行方向を向き、進んでいる間は少し前傾する
    const n = (!s.transfer && pos(s.trip, Math.min(t + 1, lastT(s.trip)))) || null;
    if (n) {
      const vx = n.x - s.p.x, vz3 = -(n.z - s.p.z);
      const hv = Math.hypot(vx, vz3);
      if (hv > 0.3) d.model.rotation.y = Math.atan2(-vz3, vx);
      d.model.rotation.z = -Math.min(0.2, hv * 0.012);
    } else d.model.rotation.z = 0;
    // 画面上の最小サイズを保つ（実寸 1m のままでは俯瞰で見えない）
    const dist = camera.position.distanceTo(tmpV.copy(d.obj.position));
    const k = Math.max(1, MIN_PX / (pxPerM(dist) * DRONE_SPAN));
    d.model.scale.setScalar(k);
    d.drop.scale.y = Math.max(1, s.p.y);
    if (d.curLabel) d.curLabel.position.set(0, 0.45 * k, 0);
    for (const r of d.kit.rotors) r.rotation.y = wall * 90 * r.userData.dir;
    if (d.kit.strobe) d.kit.strobe.visible = Math.floor(wall * 1.2 * 10) % 12 === 0 || SHOT;
    const from = s.transfer ?? (s.trip.through_from && tripById[s.trip.through_from]);
    const txt = from ? `${d.id} ${from.line}→${s.trip.line} through` : `${d.id} ${s.trip.line}`;
    droneLabel(d, txt, line.color);
  }
  return flying;
}

// ---------- cameras ----------
// iso は渋谷駅のすぐ外（スクランブルスクエア付近）の G(100m) × F(140m) 立体交差が一目で分かる構図にする
const c = mainCrossing?.p ?? [50, 180];
perf.crossing = c.map(Math.round);
const num3 = (k) => q.get(k)?.split(',').map(Number);
const views = {
  top: { pos: V(800, 7000, 650), target: V(800, 0, 650), up: [0, 0, -1], shadow: 3200, fog: [9000, 30000] },
  iso: { pos: V(c[0] - 760, 470, c[1] - 560), target: V(c[0] + 60, 90, c[1] + 40), up: [0, 1, 0], shadow: 1300, fog: [2200, 7500] },
  street: { pos: V(c[0] + 240, 38, c[1] - 330), target: V(c[0] - 10, 120, c[1] + 20), up: [0, 1, 0], shadow: 900, fog: [1500, 6000] },
};
// 実在のビルの中や真裏にカメラが入らないよう、street は交差点が見通せる場所を探す（南東寄りを優先）
if (plateau) {
  const tgt = [c[0] - 10, 120, c[1] + 20];
  const clear = (a, b) => {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 8);
    for (let k = 0; k <= n; k++) {
      const f = k / n, x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f, z = a[2] + (b[2] - a[2]) * f;
      for (const i of plateau.buildingsAt(x, z)) if (plateau.polys[i].h > y - 4) return false;
    }
    return true;
  };
  const pref = Math.atan2(-330, 240);
  const cands = [];
  for (const h of [36, 48, 62]) for (const r of [380, 470, 560]) for (let k = -12; k <= 12; k++) {
    const a = pref + (k * Math.PI) / 24;
    cands.push({ p: [c[0] + Math.cos(a) * r, h, c[1] + Math.sin(a) * r], cost: Math.abs(k) + (h - 36) / 8 + (r - 380) / 120 });
  }
  cands.sort((a, b) => a.cost - b.cost);
  const hit = cands.find(({ p }) => clear(p, tgt) && clear(p, [c[0], 100, c[1]]));
  if (hit) views.street.pos = V(...hit.p);
  perf.street_cam = hit?.p.map(Math.round) ?? 'default';
}
// 構図の調整用: ?campos=x,y,z&target=x,y,z（仕様座標）で上書き
if (num3('campos')) views[camName] = { ...views[camName] ?? views.iso, pos: V(...num3('campos')), target: V(...(num3('target') ?? [100, 110, 250])), up: [0, 1, 0] };
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = !SHOT;
controls.enabled = !SHOT;
function setView(name) {
  camName = views[name] ? name : 'iso';
  const v = views[camName];
  camera.up.set(...v.up);
  camera.position.copy(v.pos);
  controls.target.copy(v.target);
  camera.lookAt(v.target);
  controls.update();
  aimSun(v.target, v.shadow);
  if (NIGHT) { scene.fog.near = 4500; scene.fog.far = 14000; } else { scene.fog.near = v.fog[0]; scene.fog.far = v.fog[1]; }
  for (const l of closeUpLabels) l.visible = camName !== 'top';
  for (const m of topOnly) m.visible = camName === 'top';
  aco?.setTop(camName === 'top');
  document.querySelectorAll('[data-cam]').forEach((b) => b.classList.toggle('on', b.dataset.cam === camName));
}
function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
setView(camName);

// ---------- legend ----------
const legendBody = document.getElementById('legend-body');
const conflictHtml = conflictSummary
  ? `<div class="conf ${conflictSummary.some(([, n]) => n) ? 'bad' : 'ok'}">PLATEAU conflicts: ${conflictSummary.map(([id, n]) => `${id} ${n}`).join(' · ')}</div>`
  : `<div class="conf na">PLATEAU conflicts: n/a (data not loaded)</div>`;
legendBody.innerHTML =
  [...network.lines]
    .sort((a, b) => b.altitude_m - a.altitude_m)
    .map((l) => `<div class="row"><span class="sw" style="background:${l.color}"></span><b>${l.id}</b> ${l.name}<span class="alt">${l.altitude_m}m</span></div>`)
    .join('') +
  (network.through_service ?? []).map((s) => `<div class="through">through service ${s.from_line ?? s.from} → ${s.to_line ?? s.to} at ${s.hub} (same drone)</div>`).join('') +
  conflictHtml +
  `<div class="stats">t = <b id="tval">0</b> s · drones <b id="dval">0</b>/${drones.size} · trips ${network.trips.length}</div>`;
const tval = document.getElementById('tval');
const dval = document.getElementById('dval');

// ---------- time controls ----------
const scrub = document.getElementById('scrub');
scrub.min = tStart; scrub.max = tEnd;
let simT = T_FIXED ?? tStart;
const playBtn = document.getElementById('play');
function syncButtons() {
  playBtn.textContent = playing ? '❚❚' : '▶';
  document.querySelectorAll('[data-speed]').forEach((b) => b.classList.toggle('on', Number(b.dataset.speed) === speed));
}
playBtn.onclick = () => { playing = !playing; syncButtons(); };
document.querySelectorAll('[data-speed]').forEach((b) => (b.onclick = () => { speed = Number(b.dataset.speed); playing = true; syncButtons(); }));
document.querySelectorAll('[data-cam]').forEach((b) => (b.onclick = () => setView(b.dataset.cam)));
scrub.oninput = () => { simT = Number(scrub.value); };
syncButtons();

// ---------- timeline.log（F8） ----------
const logEl = document.getElementById('log');
let lastLog = null;
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
function renderLog(text) {
  const lines = text.split('\n').filter((s) => s.trim());
  if (!lines.length) { logEl.innerHTML = '<div class="waiting">waiting for factory…</div>'; return; }
  logEl.innerHTML = lines
    .map((ln) => {
      const cls = /\bFAIL\b/.test(ln) ? 'fail' : /\bSHIP\b/.test(ln) && !/SKIP/.test(ln) ? 'ship' : '';
      const html = esc(ln)
        .replace(/^(\[[^\]]+\])/, '<span class="ts">$1</span>')
        .replace(/\b(PASS|FAIL|SKIP)\b/g, '<span class="$1">$1</span>');
      return `<div class="ln ${cls}">${html}</div>`;
    })
    .join('');
  logEl.scrollTop = logEl.scrollHeight;
}
async function pollLog() {
  try {
    const r = await fetch('/timeline.log', { cache: 'no-store' });
    const text = r.ok && !/text\/html/.test(r.headers.get('content-type') ?? '') ? await r.text() : '';
    if (text !== lastLog) { lastLog = text; renderLog(text); }
  } catch {
    if (lastLog !== '') { lastLog = ''; renderLog(''); }
  }
}
pollLog();
setInterval(pollLog, 1000);

// ---------- ACO network（コンセプト層。?net=aco かボタンで表示。物理ゲートの対象外） ----------
const acoBtn = document.getElementById('acobtn');
const acoLegend = document.getElementById('aco-legend');
async function setAco(on) {
  if (on && !aco) {
    acoLoading ??= loadAco({ scene, night: NIGHT }).then((a) => { aco = a; a.setTop(camName === 'top'); scene.add(a.group); acoLegend.innerHTML = a.legendHtml; perf.aco = a.stats; return a; });
    setLoading('Loading ACO network (50,000 routes)…');
    await acoLoading.catch((e) => { console.error(e); acoLegend.innerHTML = '<div class="aco-note">ACO network: failed to load</div>'; });
    setLoading('');
  }
  if (aco) aco.group.visible = on;
  acoLegend.style.display = on ? 'block' : 'none';
  acoBtn?.classList.toggle('on', on);
}
if (acoBtn) acoBtn.onclick = () => setAco(!(aco?.group.visible ?? false));
if (q.get('net') === 'aco') await setAco(true);

// ---------- airspace candidate screening ----------
const airspaceBtn = document.getElementById('airspacebtn');
const airspacePanel = document.getElementById('airspace-panel');
const airspaceLegend = document.getElementById('airspace-legend');
const airspaceStatus = document.getElementById('airspace-status');
const airspaceAlt = document.getElementById('airspace-alt');
const airspaceScenario = document.getElementById('airspace-scenario');
let airspaceScenarioId = 'static';
async function setAirspace(on) {
  airspaceOn = on;
  airspacePanel.style.display = on ? 'block' : 'none';
  airspaceBtn.classList.toggle('on', on);
  airspaceBtn.setAttribute('aria-pressed', String(on));
  if (on && !airspace) {
    airspaceStatus.textContent = 'メッシュを読み込み中…';
    airspaceLoading ??= loadAirspace({ scene, night: NIGHT }).then(a => {
      airspace = a;
      airspaceScenario.replaceChildren(...a.scenarios.map(s => new Option(s.label || `${s.wind_mps} m/s（仮定）`, s.id)));
      const alt = q.get('airspaceAlt') || '100';
      airspaceAlt.value = ['60', '100', '140', 'all'].includes(alt) ? alt : '100';
      a.setLayer(airspaceAlt.value);
      airspaceLegend.innerHTML = a.legendHtml;
      perf.airspace = a.stats;
      return a;
    }).catch(error => { airspaceLoading = null; throw error; });
    try { await airspaceLoading; airspaceStatus.textContent = ''; }
    catch (error) { console.error(error); airspaceStatus.textContent = 'メッシュを読み込めませんでした。ボタンから再試行できます。'; }
  }
  if (airspace) airspace.group.visible = airspaceOn;
}
airspaceBtn.onclick = () => setAirspace(!airspaceOn);
airspaceAlt.onchange = () => {
  if (!airspace) return;
  airspace.setLayer(airspaceAlt.value);
  airspaceLegend.innerHTML = airspace.legendHtml;
};
airspaceScenario.onchange = async () => {
  if (!airspace) return;
  airspaceScenario.disabled = true;
  airspaceStatus.textContent = '風の条件を読み込み中…';
  try {
    await airspace.setScenario(airspaceScenario.value);
    airspaceScenarioId = airspaceScenario.value;
    airspaceLegend.innerHTML = airspace.legendHtml;
    airspaceStatus.textContent = '';
  } catch (error) {
    console.error(error);
    airspaceScenario.value = airspaceScenarioId;
    airspaceStatus.textContent = '条件を読み込めませんでした。前のメッシュを表示しています。';
  } finally { airspaceScenario.disabled = false; }
};
if (q.get('airspace') === '1' || q.get('net') === 'airspace') await setAirspace(true);

// ---------- loop ----------
setLoading('');
const clock = new THREE.Timer();
let frames = 0;
window.__kuroPerf = perf;
if (q.get('debug') === '1') window.__kuroDebug = { THREE, scene, camera, controls, drones, setView };
renderer.setAnimationLoop(() => {
  clock.update();
  const dt = Math.min(clock.getDelta(), 0.1);
  if (playing) {
    simT += dt * speed;
    if (simT > tEnd) simT = tStart;
  }
  const wall = SHOT ? 0.37 : clock.getElapsed();
  const n = updateDrones(simT, wall);
  aco?.update(wall);
  airspace?.update(wall);
  tval.textContent = Math.floor(simT);
  dval.textContent = n;
  if (document.activeElement !== scrub) scrub.value = simT;
  controls.update();
  sky.position.copy(camera.position);
  renderer.render(scene, camera);
  if (++frames === 3) {
    perf.ready_ms = Math.round(performance.now() - T0);
    window.__kuroReady = window.__KURO_READY = true;
  }
});
