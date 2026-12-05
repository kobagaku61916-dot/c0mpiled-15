// 3D ビューアと管制ダッシュボード（要件 F4・F8・F9・てった）
// URL: ?cam=top|iso|street  ?t=<秒> で時刻を固定  ?shot=1 で操作 UI を隠して時刻を固定（Playwright 撮影用）  ?speed=<倍速>
// 座標は渋谷駅原点のメートル（x = 東、z = 北、y = 高度）。Three.js では (x, y, -z)。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { positionAt } from '../engine/trajectory.mjs';
import { stubPositionAt } from './stub.js';
import { loadSpecInBrowser } from './spec.js';

const q = new URLSearchParams(location.search);
const SHOT = q.get('shot') === '1';
const T_FIXED = q.has('t') ? Number(q.get('t')) : SHOT ? 120 : null;
let camName = q.get('cam') ?? 'iso';
let speed = Number(q.get('speed') ?? 10);
let playing = T_FIXED == null;
if (SHOT) document.body.classList.add('shot');

const network = await fetch('./network.json', { cache: 'no-store' }).then((r) => r.json());
const spec = loadSpecInBrowser();
const V = (x, y, z) => new THREE.Vector3(x, y, -z); // 仕様座標 → Three.js
const stationById = Object.fromEntries(network.stations.map((s) => [s.id, s]));
const lineById = Object.fromEntries(network.lines.map((l) => [l.id, l]));

// ---------- renderer / scene ----------
const stage = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0d12);
scene.fog = new THREE.Fog(0x0b0d12, 4500, 14000);
const camera = new THREE.PerspectiveCamera(45, 1, 5, 30000);
scene.add(new THREE.HemisphereLight(0xdde6ff, 0x1a2030, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(-1500, 3000, 1000);
scene.add(sun);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(12000, 12000), new THREE.MeshStandardMaterial({ color: 0x10151e }));
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.5;
scene.add(ground);
const grid = new THREE.GridHelper(12000, 60, 0x2a3446, 0x182030);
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
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, depthTest: false, transparent: true }));
  sp.scale.set((h * c.width) / c.height, h, 1);
  sp.renderOrder = 10;
  sp.center.set(0.5, 0);
  return sp;
}

// ---------- stations ----------
for (const s of network.stations) {
  const box = new THREE.Mesh(new THREE.BoxGeometry(70, s.roof_m, 70), new THREE.MeshStandardMaterial({ color: 0x5d6b80 }));
  box.position.copy(V(s.pos[0], s.roof_m / 2, s.pos[1]));
  scene.add(box);
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(30, 30, 2, 24), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  pad.position.copy(V(s.pos[0], s.roof_m + 1, s.pos[1]));
  scene.add(pad);
  const l = label(`${s.id} ${s.name}`, { size: 26, h: 0.026 });
  l.position.copy(V(s.pos[0], s.roof_m + 8, s.pos[1]));
  scene.add(l);
}

// 俯瞰（top）では渋谷駅まわりが重なるので隠すラベル
const closeUpLabels = [];
const topOnly = [];

