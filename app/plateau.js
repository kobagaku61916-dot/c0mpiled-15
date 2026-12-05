// PLATEAU building layer (MLIT 3D city model; tetta).
// Load app/public/plateau_buildings.json from plateau_to_json.py and extrude footprints to model height.
// Merge buildings into one BufferGeometry per 600 m tile instead of one mesh per building.
// Also supplies viewer-only route/building diagnostics, not a replacement for the physics gate.
// Coordinates: metres from Shibuya; x east, z north. Three.js uses (x,y,-z).
import * as THREE from 'three';

// ---------- Loading with progress ----------
export async function fetchPlateau(url, onProgress) {
  let r;
  try {
    r = await fetch(url, { cache: 'no-store' });
  } catch {
    return null;
  }
  // Vite can return index.html for a missing asset; also inspect the content.
  if (!r.ok || /text\/html/.test(r.headers.get('content-type') ?? '')) return null;
  const total = Number(r.headers.get('content-length')) || 0;
  let text;
  if (r.body && r.body.getReader) {
    const reader = r.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onProgress?.(got, total);
    }
    const all = new Uint8Array(got);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    text = new TextDecoder().decode(all);
  } else {
    text = await r.text();
  }
  try {
    const doc = JSON.parse(text);
    return Array.isArray(doc?.b) ? doc : null;
  } catch {
    return null;
  }
}

// ---------- Colors ----------
const FACADE = ['#d3cfc6', '#cdc6b8', '#d8d6d0', '#e2dfd8', '#c4c1ba', '#d6ccba', '#bfb9ae', '#cfc9c0', '#b9a993'];
const GLASS = ['#9eacb8', '#a9b3ba', '#8f9daa', '#b4bcc0', '#98a4ab'];
const ROOF = ['#9a9a95', '#8d8f8d', '#a6a59f', '#80858a', '#979288', '#8a8e88', '#b0aea6'];
const NIGHT_FACADE = ['#3a4252', '#343b49', '#414a5c', '#2f3644'];
const NIGHT_ROOF = ['#252b36', '#20252e'];

function hash(i) {
  let x = (i + 1) * 2654435761;
  x ^= x >>> 15; x = Math.imul(x, 2246822519); x ^= x >>> 13;
  return ((x >>> 0) % 100000) / 100000;
}
const tmpC = new THREE.Color();
function pick(list, i, salt, jitter = 0.05) {
  tmpC.set(list[Math.floor(hash(i * 7 + salt) * list.length)]);
  const k = 1 + (hash(i * 13 + salt + 3) - 0.5) * 2 * jitter;
  return [tmpC.r * k, tmpC.g * k, tmpC.b * k];
}

// ---------- Extrusion and merging ----------
const TILE = 600;

/**
 * @returns {{ group: THREE.Group, material: THREE.Material, index: object, setConflict(ids:number[]):void, count:number }}
 */
