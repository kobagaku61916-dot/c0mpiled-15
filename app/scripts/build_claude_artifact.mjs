// Build a single, dependency-free HTML file that can be used as a Claude Artifact.
// Run after road_ports.py and road_routes.py have generated their JSON outputs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
function option(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  if (!process.argv[index + 1] || process.argv[index + 1].startsWith('--')) throw new Error(`${name} requires a path`);
  return path.resolve(process.argv[index + 1]);
}
const dataDir = option('--data-dir', path.resolve(here, '../public/airspace'));
const routesData = JSON.parse(fs.readFileSync(path.join(dataDir, 'road-routes.json'), 'utf8'));
const portsData = JSON.parse(fs.readFileSync(path.join(dataDir, 'road-ports.json'), 'utf8'));
const ports = (portsData.ports || []).map(p => ({
  id: p.id,
  name: p.name,
  site: p.site_position || p.position || null,
  attach: p.route_attach_position || null,
  score: p.demand_score ?? p.demand_proxy_score ?? p.score ?? null,
  usage: p.site_building?.usage_label || '',
  nearbyBuildings: p.demand_proxies?.building_count ?? null,
  connectorVerified: Boolean(p.connector_verified),
  reason: p.demand_proxy || p.reason || p.selection_reason || '',
}));
const successful = (routesData.routes || []).filter(r => r.kind === 'demand_port_pair' && r.status === 'success' && r.points?.length > 1);
const routes = successful.map(r => ({
  id: r.id,
  from: r.from_port,
  to: r.to_port,
  fromName: r.from_name,
  toName: r.to_name,
  length: r.length_m ?? r.distance_m ?? null,
  points: r.points.map(p => p.map(v => Math.round(Number(v) * 10) / 10)),
}));
const sourceRoutes = new Map((routesData.routes || []).map(r => [r.id, r]));
const modes = [{ id: 'primary', label: '主経路', color: '#2b9ac9', requests: routesData.summary.port_pair_requests ?? routes.length, successes: routes.length }];
for (const [file, prefix, title, key, altitudes] of [
  ['road-route-altitudes.json', 'fixed', '定高度', 'altitude_m', [60, 100, 140]],
  ['road-route-ramps.json', 'ramp', '斜め上昇下降', 'cruise_altitude_m', [60, 140]],
]) {
  const location = path.join(dataDir, file);
  if (!fs.existsSync(location)) continue;
  const source = JSON.parse(fs.readFileSync(location, 'utf8'));
  for (const altitude of altitudes) {
    const requests = source.routes.filter(r => Number(r[key]) === altitude);
    const successes = requests.filter(r => r.status === 'success');
    const compact = successes.map(r => {
      const geometry = r.points || sourceRoutes.get(r.geometry_ref?.route_id)?.points;
      if (!geometry?.length) throw new Error(`Missing geometry for ${r.id}`);
      return { id: r.id, from: r.from_port, to: r.to_port, length: r.length_m,
        points: geometry.map(p => p.map(v => Math.round(Number(v) * 10) / 10)),
        primary: r.primary_route_id, altitude, gradient: r.max_gradient ?? null };
    });
    modes.push({ id: `${prefix}-${altitude}`, label: `${title} ${altitude} m`, color: prefix === 'ramp' ? '#f3a75c' : '#b59af5',
      requests: requests.length, successes: successes.length, routes: compact });
  }
}
const { origin_lat: lat0, origin_lon: lon0, kx, kz } = routesData.coordinate_system;
const mesh = {};
for (const alt of [60, 100, 140]) {
  const collection = JSON.parse(fs.readFileSync(path.join(dataDir, `mesh-conditional-${alt}.geojson`), 'utf8'));
  mesh[alt] = collection.features.map(f => {
    const ring = f.geometry.coordinates[0];
    const xx = ring.map(([lon]) => (lon - lon0) * kx);
    const zz = ring.map(([, lat]) => (lat - lat0) * kz);
    return [Math.round(Math.min(...xx)), Math.round(Math.min(...zz)),
      Math.round(Math.max(...xx)), Math.round(Math.max(...zz)), Number(f.properties.class_id)];
  });
}
const data = {
  ports,
  routes,
  modes,
  mesh,
  summary: routesData.summary || {},
  generatedAt: new Date().toISOString(),
  note: '候補経路です。離着陸サイトと車道上空の接続、飛行許可、地形・電線等は未検証。高度は地表標高未補正の仮定値です。',
};
const safeJson = JSON.stringify({ encoding: 'gzip-base64', payload: gzipSync(JSON.stringify(data), { level: 9 }).toString('base64') });
const html = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KŪRO 渋谷・車道上空3D経路候補</title>
<style>
:root{font-family:Inter,"Noto Sans JP",system-ui,sans-serif;color:#eaf3ff;background:#07101d}*{box-sizing:border-box}body{margin:0}button,input,select{font:inherit}#app{height:100vh;min-height:600px;display:grid;grid-template-columns:300px minmax(0,1fr)}aside{padding:20px;border-right:1px solid #233950;background:#0c1928;overflow:auto}h1{font-size:21px;margin:0 0 4px;letter-spacing:.04em}h2{font-size:13px;color:#8fb0cf;text-transform:uppercase;letter-spacing:.1em;margin:26px 0 9px}.sub{font-size:12px;color:#8aa6be;line-height:1.6}.stat{display:flex;gap:12px;margin-top:20px}.stat div{flex:1;padding:12px;background:#13273b;border:1px solid #23415a;border-radius:9px}.stat strong{display:block;font-size:22px;color:#5be0c8}.stat span{font-size:11px;color:#99b4cb}.control{display:block;margin:13px 0;color:#a5bed2;font-size:12px}.control select,.control input{width:100%;margin-top:6px;background:#071422;color:#eaf3ff;border:1px solid #31516b;padding:9px;border-radius:7px}.control input[type=range]{padding:0}.btn{width:100%;border:1px solid #31516b;background:#16314a;color:#dff3ff;border-radius:7px;padding:9px;cursor:pointer}.btn:hover{background:#224764}.detail{padding:13px;background:#10283b;border:1px solid #2e526c;border-radius:8px;font-size:13px;line-height:1.65}.detail b{color:#65e0cb}.warning{font-size:11px;line-height:1.6;color:#b5c7d9;margin-top:20px;padding:12px;border-left:3px solid #e3ad56;background:#192739}.legend{font-size:11px;color:#a5bed2;line-height:1.8}.swatch{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px}.stage{position:relative;min-width:0;overflow:hidden;background:radial-gradient(circle at 50% 25%,#183952 0,#091723 65%,#06101b 100%)}canvas{display:block;width:100%;height:100%;cursor:grab;touch-action:none}canvas.dragging{cursor:grabbing}.hud{position:absolute;top:16px;left:18px;font-size:12px;color:#a6c0d5;background:#071522c9;padding:9px 11px;border:1px solid #274159;border-radius:7px;pointer-events:none}.corner{position:absolute;right:15px;bottom:14px;color:#8ca9be;font-size:11px;pointer-events:none}@media(max-width:700px){#app{grid-template-columns:1fr;grid-template-rows:auto minmax(420px,1fr);height:auto;min-height:100vh}aside{border-right:0;border-bottom:1px solid #233950;padding:15px}.stage{height:65vh;min-height:420px}h2{margin-top:16px}}
</style></head><body><div id="app"><aside><h1>KŪRO / 渋谷</h1><div class="sub">車道上空 3D 経路候補 · オフライン閲覧用</div><div class="stat"><div><strong id="port-count">0</strong><span>候補ポート</span></div><div><strong id="route-count">0</strong><span>生成済み経路</span></div></div><h2>表示</h2><label class="control">空域メッシュ<select id="mesh-layer"><option value="100">100 m</option><option value="60">60 m</option><option value="140">140 m</option><option value="off">非表示</option></select></label><label class="control">ポートで絞る<select id="port-filter"><option value="">すべてのポート</option></select></label><label class="control">経路を選択<select id="route-select"><option value="">選択なし</option></select></label><label class="control">同時表示数 <span id="limit-label"></span><input type="range" id="limit" min="10" max="250" value="100" step="10"></label><button id="reset" class="btn">視点を戻す</button><h2>選択した経路</h2><div id="detail" class="detail">経路を選択すると詳細を表示します。</div><h2>凡例・操作</h2><div class="legend"><span class="swatch" style="background:#45d4c7"></span>ポート候補サイト　<span class="swatch" style="background:#efaa55"></span>車道上空の接続点<br><span class="swatch" style="background:#d25f69"></span>公式参考区域　<span class="swatch" style="background:#4bbe98"></span>条件付き候補　<span class="swatch" style="background:#e5b566"></span>追加確認<br>青い線＝車道上空の経路　白い線＝選択経路<br>ドラッグ：回転／ホイール：拡大縮小</div><div class="warning">空域メッシュは許可済み空域ではありません。候補サイトと車道上空の接続も未検証です。離着陸、個別許可、地形・架線・交通・第三者リスク等の確認前に実飛行へ使用できません。高さ方向は見やすさのため4倍に強調しています。</div></aside><div class="stage"><canvas id="scene"></canvas><div class="hud" id="hud">経路を読み込み中…</div><div class="corner">X 東西 / Z 南北 / Y 仮定高度</div></div></div><script type="application/json" id="kuro-data">${safeJson}</script><script>
(async()=>{'use strict';
const dataElement=document.getElementById('kuro-data');
let data=JSON.parse(dataElement.textContent);
if(data.encoding==='gzip-base64'){
  const bytes=Uint8Array.from(atob(data.payload),c=>c.charCodeAt(0));
  data=JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
  dataElement.textContent=JSON.stringify(data);
}
const modes=data.modes||[{id:'primary',label:'主経路',color:'#2b9ac9',successes:data.routes.length,requests:data.routes.length}];
let activeMode=modes[0],activeRoutes=data.routes;
const cvs=document.getElementById('scene'),ctx=cvs.getContext('2d');
const portFilter=document.getElementById('port-filter'),routeSelect=document.getElementById('route-select'),meshLayer=document.getElementById('mesh-layer'),limit=document.getElementById('limit'),detail=document.getElementById('detail');
const byPort=new Map(data.ports.map(p=>[p.id,p]));
const byRoute=new Map(),routesByPort=new Map(),searchText=new Map();
const normalized=value=>String(value??'').normalize('NFKC').toLocaleLowerCase('ja-JP');
const routeName=r=>(r.fromName||byPort.get(r.from)?.name||r.from)+' → '+(r.toName||byPort.get(r.to)?.name||r.to);
function indexRoutes(){byRoute.clear();routesByPort.clear();searchText.clear();
for(const r of activeRoutes){byRoute.set(r.id,r);
  searchText.set(r.id,normalized(r.id+' '+routeName(r)+' '+r.from+' '+r.to));
  for(const id of new Set([r.from,r.to])){if(!routesByPort.has(id))routesByPort.set(id,[]);routesByPort.get(id).push(r)}
}
}
indexRoutes();
const modeLabel=document.createElement('label');modeLabel.className='control';modeLabel.textContent='経路モード';
const modeSelect=document.createElement('select');modeSelect.id='route-mode';for(const mode of modes)modeSelect.add(new Option(mode.label,mode.id));modeLabel.append(modeSelect);meshLayer.parentElement.before(modeLabel);
const modeHint=document.createElement('div');modeHint.id='mode-status';modeHint.className='sub';modeLabel.after(modeHint);
function modeStatus(){modeHint.textContent=activeMode.label+'：成功 '+activeMode.successes+' / 要求 '+activeMode.requests+' 件（全成功経路収録）。'+(activeMode.id.startsWith('ramp')?'橙線：接続点の高度を保つ斜め上昇下降の候補。':activeMode.id.startsWith('fixed')?'紫線：定高度候補。橙の接続点も当該高度へ移動して表示（接続未検証）。':'青線：主経路。')+' 飛行許可・同時運航能力は未検証。';document.getElementById('route-count').textContent=activeRoutes.length.toLocaleString('ja-JP')}
modeStatus();
const searchLabel=document.createElement('label');searchLabel.className='control';searchLabel.textContent='経路ID・ポート名で検索';
const routeSearch=document.createElement('input');routeSearch.id='route-search';routeSearch.type='search';routeSearch.placeholder='例: P01 または 渋谷';routeSearch.setAttribute('aria-label','経路ID・ポート名で検索');searchLabel.append(routeSearch);
const resultHint=document.createElement('div');resultHint.id='route-search-status';resultHint.className='sub';resultHint.setAttribute('role','status');
routeSelect.parentElement.before(searchLabel,resultHint);
document.getElementById('port-count').textContent=data.ports.length;
document.getElementById('route-count').textContent=data.routes.length.toLocaleString('ja-JP');
for(const p of data.ports){const o=document.createElement('option');o.value=p.id;o.textContent=p.name||p.id;portFilter.append(o)}
const box={minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity};
function include(p){if(!p)return;box.minX=Math.min(box.minX,p[0]);box.maxX=Math.max(box.maxX,p[0]);box.minZ=Math.min(box.minZ,p[2]);box.maxZ=Math.max(box.maxZ,p[2])}
for(const p of data.ports){include(p.site);include(p.attach)}for(const r of data.routes)for(const p of r.points)include(p);
if(!Number.isFinite(box.minX)){box.minX=-500;box.maxX=500;box.minZ=-500;box.maxZ=500}
const center={x:(box.minX+box.maxX)/2,z:(box.minZ+box.maxZ)/2};
let yaw=-0.62,pitch=.72,zoom=1,selected='',width=1,height=1,drag=null;
let filteredRoutes=[],projection=null,pendingFrame=0,frameCount=0,lastDrawMs=0,visibleIds=[];
function visible(){return filteredRoutes}
function routeOptions(){
  const tokens=normalized(routeSearch.value).trim().split(/\\s+/).filter(Boolean);
  const source=portFilter.value?(routesByPort.get(portFilter.value)||[]):activeRoutes;
  filteredRoutes=tokens.length?source.filter(r=>tokens.every(token=>searchText.get(r.id).includes(token))):source;
  if(!filteredRoutes.some(r=>r.id===selected))selected='';
  const options=filteredRoutes.slice(0,200);
  if(selected&&!options.some(r=>r.id===selected)){if(options.length===200)options.pop();options.push(byRoute.get(selected))}
  const elements=[new Option('選択なし',''),...options.map(r=>new Option(r.id+' · '+routeName(r),r.id))];
  routeSelect.replaceChildren(...elements);routeSelect.value=selected;
  resultHint.textContent='検索一致 '+filteredRoutes.length+' 件 ／ 一覧 '+options.length+' 件'+(filteredRoutes.length>options.length?'。ID・名称を入力して絞り込めます。':'');
  updateDetail();
}
function updateDetail(){const r=byRoute.get(selected),p=byPort.get(portFilter.value);if(!r&&!p){detail.textContent='経路またはポートを選択すると詳細を表示します。';return}let lines;if(r){const a=byPort.get(r.from),b=byPort.get(r.to);const len=r.length==null?'未記録':(r.length/1000).toFixed(2)+' km';lines=[r.id+' · '+(a?.name||r.from)+' → '+(b?.name||r.to),'経路長: '+len,'経由点: '+r.points.length,'サイト⇄車道接続: 未検証']}else{lines=[p.name||p.id,'需要代理スコア: '+(p.score??'未記録')+' / 100','建物用途: '+(p.usage||'未記録'),'周辺建物: '+(p.nearbyBuildings??'未記録')+'棟','サイト⇄車道接続: 未検証']}detail.replaceChildren();for(const [i,s] of lines.entries()){const e=document.createElement(i===0?'b':'div');e.textContent=s;detail.append(e)}}
function scale(){return Math.min(width,height)*.72/Math.max(box.maxX-box.minX,box.maxZ-box.minZ,500)*zoom}
function updateProjection(){const k=scale(),cy=Math.cos(yaw),sy=Math.sin(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch);projection={a:cy*k,b:sy*sp*k,c:-sy*k,d:cy*sp*k,e:width/2-center.x*cy*k+center.z*sy*k,f:height*.56-center.x*sy*sp*k-center.z*cy*sp*k,h:4*cp*k}}
function project(p){const m=projection;return [m.a*p[0]+m.c*p[2]+m.e,m.b*p[0]+m.d*p[2]+m.f-m.h*p[1]]}
function line(points,color,stroke=1,alpha=1){if(points.length<2)return;ctx.beginPath();points.forEach((p,i)=>{const [x,y]=project(p);if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)});ctx.strokeStyle=color;ctx.lineWidth=stroke;ctx.globalAlpha=alpha;ctx.stroke();ctx.globalAlpha=1}
function dot(p,color,r){const [x,y]=project(p);ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill()}
function grid(){const x0=Math.floor(box.minX/500)*500,x1=Math.ceil(box.maxX/500)*500,z0=Math.floor(box.minZ/500)*500,z1=Math.ceil(box.maxZ/500)*500;for(let x=x0;x<=x1;x+=500)line([[x,0,z0],[x,0,z1]],'#2b5465',1,.34);for(let z=z0;z<=z1;z+=500)line([[x0,0,z],[x1,0,z]],'#2b5465',1,.34)}
const meshColor={1:'#d25f69',2:'#9d374e',3:'#e5b566',4:'#4bbe98',5:'#4cbed3'};
const meshPaths=new Map();
function drawMesh(){
  const alt=Number(meshLayer.value),cells=data.mesh[alt];if(!cells)return;
  if(!meshPaths.has(alt)){const groups=new Map();for(const [x0,z0,x1,z1,category] of cells){if(!groups.has(category))groups.set(category,new Path2D());groups.get(category).rect(x0,z0,x1-x0,z1-z0)}meshPaths.set(alt,groups)}
  const m=projection;ctx.save();ctx.globalAlpha=.3;ctx.transform(m.a,m.b,m.c,m.d,m.e,m.f-alt*m.h);
  for(const [category,path] of meshPaths.get(alt)){ctx.fillStyle=meshColor[category]||'#536579';ctx.fill(path)}ctx.restore();
}
function draw(){
  const started=performance.now();updateProjection();ctx.clearRect(0,0,width,height);grid();drawMesh();
  const list=visible(),n=Math.min(Number(limit.value),list.length),chosen=byRoute.get(selected);
  const batch=Array.from({length:n},(_,i)=>list[Math.floor((i+.5)*list.length/n)]);
  if(chosen&&n&&!batch.some(r=>r.id===chosen.id))batch[n-1]=chosen;
  visibleIds=batch.map(r=>r.id);
  for(const r of batch)if(r.id!==selected)line(r.points,activeMode.color||'#2b9ac9',1.25,.48);
  if(chosen){line(chosen.points,'#defbff',3,1);for(const p of [chosen.points[0],chosen.points.at(-1)]){if(p){line([[p[0],0,p[2]],p],'#b3f2ed',1,.45);dot(p,'#f1ffff',4)}}}
  for(const p of data.ports){if(p.site)dot(p.site,'#45d4c7',2.7);if(p.attach){const attach=activeMode.id.startsWith('fixed')?[p.attach[0],Number(activeMode.id.split('-')[1]),p.attach[2]]:p.attach;dot(attach,'#efaa55',2)}}
  const fp=byPort.get(portFilter.value);if(fp){const point=fp.site||fp.attach;if(point){dot(point,'#ffffff',5);const [x,y]=project(point);ctx.fillStyle='#eaf3ff';ctx.font='12px system-ui';ctx.fillText(fp.name||fp.id,x+9,y-8)}}
  document.getElementById('hud').textContent=visibleIds.length+' / '+list.length+' 経路を表示'+(chosen?'（選択経路を含む）':'')+' · '+data.ports.length+' ポート候補 · メッシュ '+(meshLayer.value==='off'?'非表示':meshLayer.value+' m');
  frameCount++;lastDrawMs=performance.now()-started;
  window.__kuroArtifactReady={ports:data.ports.length,routes:data.routes.length,meshLayers:Object.keys(data.mesh),modes:modes.map(m=>m.id)};
}
function requestDraw(){if(!pendingFrame)pendingFrame=requestAnimationFrame(()=>{pendingFrame=0;draw()})}
function resize(){const rect=cvs.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);width=rect.width;height=rect.height;cvs.width=Math.round(width*dpr);cvs.height=Math.round(height*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);requestDraw()}
portFilter.addEventListener('change',()=>{routeOptions();requestDraw()});routeSearch.addEventListener('input',()=>{routeOptions();requestDraw()});routeSelect.addEventListener('change',()=>{selected=routeSelect.value;updateDetail();requestDraw()});meshLayer.addEventListener('change',requestDraw);limit.addEventListener('input',()=>{document.getElementById('limit-label').textContent=limit.value;requestDraw()});document.getElementById('reset').addEventListener('click',()=>{yaw=-.62;pitch=.72;zoom=1;requestDraw()});
cvs.addEventListener('pointerdown',e=>{drag=[e.clientX,e.clientY,yaw,pitch];cvs.setPointerCapture(e.pointerId);cvs.classList.add('dragging')});cvs.addEventListener('pointermove',e=>{if(!drag)return;yaw=drag[2]+(e.clientX-drag[0])*.005;pitch=Math.max(.2,Math.min(1.45,drag[3]+(e.clientY-drag[1])*.005));requestDraw()});cvs.addEventListener('pointerup',()=>{drag=null;cvs.classList.remove('dragging')});cvs.addEventListener('pointercancel',()=>{drag=null;cvs.classList.remove('dragging')});cvs.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(.3,Math.min(12,zoom*Math.exp(-e.deltaY*.001)));requestDraw()},{passive:false});
modeSelect.addEventListener('change',()=>{activeMode=modes.find(m=>m.id===modeSelect.value);activeRoutes=activeMode.id==='primary'?data.routes:activeMode.routes;selected='';indexRoutes();modeStatus();routeOptions();requestDraw()});
window.__kuroArtifactDebug={snapshot:()=>({mode:activeMode.id,frameCount,lastDrawMs,pending:Boolean(pendingFrame),visibleIds:[...visibleIds],matchedCount:filteredRoutes.length,selected,optionCount:routeSelect.options.length})};
new ResizeObserver(resize).observe(cvs);document.getElementById('limit-label').textContent=limit.value;routeOptions();resize();
})().catch(error=>{document.getElementById('hud').textContent='読み込み失敗: '+error.message;console.error(error)});
</script></body></html>`;
const output = option('--output', path.join(dataDir, 'kuro-claude-artifact.html'));
const bytes = Buffer.byteLength(html, 'utf8');
if (bytes > 20_000_000) throw new Error(`Artifact exceeds 20 MB: ${bytes} bytes`);
fs.writeFileSync(output, html, 'utf8');
console.log(JSON.stringify({ output, ports: ports.length, routes: routes.length, modes: modes.map(m => ({ id:m.id, successes:m.successes })), bytes }));