// ---------- buildings / no-fly（SPEC.md から。network.json には無い） ----------
for (const b of spec.buildings) {
  const [w, d] = b.size;
  const geo = new THREE.BoxGeometry(w, b.height, d);
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x8fb3d9, transparent: true, opacity: 0.55, roughness: 0.3, metalness: 0.2 }));
  m.position.copy(V(b.pos[0], b.height / 2, b.pos[1]));
  scene.add(m);
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xcfe3ff }));
  e.position.copy(m.position);
  scene.add(e);
  const l = label(`${b.name} ${b.height}m`, { size: 26, h: 0.026, color: '#cfe3ff' });
  l.position.copy(V(b.pos[0], b.height + 6, b.pos[1]));
  scene.add(l);
  closeUpLabels.push(l);
}
for (const n of spec.no_fly) {
  const r = n.radius_m;
  const cyl = new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, 150, 64, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xff3b4e, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }),
  );
  cyl.position.copy(V(n.center[0], 75, n.center[1]));
  scene.add(cyl);
  const ring = new THREE.Mesh(new THREE.RingGeometry(r - 12, r, 96), new THREE.MeshBasicMaterial({ color: 0xff3b4e, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.copy(V(n.center[0], 1, n.center[1]));
  scene.add(ring);
  const top = new THREE.Mesh(new THREE.RingGeometry(r - 8, r, 96), new THREE.MeshBasicMaterial({ color: 0xff3b4e, side: THREE.DoubleSide }));
  top.rotation.x = -Math.PI / 2;
  top.position.copy(V(n.center[0], 150, n.center[1]));
  scene.add(top);
  const l = label(`NO-FLY ${n.name}`, { size: 26, h: 0.026, color: '#ff8a96' });
  l.position.copy(V(n.center[0], 160, n.center[1]));
  scene.add(l);
}

// ---------- lines（太いチューブ + 地面までのカーテンで高度を読みやすく） ----------
function tube(points, color, radius) {
  const path = new THREE.CurvePath();
  for (let i = 1; i < points.length; i++) path.add(new THREE.LineCurve3(points[i - 1], points[i]));
  const geo = new THREE.TubeGeometry(path, Math.max(8, points.length * 8), radius, 8, false);
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.55 }));
}
function curtain(points, color) {
  const pos = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, b.x, 0, b.z, a.x, a.y, a.z, b.x, 0, b.z, a.x, 0, a.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false }));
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
      scene.add(tube(pts, color, express ? 7 : 5));
      const fat = tube(pts, color, 18); // top（俯瞰）だけで使う太線
      fat.visible = false;
      topOnly.push(fat);
      scene.add(fat);
      scene.add(curtain(pts, color));
    }
    // 駅での垂直昇降
    for (const p of [tr[0], tr[tr.length - 1]]) {
      const s = nearestStation(p[0], p[2]);
      scene.add(tube([V(p[0], s.roof_m, p[2]), V(p[0], p[1], p[2])], color, 3));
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
const zone = spec.safety?.station_zone_m ?? 150;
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
const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
let mainCrossing = null;
for (const c of crossings) {
  const [x, z] = c.p;
  const link = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, c.hi - c.lo, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  link.position.copy(V(x, (c.hi + c.lo) / 2, z));
  scene.add(link);
  for (const y of [c.lo, c.hi]) {
    const r = new THREE.Mesh(new THREE.TorusGeometry(14, 2.2, 8, 24), ringMat);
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
  const l = label(`Grade-separated crossing · ${[mainCrossing.A, mainCrossing.B].sort((a, b) => a.altitude_m - b.altitude_m).map((l) => `${l.id} ${l.altitude_m}m`).join(' × ')} (Δ${mainCrossing.hi - mainCrossing.lo}m)`, { size: 28, h: 0.03, color: '#fff', bg: 'rgba(255,255,255,0.14)' });
  l.position.copy(V(x, mainCrossing.hi + 70, z));
  scene.add(l);
  closeUpLabels.push(l);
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

const drones = new Map(); // drone id -> { trips, mesh, ... }
for (const trip of network.trips) {
  const id = trip.drone ?? trip.id;
  if (!drones.has(id)) drones.set(id, { id, trips: [] });
  drones.get(id).trips.push(trip);
}
const droneGeo = new THREE.OctahedronGeometry(16);
for (const d of drones.values()) {
  d.trips.sort((a, b) => firstT(a) - firstT(b));
  d.mat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.6 });
  d.mesh = new THREE.Mesh(droneGeo, d.mat);
  d.halo = new THREE.Mesh(new THREE.SphereGeometry(30, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, depthWrite: false }));
  d.mesh.add(d.halo);
  d.drop = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 }));
  d.mesh.add(d.drop);
  d.labels = {};
  scene.add(d.mesh);
}
function droneLabel(d, text, color) {
  const key = `${text}|${color}`;
  if (!d.labels[key]) {
    const l = label(text, { size: 24, h: 0.024, color: '#111', bg: color });
    l.position.set(0, 26, 0);
    d.labels[key] = l;
  }
  if (d.cur !== key) {
    if (d.curLabel) d.mesh.remove(d.curLabel);
    d.curLabel = d.labels[key];
    d.mesh.add(d.curLabel);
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
function updateDrones(t) {
  let flying = 0;
  for (const d of drones.values()) {
    const s = droneState(d, t);
    d.mesh.visible = !!s;
    if (!s) continue;
    flying++;
    const line = lineById[s.trip.line];
    d.mat.color.set(line.color);
    d.mat.emissive.set(line.color);
    d.halo.material.color.set(line.color);
    d.mesh.position.copy(V(s.p.x, s.p.y, s.p.z));
    d.mesh.rotation.y = t * 0.8;
    d.drop.scale.y = Math.max(1, s.p.y);
    const from = s.transfer ?? (s.trip.through_from && tripById[s.trip.through_from]);
    const txt = from ? `${d.id} ${from.line}→${s.trip.line} through` : `${d.id} ${s.trip.line}`;
    droneLabel(d, txt, line.color);
  }
  return flying;
}

// ---------- cameras ----------
// iso は渋谷駅のすぐ外（スクランブルスクエア付近）の G(100m) × F(140m) 立体交差が一目で分かる構図にする
// 交差点 c（仕様座標 [x, z]）の南西・上空から、手前に渋谷駅、奥にスクランブルスクエア/ヒカリエが入る構図
const c = mainCrossing?.p ?? [100, 280];
const num3 = (k) => q.get(k)?.split(',').map(Number);
const views = {
  top: { pos: V(800, 7000, 650), target: V(800, 0, 650), up: [0, 0, -1] },
  iso: { pos: V(c[0] - 760, 440, c[1] - 200), target: V(c[0] + 30, 95, c[1] - 30), up: [0, 1, 0] },
  street: { pos: V(460, 25, -260), target: V(100, 125, 230), up: [0, 1, 0] },
};
// 構図の調整用: ?campos=x,y,z&target=x,y,z（仕様座標）で上書き
if (num3('campos')) views[camName] = { pos: V(...num3('campos')), target: V(...(num3('target') ?? [100, 110, 250])), up: [0, 1, 0] };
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
  for (const l of closeUpLabels) l.visible = camName !== 'top';
  for (const m of topOnly) m.visible = camName === 'top';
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
legendBody.innerHTML =
  [...network.lines]
    .sort((a, b) => b.altitude_m - a.altitude_m)
    .map((l) => `<div class="row"><span class="sw" style="background:${l.color}"></span><b>${l.id}</b> ${l.name}<span class="alt">${l.altitude_m}m</span></div>`)
    .join('') +
  (network.through_service ?? []).map((s) => `<div class="through">through service ${s.from_line ?? s.from} → ${s.to_line ?? s.to} at ${s.hub} (same drone)</div>`).join('') +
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
    const text = r.ok ? await r.text() : '';
    if (text !== lastLog) { lastLog = text; renderLog(text); }
  } catch {
    if (lastLog !== '') { lastLog = ''; renderLog(''); }
  }
}
pollLog();
setInterval(pollLog, 1000);

// ---------- loop ----------
const clock = new THREE.Timer();
let frames = 0;
renderer.setAnimationLoop(() => {
  clock.update();
  const dt = Math.min(clock.getDelta(), 0.1);
  if (playing) {
    simT += dt * speed;
    if (simT > tEnd) simT = tStart;
  }
  const n = updateDrones(simT);
  tval.textContent = Math.floor(simT);
  dval.textContent = n;
  if (document.activeElement !== scrub) scrub.value = simT;
  controls.update();
  renderer.render(scene, camera);
  if (++frames === 3) window.__kuroReady = window.__KURO_READY = true;
});