export async function buildPlateau(doc, { night = false, onProgress } = {}) {
  const B = doc.b;
  const lod2 = new Set(doc.lod2 ?? []); // Skip extruded boxes for buildings with LOD2 surfaces, but keep them for diagnostics.
  // 1) Normalize winding and assign buildings to tiles.
  const tiles = new Map();
  const meta = new Array(B.length); // { tile, wallStart, wallCount(v), roofStart, roofCount(v), minx.. }
  const polys = new Array(B.length);
  for (let i = 0; i < B.length; i++) {
    const a = B[i];
    const n = (a.length - 1) >> 1;
    if (n < 3) continue;
    const xs = new Float64Array(n), zs = new Float64Array(n);
    let cx = 0, cz = 0, area = 0, minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
    for (let k = 0; k < n; k++) {
      xs[k] = a[1 + 2 * k]; zs[k] = a[2 + 2 * k];
      cx += xs[k]; cz += zs[k];
      if (xs[k] < minx) minx = xs[k]; if (xs[k] > maxx) maxx = xs[k];
      if (zs[k] < minz) minz = zs[k]; if (zs[k] > maxz) maxz = zs[k];
    }
    for (let k = 0; k < n; k++) { const j = (k + 1) % n; area += xs[k] * zs[j] - xs[j] * zs[k]; }
    if (Math.abs(area) < 1) continue;
    if (area < 0) { xs.reverse(); zs.reverse(); } // Counterclockwise viewed with north up.
    cx /= n; cz /= n;
    const key = `${Math.floor(cx / TILE)},${Math.floor(cz / TILE)}`;
    if (!lod2.has(i)) {
      if (!tiles.has(key)) tiles.set(key, { ids: [], wallV: 0, roofV: 0, roofI: 0 });
      tiles.get(key).ids.push(i);
    }
    polys[i] = { h: a[0], xs, zs, n, minx, maxx, minz, maxz, cx, cz };
  }

  // 2) Pack tile vertices: four per wall edge; roof-ring vertices plus earcut triangles.
  const group = new THREE.Group();
  group.name = 'plateau';
  const material = makeBuildingMaterial(night);
  const tileMeshes = [];
  let done = 0, lastYield = performance.now();
  const contour = [];
  for (const [key, t] of tiles) {
    // Triangulate roofs first to determine array sizes.
    const roofTris = [];
    let nWallV = 0, nRoofV = 0, nIdx = 0;
    for (const i of t.ids) {
      const p = polys[i];
      contour.length = 0;
      for (let k = 0; k < p.n; k++) contour.push(new THREE.Vector2(p.xs[k], p.zs[k]));
      let tris;
      try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch { tris = []; }
      roofTris.push(tris);
      nWallV += p.n * 4; nRoofV += p.n; nIdx += p.n * 6 + tris.length * 3;
    }
    const nV = nWallV + nRoofV;
    const pos = new Float32Array(nV * 3);
    const nor = new Int8Array(nV * 3);
    const col = new Uint8Array(nV * 3);
    const fu = new Float32Array(nV); // Walls: distance along perimeter (m). Roofs: -1.
    const idx = new Uint32Array(nIdx);
    let v = 0, ii = 0;
    t.ranges = new Map();
    t.ids.forEach((i, m) => {
      const p = polys[i];
      const tall = p.h >= 55;
      const night_ = night;
      const fc = pick(night_ ? NIGHT_FACADE : tall && hash(i) < 0.75 ? GLASS : FACADE, i, 1, night_ ? 0.08 : 0.06);
      const rc = pick(night_ ? NIGHT_ROOF : ROOF, i, 2, 0.08);
      const v0 = v;
      let along = hash(i * 3) * 10;
      for (let k = 0; k < p.n; k++) {
        const j = (k + 1) % p.n;
        const ax = p.xs[k], az = p.zs[k], bx = p.xs[j], bz = p.zs[j];
        const len = Math.hypot(bx - ax, bz - az) || 1;
        // Outward normal for a counterclockwise ring: model (dz,-dx) to Three.js (nx,0,-nz).
        const nx = (bz - az) / len, nz = -(bx - ax) / len;
        const quad = [[ax, 0, az, along], [bx, 0, bz, along + len], [bx, p.h, bz, along + len], [ax, p.h, az, along]];
        for (const [x, y, z, u] of quad) {
          pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = -z;
          nor[v * 3] = Math.round(nx * 127); nor[v * 3 + 1] = 0; nor[v * 3 + 2] = Math.round(-nz * 127);
          col[v * 3] = fc[0] * 255; col[v * 3 + 1] = fc[1] * 255; col[v * 3 + 2] = fc[2] * 255;
          fu[v] = u;
          v++;
        }
        const q = v - 4;
        // Counterclockwise viewed from outside, matching Three.js front faces.
        idx[ii++] = q; idx[ii++] = q + 1; idx[ii++] = q + 2;
        idx[ii++] = q; idx[ii++] = q + 2; idx[ii++] = q + 3;
        along += len;
      }
      const r0 = v;
      for (let k = 0; k < p.n; k++) {
        pos[v * 3] = p.xs[k]; pos[v * 3 + 1] = p.h; pos[v * 3 + 2] = -p.zs[k];
        nor[v * 3] = 0; nor[v * 3 + 1] = 127; nor[v * 3 + 2] = 0;
        col[v * 3] = rc[0] * 255; col[v * 3 + 1] = rc[1] * 255; col[v * 3 + 2] = rc[2] * 255;
        fu[v] = -1;
        v++;
      }
      for (const [a, b, c] of roofTris[m]) {
        // A counterclockwise model x/z ring faces +y in Three.js; reverse otherwise.
        const cr = (p.xs[b] - p.xs[a]) * (p.zs[c] - p.zs[a]) - (p.zs[b] - p.zs[a]) * (p.xs[c] - p.xs[a]);
        idx[ii++] = r0 + a;
        if (cr >= 0) { idx[ii++] = r0 + b; idx[ii++] = r0 + c; } else { idx[ii++] = r0 + c; idx[ii++] = r0 + b; }
      }
      t.ranges.set(i, [v0, v]);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    g.setAttribute('facadeU', new THREE.BufferAttribute(fu, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = `plateau-${key}`;
    group.add(mesh);
    t.mesh = mesh;
    tileMeshes.push(mesh);
    done += t.ids.length;
    if (performance.now() - lastYield > 40) {
      onProgress?.(done / B.length);
      await new Promise((r) => setTimeout(r, 0));
      lastYield = performance.now();
    }
  }

  // 3) Coarse 50 m spatial grid for interference checks.
  const CELL = 50;
  const grid = new Map();
  polys.forEach((p, i) => {
    if (!p) return;
    for (let gx = Math.floor(p.minx / CELL); gx <= Math.floor(p.maxx / CELL); gx++)
      for (let gz = Math.floor(p.minz / CELL); gz <= Math.floor(p.maxz / CELL); gz++) {
        const k = gx * 100003 + gz;
        let arr = grid.get(k);
        if (!arr) grid.set(k, (arr = []));
        arr.push(i);
      }
  });
  const tileOf = new Map();
  for (const t of tiles.values()) for (const i of t.ids) tileOf.set(i, t);

  function buildingsAt(x, z) {
    const out = [];
    const arr = grid.get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL));
    if (!arr) return out;
    for (const i of arr) {
      const p = polys[i];
      if (x < p.minx || x > p.maxx || z < p.minz || z > p.maxz) continue;
      if (pointInPoly(x, z, p.xs, p.zs)) out.push(i);
    }
    return out;
  }
  function setConflict(ids, rgb = [0.86, 0.08, 0.06]) {
    const touched = new Set();
    for (const i of ids) {
      const t = tileOf.get(i);
      if (!t) continue;
      const [a, b] = t.ranges.get(i);
      const col = t.mesh.geometry.attributes.color;
      for (let v = a; v < b; v++) { col.array[v * 3] = rgb[0] * 255; col.array[v * 3 + 1] = rgb[1] * 255; col.array[v * 3 + 2] = rgb[2] * 255; }
      touched.add(col);
    }
    for (const c of touched) c.needsUpdate = true;
  }
  const tris = tileMeshes.reduce((s, m) => s + m.geometry.index.count / 3, 0);
  return { group, material, polys, buildingsAt, setConflict, count: polys.filter(Boolean).length, meshes: tileMeshes.length, tris };
}

function pointInPoly(x, z, xs, zs) {
  let inside = false;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    if ((zs[i] > z) !== (zs[j] > z) && x < ((xs[j] - xs[i]) * (z - zs[i])) / (zs[j] - zs[i]) + xs[i]) inside = !inside;
  }
  return inside;
}

// ---------- Route/building checks: viewer-only diagnostics ----------
// Sample tracks about every 10 m for footprints with height + margin above cruise altitude; skip within station zone.
export function checkConflicts(network, plateau, { clearance = 30, zone = 150, step = 10 } = {}) {
  const out = [];
  const seen = new Set();
  const ids = new Set();
  for (const l of network.lines) {
    for (const dir of ['down', 'up']) {
      const tr = l.tracks?.[dir];
      if (!tr) continue;
      for (let s = 1; s < tr.length; s++) {
        const a = tr[s - 1], b = tr[s];
        const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
        const n = Math.max(1, Math.ceil(len / step));
        for (let k = 0; k <= n; k++) {
          const f = k / n;
          const x = a[0] + (b[0] - a[0]) * f, z = a[2] + (b[2] - a[2]) * f, alt = a[1] + (b[1] - a[1]) * f;
          if (network.stations.some((st) => Math.hypot(st.pos[0] - x, st.pos[1] - z) <= zone)) continue;
          for (const i of plateau.buildingsAt(x, z)) {
            const h = plateau.polys[i].h;
            if (h + clearance <= alt) continue;
            ids.add(i);
            const key = `${l.id}|${dir}|${i}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ line: l.id, dir, x: Math.round(x), z: Math.round(z), alt: Math.round(alt), building_h: h, building: i });
          }
        }
      }
    }
  }
  return { conflicts: out, buildingIds: [...ids] };
}

// ---------- Material: vertex colors, window bands, darker building bases ----------
export function makeBuildingMaterial(night = false) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.04 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = { value: night ? 1 : 0 };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float facadeU;\nvarying float vFU;\nvarying vec3 vWP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFU = facadeU;\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying float vFU;\nvarying vec3 vWP;\nfloat kuroWin = 0.0;\nfloat kuroLit = 0.0;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vFU >= 0.0) {
          // Windows: 3.4 m horizontally, 3.6 m floor height. Blend toward mean color when fwidth becomes large.
          vec2 c = vec2(vFU / 3.4, (vWP.y - 1.2) / 3.6);
          vec2 f = fract(c);
          float w = step(0.16, f.x) * step(f.x, 0.84) * step(0.30, f.y) * step(f.y, 0.86);
          vec2 fw = fwidth(c);
          float aa = clamp(1.0 - 2.2 * max(fw.x, fw.y), 0.0, 1.0);
          float ground = step(4.5, vWP.y); // No window band on the ground floor.
          kuroWin = w * aa * ground;
          vec3 glass = vec3(0.30, 0.36, 0.42);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.62 + glass * 0.25, kuroWin);
          diffuseColor.rgb *= mix(1.0, 0.86, (1.0 - aa) * ground * 0.6);
          vec2 cell = floor(c);
          float lit = step(0.62, fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453)) * w;
          kuroLit = ground * mix(0.1, lit, aa); // Use mean brightness at a distance rather than speckled windows.
        }
        // Slightly darken the base to reduce apparent ground reflection.
        diffuseColor.rgb *= mix(0.66, 1.0, smoothstep(0.0, 26.0, vWP.y));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += uNight * kuroLit * vec3(1.0, 0.78, 0.45) * 0.55;`,
      );
  };
  m.customProgramCacheKey = () => `kuro-bldg-${night ? 'n' : 'd'}`;
  return m;
}

// ---------- LOD2 roof/wall geometry ----------
// Load GLBs listed in app/public/lod2/manifest.json, each containing roof/wall/ground surfaces.
// Native Three.js coordinates: x east, y height above building base, -z north.
export async function loadLod2({ night = false, onProgress } = {}) {
  let man;
  try {
    const r = await fetch('./lod2/manifest.json');
    if (!r.ok) return null;
    man = await r.json();
  } catch { return null; }
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const mats = {
    roof: new THREE.MeshStandardMaterial({ color: night ? 0x2a2f38 : 0x8d8a84, roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide }),
    wall: new THREE.MeshStandardMaterial({ color: night ? 0x3a4352 : 0xd9d4ca, roughness: 0.78, metalness: 0.05, side: THREE.DoubleSide }),
    ground: new THREE.MeshStandardMaterial({ color: night ? 0x22262d : 0x6d6c69, roughness: 1, side: THREE.DoubleSide }),
  };
  const group = new THREE.Group();
  group.name = 'plateau-lod2';
  let done = 0, tris = 0, buildings = 0, failed = 0;
  for (const f of man.files) {
    try {
      const gltf = await loadGltfFile(loader, './' + f.file);
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const name = o.material?.name ?? 'wall';
        o.material = mats[name] ?? mats.wall;
        // Recompute normals and render both sides because source winding varies.
        o.geometry.deleteAttribute('normal');
        o.geometry.computeVertexNormals();
        o.castShadow = true;
        o.receiveShadow = true;
        tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
      });
      group.add(gltf.scene);
      buildings += f.buildings;
    } catch (e) {
      console.warn('LOD2 load failed', f.file, e);
      failed++;
    }
    onProgress?.(++done / man.files.length);
  }
  return { group, buildings, tris: Math.round(tris), files: done, failed };
}

// Read .glb directly. For .gltf.json with data-URI buffers, decode base64 and rebuild GLB before parsing.
// This avoids data-URI fetches, which some hosted pages block.
async function loadGltfFile(loader, url) {
  if (!url.endsWith('.json')) return loader.loadAsync(url);
  const json = await (await fetch(url)).json();
  const buf = json.buffers?.[0];
  const m = /^data:[^,]*;base64,(.*)$/.exec(buf?.uri ?? '');
  if (!m) return loader.loadAsync(url);
  const bin = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
  delete buf.uri;
  buf.byteLength = bin.length;
  const enc = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = (enc.length + 3) & ~3, binLen = (bin.length + 3) & ~3;
  const out = new Uint8Array(12 + 8 + jsonLen + 8 + binLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jsonLen, true); dv.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jsonLen); out.set(enc, 20);
  const b0 = 20 + jsonLen;
  dv.setUint32(b0, binLen, true); dv.setUint32(b0 + 4, 0x004e4942, true);
  out.set(bin, b0 + 8);
  return new Promise((ok, ng) => loader.parse(out.buffer, '', ok, ng));
}
