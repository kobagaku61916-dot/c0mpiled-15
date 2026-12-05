import * as THREE from 'three';

// Exact source-name keys are preserved; only their on-screen labels are translated.
const SOURCE_NAMES = {
  '赤坂プレス・センター': 'Akasaka Press Center',
  'ニューサンノー米軍センター': 'New Sanno U.S. Forces Center',
  '中華人民共和国大使館': 'Embassy of China',
  '三宿駐屯地': 'Mishuku Garrison',
  '日本共産党中央委員会': 'Japanese Communist Party Central Committee',
  '公明党本部': 'Komeito Headquarters',
  '赤坂御用地': 'Akasaka Imperial Grounds',
  '渋谷スクランブルスクエア': 'Shibuya Scramble Square',
  '渋谷ヒカリエ': 'Shibuya Hikarie',
  'セルリアンタワー': 'Cerulean Tower',
  '明治神宮・代々木公園': 'Meiji Shrine / Yoyogi Park',
  '渋谷': 'Shibuya', '表参道': 'Omotesando', '新宿三丁目': 'Shinjuku-sanchome',
  '恵比寿': 'Ebisu', '中目黒': 'Nakameguro', '代官山': 'Daikanyama',
  '明治神宮前': 'Meiji-jingumae', '青山一丁目': 'Aoyama-itchome', '千駄ヶ谷': 'Sendagaya',
};
export const sourceDisplayName = name => SOURCE_NAMES[name] || name;

const PALETTE = {
  0: { color: '#ad80d9', alpha: 0.38, label: 'Missing data; review pending' },
  1: { color: '#cf3546', alpha: 0.55, label: 'Approximate facility zone; verify boundary' },
  2: { color: '#f28b32', alpha: 0.45, label: 'Insufficient model building clearance (not a legal ban)' },
  3: { color: '#8e949c', alpha: 0.25, label: 'Check ground conditions and permissions' },
  4: { color: '#30d9ef', alpha: 0.65, label: 'Land-use candidate' },
  5: { color: '#7bff81', alpha: 0.85, label: 'Passed assumed fall-distance screening' },
};

const CONDITIONAL_PALETTE = {
  ...PALETTE,
  1: { color: '#cf3546', alpha: 0.6, label: 'Official reference zone; check exceptions' },
  2: { color: '#f28b32', alpha: 0.55, label: 'Modeled building collision' },
  3: { color: '#ffcf50', alpha: 0.55, label: 'Review approximate facility area and model margin' },
  4: { color: '#30d9ef', alpha: 0.65, label: 'Conditional candidate, urban included' },
  5: { color: '#7bff81', alpha: 0.85, label: 'Ground-control candidate; site unverified' },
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

    const label = makeLabel(`${sourceDisplayName(facility.name) || 'Designated facility'} (approximate)`, night);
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
    return `<section><h4>${Number(layer.alt_m)} m layer${Number.isFinite(layer.buffer_m) ? ` / assumed fall distance ${layer.buffer_m.toFixed(1)} m` : ''}</h4><table><thead><tr><th>Class</th><th>km²</th><th>Share</th></tr></thead><tbody>${rows}</tbody></table></section>`;
  }).join('');
  const description = mode === 'conditional'
    ? 'Urban candidates are included. Buildings and reference restricted zones are separate. Yellow requests review of a 30 m model margin or approximate facility location; it is not a legal prohibition.'
    : 'Ground-control scenario comparison. Wind screening assumes 15 m/s speed in a fall-distance model; it does not determine operational availability.';
  return `<div class="airspace-legend"><h3>${Number(manifest.cell_m)} m candidate airspace mesh</h3><p class="airspace-warning">Spatial candidates, not approved flight areas.</p><p>${description}</p>${sections}<p>Click a cell to inspect its classification reasons.</p><p>Heights assume flat ground. Terrain-dependent AGL and Haneda airport surfaces are not modeled.</p><p>Unverified: third parties, permissions, day/night conditions, weather and aircraft limits, crowds/events, and temporary restrictions. DID alone does not determine Category III.</p><p>Dashed yellow circles are approximate. Red boundaries are official reference data; verify accuracy and current gazette notices.</p><p><a href="${base}README.md" target="_blank" rel="noopener">Method and sources</a> ／ <a href="${base}manifest.json" target="_blank" rel="noopener">Mesh definition</a></p></div>`;
}

/** Scenario sheets are loaded on demand; one mesh per altitude. */
export async function loadAirspace({ scene, base = './airspace/', night = false }) {
  if (!scene?.add) throw new TypeError('loadAirspace requires a Three.js scene');
  const root = base.endsWith('/') ? base : `${base}/`;
  const response = await fetch(`${root}manifest.json`);
  if (!response.ok) throw new Error(`Could not load airspace manifest (${response.status})`);
  const manifest = await response.json();
  checkManifest(manifest);
  const modes = manifest.modes || [{ id: 'conservative', label: 'Ground-control assumptions', layers: manifest.layers, wind_scenarios: manifest.wind_scenarios }];
  const scenarioList = mode => {
    const m = modes.find(m => m.id === mode);
    if (!m) throw new RangeError(`Unknown airspace mode: ${mode}`);
    return [{ id: 'static', label: 'Height 1:1 assumption', layers: m.layers }, ...(m.wind_scenarios || [])];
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
