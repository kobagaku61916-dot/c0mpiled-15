import * as THREE from 'three';

const PALETTE = {
  0: { color: '#ad80d9', alpha: 0.38, label: 'データ不足・判定保留' },
  1: { color: '#cf3546', alpha: 0.55, label: '施設周辺の概略除外域・境界要確認' },
  2: { color: '#f28b32', alpha: 0.45, label: '建物の設計離隔不足（法定禁止ではない）' },
  3: { color: '#8e949c', alpha: 0.25, label: '地上状況・許可条件の確認が必要' },
  4: { color: '#30d9ef', alpha: 0.65, label: '土地利用から抽出した候補' },
  5: { color: '#7bff81', alpha: 0.85, label: '仮定の落下範囲検査を通った候補' },
};

const VERTEX_SHADER = `
  attribute vec4 cellColor;
  attribute float cellClass;
  varying vec4 vColor;
  varying float vClass;
  void main() {
    vColor = cellColor;
    vClass = cellClass;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  uniform float uTime;
  varying vec4 vColor;
  varying float vClass;
  void main() {
    float glow = vClass > 4.5 ? 1.06 + 0.06 * sin(uTime * 2.2) : 1.0;
    gl_FragColor = vec4(min(vColor.rgb * glow, vec3(1.0)), vColor.a);
  }
`;

function number(value, name) {
  const result = Number(value);
  if (!Number.isFinite(result)) throw new Error(`Invalid airspace ${name}`);
  return result;
}

function checkManifest(manifest) {
  const cell = number(manifest.cell_m, 'cell_m');
  const nx = number(manifest.nx, 'nx');
  const nz = number(manifest.nz, 'nz');
  if (cell <= 0 || !Number.isSafeInteger(nx) || !Number.isSafeInteger(nz) || nx <= 0 || nz <= 0) {
    throw new Error('Invalid airspace grid dimensions');
  }
  number(manifest.x0, 'x0');
  number(manifest.z0, 'z0');
  if (!Array.isArray(manifest.layers) || !manifest.layers.length) {
    throw new Error('Airspace manifest has no layers');
  }
  for (const layer of manifest.layers) {
    number(layer.alt_m, 'alt_m');
    if (typeof layer.file !== 'string' || !layer.file) throw new Error('Airspace layer is missing a file');
  }
}

/** Build one geometry for a complete altitude layer. No mesh is made per cell. */
export function createAirspaceGeometry(manifest, cells) {
  checkManifest(manifest);
  const { nx, nz } = manifest;
  if (!(cells instanceof Uint8Array) || cells.length !== nx * nz) {
    throw new Error(`Airspace layer must contain ${nx * nz} bytes`);
  }

  const counts = new Uint32Array(6);
  for (const cls of cells) {
    if (cls > 5) throw new Error(`Unknown airspace class ${cls}`);
    counts[cls]++;
  }
  const occupied = cells.length;
  const positions = new Float32Array(occupied * 4 * 3);
  const colors = new Float32Array(occupied * 4 * 4);
  const classes = new Float32Array(occupied * 4);
  const indices = new Uint32Array(occupied * 6);
  const rgb = Object.fromEntries(Object.entries(PALETTE).map(([key, value]) => [key, new THREE.Color(value.color)]));
  const x0 = Number(manifest.x0);
  const z0 = Number(manifest.z0);
  const cell = Number(manifest.cell_m);
  let tile = 0;

  for (let j = 0; j < nz; j++) {
    const north = -(z0 + j * cell);
    const south = north - cell;
    for (let i = 0; i < nx; i++) {
      const cls = cells[j * nx + i];
      const west = x0 + i * cell;
      const east = west + cell;
      const p = tile * 12;
      positions.set([west, 0, north, east, 0, north, west, 0, south, east, 0, south], p);
      const c = rgb[cls];
      const alpha = PALETTE[cls].alpha;
      for (let corner = 0; corner < 4; corner++) {
        const offset = tile * 16 + corner * 4;
        colors[offset] = c.r;
        colors[offset + 1] = c.g;
        colors[offset + 2] = c.b;
        colors[offset + 3] = alpha;
        classes[tile * 4 + corner] = cls;
      }
      const v = tile * 4;
      indices.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], tile * 6);
      tile++;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('cellColor', new THREE.BufferAttribute(colors, 4));
  geometry.setAttribute('cellClass', new THREE.BufferAttribute(classes, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return { geometry, counts };
}

function makeLabel(name, night) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.font = '600 32px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = night ? 'rgba(11,18,26,0.90)' : 'rgba(35,14,17,0.86)';
  ctx.fillRect(0, 7, 512, 82);
  ctx.strokeStyle = '#e97778';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 9, 508, 78);
  ctx.fillStyle = '#fff3f3';
  ctx.fillText(String(name), 256, 49, 478);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(110, 21, 1);
  return sprite;
}

function addFacilities(group, facilities, night) {
  for (const facility of facilities || []) {
    const x = number(facility.x, 'facility x');
    const z = number(facility.z, 'facility z');
    const radius = number(facility.radius_m, 'facility radius_m');
    if (radius <= 0) continue;

    const side = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, 150, 64, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x9a1b29, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }),
    );
    side.position.set(x, 75, -z);
    group.add(side);

    const outline = [];
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * Math.PI * 2;
      const b = ((k + 1) / 64) * Math.PI * 2;
      for (const y of [0, 150]) {
        outline.push(radius * Math.cos(a), y, -radius * Math.sin(a), radius * Math.cos(b), y, -radius * Math.sin(b));
      }
      if (k % 16 === 0) {
        outline.push(radius * Math.cos(a), 0, -radius * Math.sin(a), radius * Math.cos(a), 150, -radius * Math.sin(a));
      }
    }
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(outline, 3));
    const edge = new THREE.LineSegments(edgeGeometry, new THREE.LineBasicMaterial({ color: 0xe94b58, transparent: true, opacity: 0.72, depthWrite: false }));
    edge.position.set(x, 0, -z);
    group.add(edge);

    const label = makeLabel(`${facility.name || '対象施設'}（概略）`, night);
    if (label) {
      label.position.set(x, 160, -z);
      group.add(label);
    }
  }
}

