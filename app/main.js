// 3D ビューア（要件 F9・てった）。今は network.json の駅を箱で置くだけ。
// カメラは ?cam=top / iso / street。座標は Three.js では (x, y, -z)。
import * as THREE from 'three';

const cam = new URLSearchParams(location.search).get('cam') ?? 'iso';
const network = await fetch('./network.json').then((r) => r.json());

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 1, 20000);
const views = { top: [0, 6000, 0.1], iso: [3000, 2500, 3000], street: [600, 120, 600] };
camera.position.set(...views[cam]);
camera.lookAt(0, 0, 0);
scene.add(new THREE.HemisphereLight(0xffffff, 0x223344, 1.2));
scene.add(new THREE.GridHelper(8000, 40, 0x334455, 0x1a2230));

for (const s of network.stations) {
  const box = new THREE.Mesh(new THREE.BoxGeometry(80, s.roof_m, 80), new THREE.MeshStandardMaterial({ color: 0x8899aa }));
  box.position.set(s.pos[0], s.roof_m / 2, -s.pos[1]);
  scene.add(box);
}
for (const l of network.lines) {
  for (const dir of ['down', 'up']) {
    const pts = l.tracks[dir].map(([x, y, z]) => new THREE.Vector3(x, y, -z));
    if (pts.length > 1) scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: l.color })));
  }
}
// TODO(てった): ビル・trajectory.mjs で動く機体・timeline.log の表示

document.getElementById('log').textContent = `駅 ${network.stations.length}・路線 ${network.lines.length}・便 ${network.trips.length}（cam=${cam}）`;
renderer.setAnimationLoop(() => renderer.render(scene, camera));
