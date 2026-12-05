// ACO（アリコロニー最適化）で作った「アリの巣」型の空路網を描くレイヤー（てった）
// データ: app/public/aco/network.json + routes-*.json（app/scripts/aco_network.mjs が生成）
// コンセプト用。物理ゲートの検査対象ではない。?net=aco かボタンで表示（既定は非表示）
import * as THREE from 'three';

// 4層の色（昼・夜どちらでも読める落ち着いた色）: 45m 東行き / 75m 北行き / 105m 西行き / 135m 南行き
export const ACO_COLORS = ['#14a89a', '#e0961f', '#7464e8', '#e04f86'];

function decodeRoute(r, g) {
  const [, , , start, n, s] = r;
  let x = start % g.nx, z = Math.floor(start / g.nx);
  const pts = [[x, z]];
  for (let j = 0; j < n; j++) {
    const c = g.b64.indexOf(s[j >> 1]);
    const d = j & 1 ? c & 7 : c >> 3;
    x += g.dx[d]; z += g.dz[d];
    pts.push([x, z]);
  }
  // セル → メートル、3点移動平均で格子のギザギザをならす
  const m = pts.map(([ix, iz]) => [g.x0 + (ix + 0.5) * g.cell_m, g.z0 + (iz + 0.5) * g.cell_m]);
  return m.map((p, i) => (i === 0 || i === m.length - 1 ? p : [(m[i - 1][0] + p[0] * 2 + m[i + 1][0]) / 4, (m[i - 1][1] + p[1] * 2 + m[i + 1][1]) / 4]));
}