function legend(manifest, layers) {
  const sections = layers.map(({ layer, counts }) => {
    const rows = Array.from(counts, (count, cls) => {
      const area = count * Number(manifest.cell_m) ** 2 / 1e6;
      const percent = count / (Number(manifest.nx) * Number(manifest.nz)) * 100;
      return `<tr><td><span class="airspace-swatch" style="background:${PALETTE[cls].color}"></span>${PALETTE[cls].label}</td><td>${area.toFixed(2)}</td><td>${percent.toFixed(1)}%</td></tr>`;
    }).join('');
    return `<section><h4>${Number(layer.alt_m)} m 層${Number.isFinite(layer.buffer_m) ? ` ／ 仮定落下距離 ${layer.buffer_m.toFixed(1)} m` : ''}</h4><table><thead><tr><th>分類</th><th>km²</th><th>割合</th></tr></thead><tbody>${rows}</tbody></table></section>`;
  }).join('');
  return `<div class="airspace-legend"><h3>${Number(manifest.cell_m)} m 空域候補メッシュ</h3><p class="airspace-warning">候補抽出のシミュレーション。飛行許可・安全性を保証しません。</p>${sections}<p>高度は平坦な地表を仮定。地形による対地高度（AGL）の変化・羽田の制限表面は未反映。</p><p>未確認：個別の許可・承認、日没・夜間条件、実際の風雨と機体限界、群衆・イベント、臨時規制。施設円は公示境界ではありません。</p><p>風の比較は速度 15 m/s の仮定式による落下範囲の検査です。減速・運休判断は別途必要です。</p><p><a href="./airspace/README.md" target="_blank" rel="noopener">算出条件・出典</a> ／ <a href="./airspace/manifest.json" target="_blank" rel="noopener">メッシュ定義</a></p></div>`;
}

/** Scenario sheets are loaded on demand; one mesh per altitude. */
export async function loadAirspace({ scene, base = './airspace/', night = false }) {
  if (!scene?.add) throw new TypeError('loadAirspace requires a Three.js scene');
  const root = base.endsWith('/') ? base : `${base}/`;
  const response = await fetch(`${root}manifest.json`);
  if (!response.ok) throw new Error(`Could not load airspace manifest (${response.status})`);
  const manifest = await response.json();
  checkManifest(manifest);
  const scenarios = [{ id: 'static', label: '高度 1:1 の仮定', layers: manifest.layers }, ...(manifest.wind_scenarios || [])];
  const group = new THREE.Group();
  group.name = 'airspace';
  const time = { value: 0 };
  let active = 'static', altitude = 100, request = 0;
  const cache = new Map();
  addFacilities(group, manifest.facilities, night);
  scene.add(group);
  function sync() {
    for (const child of group.children) {
      if (child.userData.alt_m !== undefined) child.visible = child.userData.scenario === active && (altitude === 'all' || child.userData.alt_m === altitude);
    }
  }
  async function getScenario(id) {
    const scenario = scenarios.find(s => s.id === id);
    if (!scenario) throw new RangeError(`Unknown airspace scenario: ${id}`);
    if (!cache.has(id)) {
      const pending = Promise.all(scenario.layers.map(async layer => {
        const r = await fetch(`${root}${layer.file}`);
        if (!r.ok) throw new Error(`Could not load ${layer.file} (${r.status})`);
        return { layer, ...createAirspaceGeometry(manifest, new Uint8Array(await r.arrayBuffer())) };
      })).then(data => {
        for (const { layer, geometry } of data) {
          const material = new THREE.ShaderMaterial({ vertexShader: VERTEX_SHADER, fragmentShader: FRAGMENT_SHADER,
            uniforms: { uTime: time }, transparent: true, depthWrite: false, side: THREE.DoubleSide });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.name = `airspace-${id}-${layer.alt_m}`;
          mesh.position.y = Number(layer.alt_m);
          mesh.renderOrder = 10 + Number(layer.alt_m);
          mesh.userData = { alt_m: Number(layer.alt_m), scenario: id };
          mesh.visible = false;
          group.add(mesh);
        }
        return data;
      }).catch(error => { cache.delete(id); throw error; });
      cache.set(id, pending);
    }
    return cache.get(id);
  }
  let data = await getScenario(active);
  sync();
  return {
    group, scenarios, stats: manifest.stats,
    setLayer(alt) {
      const wanted = alt === 'all' ? 'all' : Number(alt);
      if (wanted !== 'all' && !manifest.layers.some(l => Number(l.alt_m) === wanted)) throw new RangeError(`Unknown airspace altitude: ${alt}`);
      altitude = wanted;
      sync();
    },
    async setScenario(id) {
      const seq = ++request;
      const loaded = await getScenario(id);
      if (seq !== request) return;
      data = loaded;
      active = id;
      sync();
    },
    get legendHtml() { return legend(manifest, data.filter(d => altitude === 'all' || Number(d.layer.alt_m) === altitude)); },
    update(t) { time.value = Number.isFinite(Number(t)) ? Number(t) : 0; },
  };
}
