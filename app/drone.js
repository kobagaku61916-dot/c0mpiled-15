// 機体モデル（てった）: 手続き生成のマルチコプター（スパン約 1m）。app/public/models/drone.glb があればそれを使う。
// 本物の縮尺だと俯瞰では点にもならないので、画面上の最小サイズを保つ拡大は main.js 側で行う。
import * as THREE from 'three';

const SPAN = 1.0; // m（モーター軸の対角距離）

export function makeProceduralDrone(accent = '#ffffff') {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.55, metalness: 0.35 });
  const shell = new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.4, metalness: 0.1 });
  const band = new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 0.9, roughness: 0.4 });
  // 胴体
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.26), shell);
  g.add(body);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.06, 16), dark);
  top.position.y = 0.09;
  g.add(top);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.035, 0.28), band);
  stripe.position.y = -0.02;
  g.add(stripe);
  // カメラ（前方下）
  const cam = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), dark);
  cam.position.set(0.17, -0.08, 0);
  g.add(cam);
  // アーム・モーター・ローター
  const r = SPAN / 2;
  const armGeo = new THREE.CylinderGeometry(0.018, 0.018, r, 8);
  armGeo.rotateZ(Math.PI / 2);
  armGeo.translate(r / 2, 0, 0);
  const motorGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.06, 12);
  const discGeo = new THREE.CircleGeometry(0.19, 28);
  discGeo.rotateX(-Math.PI / 2);
  const discMat = new THREE.MeshBasicMaterial({ color: 0x1c1f24, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false });
  const bladeGeo = new THREE.BoxGeometry(0.38, 0.006, 0.03);
  const rotors = [];
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    const arm = new THREE.Mesh(armGeo, dark);
    arm.rotation.y = -a;
    g.add(arm);
    const mx = Math.cos(a) * r, mz = Math.sin(a) * r;
    const motor = new THREE.Mesh(motorGeo, dark);
    motor.position.set(mx, 0.03, mz);
    g.add(motor);
    const rotor = new THREE.Group();
    rotor.position.set(mx, 0.075, mz);
    rotor.add(new THREE.Mesh(discGeo, discMat));
    const blade = new THREE.Mesh(bladeGeo, dark);
    rotor.add(blade);
    rotor.userData.dir = k % 2 ? 1 : -1;
    g.add(rotor);
    rotors.push(rotor);
  }
  // スキッド
  const legGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.16, 6);
  const skidGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.42, 6);
  skidGeo.rotateZ(Math.PI / 2);
  for (const s of [-1, 1]) {
    for (const f of [-1, 1]) {
      const leg = new THREE.Mesh(legGeo, dark);
      leg.position.set(f * 0.1, -0.13, s * 0.11);
      leg.rotation.x = s * 0.25;
      g.add(leg);
    }
    const skid = new THREE.Mesh(skidGeo, dark);
    skid.position.set(0, -0.21, s * 0.14);
    g.add(skid);
  }
  // 航法灯（左 赤・右 緑）と上面の白いストロボ
  const lamp = new THREE.SphereGeometry(0.025, 8, 6);
  const red = new THREE.Mesh(lamp, new THREE.MeshBasicMaterial({ color: 0xff2a2a }));
  red.position.set(Math.cos((3 * Math.PI) / 4) * r, 0.0, Math.sin((3 * Math.PI) / 4) * r);
  const green = new THREE.Mesh(lamp, new THREE.MeshBasicMaterial({ color: 0x2aff6a }));
  green.position.set(Math.cos(Math.PI / 4) * r, 0.0, Math.sin(Math.PI / 4) * r);
  const strobe = new THREE.Mesh(lamp, new THREE.MeshBasicMaterial({ color: 0xffffff }));
  strobe.position.set(0, 0.13, 0);
  g.add(red, green, strobe);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return { root: g, rotors, accent: band, strobe };
}

// app/public/models/drone.glb があれば読む（無ければ null）。スパンが約 1m になるよう縮尺を合わせる。
export async function loadDroneGLB(url = './models/drone.glb') {
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) return null;
    const buf = await r.arrayBuffer();
    // 無いファイルに index.html が返ることがあるので、glTF バイナリのマジックを確かめる
    if (buf.byteLength < 12 || new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== 'glTF') return null;
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new Promise((ok, ng) => new GLTFLoader().parse(buf, './models/', ok, ng));
    const model = gltf.scene;
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    // Official STEP conversion already uses metres; retain its physical size.
    // Other optional GLBs keep the historical normalized placeholder behavior.
    const officialM400 = gltf.parser.json.asset?.extras?.source === 'https://dl.djicdn.com/downloads/Matrice_400/DJI_Matrice_400_3D_Model.stp';
    const s = officialM400 ? 1 : SPAN / Math.max(size.x, size.z, 1e-6);
    model.scale.setScalar(s);
    const c = box.getCenter(new THREE.Vector3()).multiplyScalar(s);
    model.position.sub(c);
    model.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    const wrap = new THREE.Group();
    wrap.add(model);
    return wrap;
  } catch (e) {
    console.warn('drone.glb を読めないので手続き生成の機体を使います:', e.message);
    return null;
  }
}

// GLB をもとにした機体。路線色はアクセントのリングで出す
export function makeGLBDrone(template, accent) {
  const g = new THREE.Group();
  g.add(template.clone(true));
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.32, 0.02, 8, 32),
    new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 0.9 }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = -0.05;
  g.add(ring);
  return { root: g, rotors: [], accent: ring.material, strobe: null };
}

export const DRONE_SPAN = SPAN;
