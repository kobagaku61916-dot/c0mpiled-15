import * as THREE from 'three';

const PALETTE = {
  0: { color: '#ad80d9', alpha: 0.38, label: 'データ不足・判定保留' },
  1: { color: '#cf3546', alpha: 0.55, label: '施設周辺の概略除外域・境界要確認' },
  2: { color: '#f28b32', alpha: 0.45, label: '建物の設計離隔不足（法定禁止ではない）' },
  3: { color: '#8e949c', alpha: 0.25, label: '地上状況・許可条件の確認が必要' },
  4: { color: '#30d9ef', alpha: 0.65, label: '土地利用から抽出した候補' },
  5: { color: '#7bff81', alpha: 0.85, label: '仮定の落下範囲検査を通った候補' },
};

const CONDITIONAL_PALETTE = {
  ...PALETTE,
  1: { color: '#cf3546', alpha: 0.6, label: '公式配信の規制区域・例外手続要確認' },
  2: { color: '#f28b32', alpha: 0.55, label: '建物実体モデルとの衝突' },
  3: { color: '#ffcf50', alpha: 0.55, label: '概略施設域・設計余裕の追加確認' },
  4: { color: '#30d9ef', alpha: 0.65, label: '市街地を含む条件付き候補' },
  5: { color: '#7bff81', alpha: 0.85, label: '地上管理の候補・現地未確認' },
};
const paletteFor = mode => mode === 'conditional' ? CONDITIONAL_PALETTE : PALETTE;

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
export function createAirspaceGeometry(manifest, cells, mode = 'conservative') {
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
  const palette = paletteFor(mode);
  const rgb = Object.fromEntries(Object.entries(palette).map(([key, value]) => [key, new THREE.Color(value.color)]));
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
      const alpha = palette[cls].alpha;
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
  ctx.strokeStyle = '#ffcf50';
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

    const outline = [];
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * Math.PI * 2;
      const b = ((k + 1) / 64) * Math.PI * 2;
      for (const y of [152]) {
        outline.push(radius * Math.cos(a), y, -radius * Math.sin(a), radius * Math.cos(b), y, -radius * Math.sin(b));
      }
    }
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(outline, 3));
    const edge = new THREE.LineSegments(edgeGeometry, new THREE.LineDashedMaterial({ color: 0xffcf50, dashSize: 35, gapSize: 25, transparent: true, opacity: 0.48, depthWrite: false }));
    edge.computeLineDistances();
    edge.position.set(x, 0, -z);
    group.add(edge);

    const label = makeLabel(`${facility.name || '対象施設'}（概略）`, night);
    if (label) {
      label.position.set(x, 160, -z);
      group.add(label);
    }
  }
}

function legend(manifest, layers, mode, base) {
  const palette = paletteFor(mode);
  const sections = layers.map(({ layer, counts }) => {
    const rows = Array.from(counts, (count, cls) => {
      const area = count * Number(manifest.cell_m) ** 2 / 1e6;
      const percent = count / (Number(manifest.nx) * Number(manifest.nz)) * 100;
      return `<tr><td><span class="airspace-swatch" style="background:${palette[cls].color}"></span>${palette[cls].label}</td><td>${area.toFixed(2)}</td><td>${percent.toFixed(1)}%</td></tr>`;
    }).join('');
    return `<section><h4>${Number(layer.alt_m)} m 層${Number.isFinite(layer.buffer_m) ? ` ／ 仮定落下距離 ${layer.buffer_m.toFixed(1)} m` : ''}</h4><table><thead><tr><th>分類</th><th>km²</th><th>割合</th></tr></thead><tbody>${rows}</tbody></table></section>`;
  }).join('');
  const description = mode === 'conditional'
    ? '市街地も候補に含め、建物実体と規制区域を分けて表示。黄色は設計上の 30 m 余裕や施設の概略位置の追加確認であり、法定の禁止判定ではありません。'
    : '地上管理を仮定した比較です。風の比較は速度 15 m/s の仮定式による落下範囲検査で、運航可否の判定ではありません。';
  return `<div class="airspace-legend"><h3>${Number(manifest.cell_m)} m 空域候補メッシュ</h3><p class="airspace-warning">空間上の候補です。飛行許可取得済みの区域ではありません。</p><p>${description}</p>${sections}<p>セルをクリックすると分類の理由を表示します。</p><p>高度は平坦な地表を仮定。地形による対地高度（AGL）の変化・羽田の制限表面は未反映。</p><p>未確認：第三者の存在、個別の許可・承認、日没・夜間条件、風雨と機体限界、群衆・イベント、臨時規制。DIDだけでカテゴリーⅢが確定するわけではありません。</p><p>黄色の破線円は概略位置。赤い境界は公式配信データですが、境界誤差や最新の告示との照合が残ります。</p><p><a href="${base}README.md" target="_blank" rel="noopener">算出条件・出典</a> ／ <a href="${base}manifest.json" target="_blank" rel="noopener">メッシュ定義</a></p></div>`;
}