// 線分ごとに「水平の帯 + 縦の帯」の十字断面を作る（上から見ても横から見ても太さが出る）。1層 = 1メッシュ
function ribbonGeometry(polys, alt, color, night, scale = 1) {
  let nseg = 0;
  for (const p of polys) nseg += p.pts.length - 1;
  const pos = new Float32Array(nseg * 8 * 3), col = new Float32Array(nseg * 8 * 4), idx = new Uint32Array(nseg * 12);
  const c = new THREE.Color(color);
  let v = 0, t = 0;
  for (const p of polys) {
    const lw = Math.log2(Math.max(1, p.w / 8));
    const half = (0.6 + lw * 0.6) * scale; // 枝 ~1.2m 幅 → 幹 ~10m 幅（使用回数の対数）。真上視点は scale 倍
    const a = Math.min(0.95, (night ? 0.25 : 0.32) + lw * (scale > 1 ? 0.1 : 0.08));
    for (let i = 0; i < p.pts.length - 1; i++) {
      const [x0, z0] = p.pts[i], [x1, z1] = p.pts[i + 1];
      const L = Math.hypot(x1 - x0, z1 - z0) || 1, nx = (-(z1 - z0) / L) * half, nz = ((x1 - x0) / L) * half;
      const quad = [
        [x0 + nx, alt, z0 + nz], [x0 - nx, alt, z0 - nz], [x1 - nx, alt, z1 - nz], [x1 + nx, alt, z1 + nz],
        [x0, alt + half * 0.7, z0], [x0, alt - half * 0.7, z0], [x1, alt - half * 0.7, z1], [x1, alt + half * 0.7, z1],
      ];
      for (let k = 0; k < 8; k++) {
        const q = quad[k];
        pos[(v + k) * 3] = q[0]; pos[(v + k) * 3 + 1] = q[1]; pos[(v + k) * 3 + 2] = -q[2];
        col[(v + k) * 4] = c.r; col[(v + k) * 4 + 1] = c.g; col[(v + k) * 4 + 2] = c.b; col[(v + k) * 4 + 3] = a;
      }
      for (const b of [0, 4]) { idx.set([v + b, v + b + 1, v + b + 2, v + b, v + b + 2, v + b + 3], t); t += 6; }
      v += 8;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

export async function loadAco({ scene, night = false, particles = 2400, base = './aco/' }) {
  const net = await fetch(base + 'network.json').then((r) => r.json());
  const g = net.grid, alts = net.layers.map((l) => l.alt_m);
  const group = new THREE.Group();
  group.name = 'aco-network';

  // ---- 経路網（層ごとに 1 メッシュ。真上視点用に太い版も持ち、カメラで切り替える） ----
  const near = [], far = [];
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true, blending: night ? THREE.AdditiveBlending : THREE.NormalBlending });
  alts.forEach((alt, li) => {
    const polys = net.polylines.filter((p) => p.layer === li);
    for (const [arr, sc] of [[near, 1], [far, 3.2]]) {
      const mesh = new THREE.Mesh(ribbonGeometry(polys, alt, ACO_COLORS[li], night, sc), mat);
      mesh.renderOrder = 3;
      mesh.frustumCulled = false;
      mesh.visible = sc === 1;
      arr.push(mesh);
      group.add(mesh);
    }
  });
  const setTop = (top) => { for (const m of near) m.visible = !top; for (const m of far) m.visible = top; };

  // ---- 縦の連絡シャフト（複数の層が使う需要点）と「部屋」 ----
  const sp = [];
  for (const s of net.shafts) sp.push(s.x, s.from, -s.z, s.x, s.to, -s.z);
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  group.add(new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: night ? '#cfd8ea' : '#3b4252', transparent: true, opacity: night ? 0.55 : 0.6, depthWrite: false })));

  const maxUse = Math.max(...net.demand.map((d) => d.use));
  const chambers = [];
  for (const s of net.shafts) { const d = net.demand[s.pt]; for (const alt of s.layers) chambers.push([d.x, alt, d.z, d.use, alts.indexOf(alt), d.kind]); }
  const disc = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: night ? 0.9 : 0.85, depthWrite: false, side: THREE.DoubleSide }),
    chambers.length,
  );
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  chambers.forEach(([x, y, z, use, li, kind], i) => {
    const r = (kind === 'station' ? 22 : 7) + 14 * Math.sqrt(use / maxUse);
    m4.makeScale(r, 1, r).setPosition(x, y + 0.3, -z);
    disc.setMatrixAt(i, m4);
    disc.setColorAt(i, col.set(ACO_COLORS[li]).lerp(new THREE.Color('#ffffff'), 0.45));
  });
  disc.renderOrder = 4;
  group.add(disc);

  // ---- 交通: 50,000 本から抜き出した便を InstancedMesh で流す ----
  const routes = (await Promise.all(net.routes_files.map((f) => fetch(base + f).then((r) => r.json())))).flat();
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const dotGeo = new THREE.OctahedronGeometry(2.6, 0);
  const dots = new THREE.InstancedMesh(dotGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', fog: true }), particles);
  dots.frustumCulled = false;
  dots.renderOrder = 5;
  const agents = [];
  const assign = (a) => {
    const r = routes[Math.floor(rnd() * routes.length)];
    const pts = decodeRoute(r, g), cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    a.pts = pts; a.cum = cum; a.len = cum.at(-1); a.alt = alts[r[0]]; a.d = 0;
    dots.setColorAt(a.i, col.set(ACO_COLORS[r[0]]).lerp(new THREE.Color('#ffffff'), night ? 0.55 : 0.35));
  };
  for (let i = 0; i < particles; i++) { const a = { i, speed: 45 + rnd() * 35, seg: 0 }; assign(a); a.d = rnd() * a.len; agents.push(a); }
  dots.instanceColor.needsUpdate = true;
  group.add(dots);

  let last = null;
  function update(wall) {
    if (!group.visible) return;
    const dt = last == null ? 0 : Math.min(0.1, wall - last);
    last = wall;
    let recolor = false;
    for (const a of agents) {
      a.d += a.speed * dt;
      if (a.d >= a.len) { assign(a); a.seg = 0; recolor = true; }
      while (a.seg < a.cum.length - 2 && a.cum[a.seg + 1] < a.d) a.seg++;
      if (a.cum[a.seg] > a.d) a.seg = 0;
      const k = a.seg, f = (a.d - a.cum[k]) / (a.cum[k + 1] - a.cum[k] || 1);
      const x = a.pts[k][0] + (a.pts[k + 1][0] - a.pts[k][0]) * f, z = a.pts[k][1] + (a.pts[k + 1][1] - a.pts[k][1]) * f;
      m4.makeTranslation(x, a.alt + 1.5, -z);
      dots.setMatrixAt(a.i, m4);
    }
    dots.instanceMatrix.needsUpdate = true;
    if (recolor) dots.instanceColor.needsUpdate = true;
  }
  update(0);

  const st = net.stats;
  const legendHtml =
    `<div class="aco-t">ACO network · ${st.routes_succeeded.toLocaleString('en-US')} routes · ${Math.round(st.network_km).toLocaleString('en-US')} km · 4 layers (${alts.join('/')} m)</div>` +
    alts.map((a, i) => `<div class="row"><span class="sw" style="background:${ACO_COLORS[i]}"></span>${net.layers[i].rule}<span class="alt">${a}m</span></div>`).join('') +
    `<div class="aco-note">concept, not checked by the physics gate · ant colony optimisation over ${'36,707'} PLATEAU buildings · seed ${net.params.seed}</div>`;
  return { group, update, setTop, legendHtml, stats: st };
}