/** Scenario sheets are loaded on demand; one mesh per altitude. */
export async function loadAirspace({ scene, base = './airspace/', night = false }) {
  if (!scene?.add) throw new TypeError('loadAirspace requires a Three.js scene');
  const root = base.endsWith('/') ? base : `${base}/`;
  const response = await fetch(`${root}manifest.json`);
  if (!response.ok) throw new Error(`Could not load airspace manifest (${response.status})`);
  const manifest = await response.json();
  checkManifest(manifest);
  const modes = manifest.modes || [{ id: 'conservative', label: '地上管理の仮定比較', layers: manifest.layers, wind_scenarios: manifest.wind_scenarios }];
  const scenarioList = mode => {
    const m = modes.find(m => m.id === mode);
    if (!m) throw new RangeError(`Unknown airspace mode: ${mode}`);
    return [{ id: 'static', label: '高度 1:1 の仮定', layers: m.layers }, ...(m.wind_scenarios || [])];
  };
  const group = new THREE.Group();
  group.name = 'airspace';
  const time = { value: 0 };
  let mode = manifest.default_mode || modes[0].id, active = 'static', altitude = 100, request = 0;
  const cache = new Map();
  for (const m of modes) {
    const facilityGroup = new THREE.Group();
    facilityGroup.userData.facilityMode = m.id;
    addFacilities(facilityGroup, m.approximate_facilities || manifest.facilities, night);
    group.add(facilityGroup);
  }
  if (manifest.official_zones_file) {
    const zonesResponse = await fetch(`${root}${manifest.official_zones_file}`);
    if (!zonesResponse.ok) throw new Error('Could not load official zone boundaries');
    const zones = await zonesResponse.json();
    const segments = [];
    const kx = 111319.49 * Math.cos(35.6580 * Math.PI / 180);
    for (const feature of zones.features || []) {
      const geometry = feature.geometry;
      const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
      for (const polygon of polygons) for (const ring of polygon) {
        for (let i = 1; i < ring.length; i++) {
          for (const coord of [ring[i - 1], ring[i]]) segments.push((coord[0] - 139.7016) * kx, 154, -(coord[1] - 35.6580) * 110940);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(segments, 3));
    const boundary = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#ff314a', transparent: true, opacity: 0.95, depthWrite: false }));
    boundary.name = 'airspace-official-boundaries';
    group.add(boundary);
  }
  scene.add(group);
  function sync() {
    for (const child of group.children) {
      if (child.userData.facilityMode) child.visible = child.userData.facilityMode === mode;
      if (child.userData.alt_m !== undefined) child.visible = child.userData.mode === mode && child.userData.scenario === active && (altitude === 'all' || child.userData.alt_m === altitude);
    }
  }
  async function getScenario(id, wantedMode = mode) {
    const scenario = scenarioList(wantedMode).find(s => s.id === id);
    if (!scenario) throw new RangeError(`Unknown airspace scenario: ${id}`);
    const key = `${wantedMode}:${id}`;
    if (!cache.has(key)) {
      const pending = Promise.all(scenario.layers.map(async layer => {
        const r = await fetch(`${root}${layer.file}`);
        if (!r.ok) throw new Error(`Could not load ${layer.file} (${r.status})`);
        const cells = new Uint8Array(await r.arrayBuffer());
        let reasons = null;
        if (layer.reason_file) {
          const rr = await fetch(`${root}${layer.reason_file}`);
          if (!rr.ok) throw new Error(`Could not load ${layer.reason_file}`);
          const bytes = await rr.arrayBuffer();
          if (bytes.byteLength !== cells.length * 2) throw new Error('Invalid airspace reason grid');
          const view = new DataView(bytes);
          reasons = Uint16Array.from(cells, (_, i) => view.getUint16(i * 2, true));
        }
        return { layer, cells, reasons, ...createAirspaceGeometry(manifest, cells, wantedMode) };
      })).then(data => {
        for (const { layer, geometry } of data) {
          const material = new THREE.ShaderMaterial({ vertexShader: VERTEX_SHADER, fragmentShader: FRAGMENT_SHADER,
            uniforms: { uTime: time }, transparent: true, depthWrite: false, side: THREE.DoubleSide });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.name = `airspace-${wantedMode}-${id}-${layer.alt_m}`;
          mesh.position.y = Number(layer.alt_m);
          mesh.renderOrder = 10 + Number(layer.alt_m);
          mesh.userData = { alt_m: Number(layer.alt_m), scenario: id, mode: wantedMode };
          mesh.visible = false;
          group.add(mesh);
        }
        return data;
      }).catch(error => { cache.delete(key); throw error; });
      cache.set(key, pending);
    }
    return cache.get(key);
  }
  let data = await getScenario(active);
  sync();
  return {
    group, modes, stats: manifest.stats,
    get mode() { return mode; },
    get scenario() { return active; },
    get scenarios() { return scenarioList(mode); },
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
    async setMode(id) {
      const seq = ++request;
      const loaded = await getScenario('static', id);
      if (seq !== request) return;
      data = loaded;
      mode = id;
      active = 'static';
      sync();
    },
    inspectCell(x, z, alt = altitude) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
      const i = Math.floor((x - manifest.x0) / manifest.cell_m);
      const j = Math.floor((z - manifest.z0) / manifest.cell_m);
      const sheet = data.find(d => Number(d.layer.alt_m) === Number(alt));
      if (!sheet || i < 0 || j < 0 || i >= manifest.nx || j >= manifest.nz) return null;
      const index = j * manifest.nx + i;
      const cls = sheet.cells[index];
      const bits = sheet.reasons?.[index] || 0;
      return { i, j, alt_m: Number(alt), class: cls, label: paletteFor(mode)[cls].label, mode, scenario: active, reason_bits: bits,
        reasons: Object.entries(manifest.reason_bits || {}).filter(([bit]) => bits & Number(bit)).map(([, name]) => name) };
    },
    get legendHtml() { return legend(manifest, data.filter(d => altitude === 'all' || Number(d.layer.alt_m) === altitude), mode, root); },
    update(t) { time.value = Number.isFinite(Number(t)) ? Number(t) : 0; },
  };
}
