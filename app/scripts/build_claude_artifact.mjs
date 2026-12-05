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
const connectorsFile = path.join(dataDir, 'road-site-connectors.json');
const connectorSource = fs.existsSync(connectorsFile) ? JSON.parse(fs.readFileSync(connectorsFile, 'utf8')) : { connectors: [] };
if (!Array.isArray(connectorSource.connectors)) throw new Error('Invalid site connector data');
const connectors = connectorSource.connectors.filter(connector => connector.status === 'model_clear_candidate').map(connector => {
  if (typeof connector.port_id !== 'string' || !Array.isArray(connector.points) || connector.points.length < 2
    || connector.points.some(point => !Array.isArray(point) || point.length !== 3 || point.some(value => !Number.isFinite(value)))) {
    throw new Error(`Invalid model-clear site connector for ${connector.port_id || 'unknown port'}`);
  }
  return { port: connector.port_id, points: connector.points };
});
const stationNames = {
  渋谷: 'Shibuya', 表参道: 'Omotesando', 恵比寿: 'Ebisu', 代官山: 'Daikanyama',
  中目黒: 'Nakameguro', 新宿三丁目: 'Shinjuku-sanchome',
};
const usageNames = {
  作業所併用住宅: 'residence with workshop', 共同住宅: 'apartment building',
  商業施設: 'commercial facility', 宿泊施設: 'lodging facility',
  店舗等併用住宅: 'residence with shop', 業務施設: 'office facility',
  運輸倉庫施設: 'transport and warehouse facility',
};
function englishUsage(label) { return usageNames[label] || (/[^\x00-\x7f]/.test(label || '') ? 'source-classified building' : label || ''); }
function englishPortName(port) {
  const raw = port.name || '';
  const oldFormat = raw.match(/^(.+?)周辺・(.+?)候補(\d+)$/);
  const newFormat = raw.match(/^Near (.+?) - (.+?) candidate (\d+)$/);
  const parts = oldFormat || newFormat;
  if (!parts) return /[^\x00-\x7f]/.test(raw) ? `Port ${port.id}` : raw || `Port ${port.id}`;
  const station = stationNames[parts[1]] || (/^[\x00-\x7f]+$/.test(parts[1]) ? parts[1] : `station ${port.id}`);
  return `Near ${station} - ${englishUsage(parts[2])} candidate ${parts[3]}`;
}
const ports = (portsData.ports || []).map(p => ({
  id: p.id,
  name: englishPortName(p),
  site: p.site_position || p.position || null,
  attach: p.route_attach_position || null,
  score: p.demand_score ?? p.demand_proxy_score ?? p.score ?? null,
  usage: englishUsage(p.site_building?.usage_label),
  nearbyBuildings: p.demand_proxies?.building_count ?? null,
  connectorVerified: Boolean(p.connector_verified),
  reason: p.demand_proxy || p.reason || p.selection_reason || '',
}));
const portNames = new Map(ports.map(p => [p.id, p.name]));
const successful = (routesData.routes || []).filter(r => r.kind === 'demand_port_pair' && r.status === 'success' && r.points?.length > 1);
const routes = successful.map(r => ({
  id: r.id,
  from: r.from_port,
  to: r.to_port,
  fromName: portNames.get(r.from_port) || r.from_port,
  toName: portNames.get(r.to_port) || r.to_port,
  length: r.length_m ?? r.distance_m ?? null,
  points: r.points.map(p => p.map(Number)),
}));
const sourceRoutes = new Map((routesData.routes || []).map(r => [r.id, r]));
const modes = [{ id: 'primary', label: 'Primary routes', color: '#2b9ac9', requests: routesData.summary.port_pair_requests ?? routes.length, successes: routes.length }];
for (const [file, prefix, title, key, altitudes] of [
  ['road-route-altitudes.json', 'fixed', 'Fixed altitude', 'altitude_m', [60, 100, 140]],
  ['road-route-ramps.json', 'ramp', 'Sloped climb and descent', 'cruise_altitude_m', [60, 140]],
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
        points: geometry.map(p => p.map(Number)),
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
  connectors,
  connectorCount: connectorSource.connectors.length,
  modes,
  mesh,
  summary: routesData.summary || {},
  generatedAt: new Date().toISOString(),
  note: 'Candidate routes and model-clear site connections only. Rooftop takeoff, landing, flight approvals, terrain, third parties, and power lines are unverified. Altitudes are assumptions without terrain correction.',
};
const safeJson = JSON.stringify({ encoding: 'gzip-base64', payload: gzipSync(JSON.stringify(data), { level: 9 }).toString('base64') });
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>KŪRO Shibuya / 3D carriageway route candidates</title>
<style>
:root{font-family:Inter,"Noto Sans JP",system-ui,sans-serif;color:#eaf3ff;background:#07101d}*{box-sizing:border-box}body{margin:0}button,input,select{font:inherit}#app{height:100vh;min-height:600px;display:grid;grid-template-columns:300px minmax(0,1fr)}aside{padding:20px;border-right:1px solid #233950;background:#0c1928;overflow:auto}h1{font-size:21px;margin:0 0 4px;letter-spacing:.04em}h2{font-size:13px;color:#8fb0cf;text-transform:uppercase;letter-spacing:.1em;margin:26px 0 9px}.sub{font-size:12px;color:#8aa6be;line-height:1.6}.stat{display:flex;gap:12px;margin-top:20px}.stat div{flex:1;padding:12px;background:#13273b;border:1px solid #23415a;border-radius:9px}.stat strong{display:block;font-size:22px;color:#5be0c8}.stat span{font-size:11px;color:#99b4cb}.control{display:block;margin:13px 0;color:#a5bed2;font-size:12px}.control select,.control input{width:100%;margin-top:6px;background:#071422;color:#eaf3ff;border:1px solid #31516b;padding:9px;border-radius:7px}.control input[type=range]{padding:0}.btn{width:100%;border:1px solid #31516b;background:#16314a;color:#dff3ff;border-radius:7px;padding:9px;cursor:pointer}.btn:hover{background:#224764}.detail{padding:13px;background:#10283b;border:1px solid #2e526c;border-radius:8px;font-size:13px;line-height:1.65}.detail b{color:#65e0cb}.warning{font-size:11px;line-height:1.6;color:#b5c7d9;margin-top:20px;padding:12px;border-left:3px solid #e3ad56;background:#192739}.legend{font-size:11px;color:#a5bed2;line-height:1.8}.swatch{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px}.stage{position:relative;min-width:0;overflow:hidden;background:radial-gradient(circle at 50% 25%,#183952 0,#091723 65%,#06101b 100%)}canvas{display:block;width:100%;height:100%;cursor:grab;touch-action:none}canvas.dragging{cursor:grabbing}.hud{position:absolute;top:16px;left:18px;font-size:12px;color:#a6c0d5;background:#071522c9;padding:9px 11px;border:1px solid #274159;border-radius:7px;pointer-events:none}.corner{position:absolute;right:15px;bottom:14px;color:#8ca9be;font-size:11px;pointer-events:none}@media(max-width:700px){#app{grid-template-columns:1fr;grid-template-rows:auto minmax(420px,1fr);height:auto;min-height:100vh}aside{border-right:0;border-bottom:1px solid #233950;padding:15px}.stage{height:65vh;min-height:420px}h2{margin-top:16px}}
</style></head><body><div id="app"><aside><h1>KŪRO / Shibuya</h1><div class="sub">3D carriageway route candidates · offline viewer</div><div class="stat"><div><strong id="port-count">0</strong><span>Candidate ports</span></div><div><strong id="route-count">0</strong><span>Generated routes</span></div></div><h2>Display</h2><label class="control">Airspace mesh<select id="mesh-layer"><option value="100">100 m</option><option value="60">60 m</option><option value="140">140 m</option><option value="off">Off</option></select></label><label class="control">Filter by port<select id="port-filter"><option value="">All ports</option></select></label><label class="control">Select a route<select id="route-select"><option value="">None selected</option></select></label><label class="control">Routes shown <span id="limit-label"></span><input type="range" id="limit" min="10" max="250" value="100" step="10"></label><button id="reset" class="btn">Reset view</button><h2>Selected route</h2><div id="detail" class="detail">Select a route to see details.</div><h2>Legend and controls</h2><div class="legend"><span class="swatch" style="background:#45d4c7"></span>Candidate port site　<span class="swatch" style="background:#efaa55"></span>Carriageway attachment point<br><span class="swatch" style="background:#d25f69"></span>Official reference zone　<span class="swatch" style="background:#4bbe98"></span>Conditional candidate　<span class="swatch" style="background:#e5b566"></span>Further review<br>Blue line = carriageway route　White line = selected route<br>Drag: rotate / wheel: zoom</div><div class="warning">The airspace mesh does not represent approved airspace. Candidate site connections to carriageways are unverified. Do not use for actual flight before checking takeoff and landing, individual approvals, terrain, overhead wires, traffic, and third-party risks. Vertical scale is exaggerated 4x for visibility.</div></aside><div class="stage"><canvas id="scene"></canvas><div class="hud" id="hud">Loading routes…</div><div class="corner">X east-west / Z north-south / Y assumed altitude</div></div></div><script type="application/json" id="kuro-data">${safeJson}</script><script>
(async()=>{'use strict';
const dataElement=document.getElementById('kuro-data');
let data=JSON.parse(dataElement.textContent);
if(data.encoding==='gzip-base64'){
  const bytes=Uint8Array.from(atob(data.payload),c=>c.charCodeAt(0));
  data=JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
  dataElement.textContent=JSON.stringify(data);
}
const modes=data.modes||[{id:'primary',label:'Primary routes',color:'#2b9ac9',successes:data.routes.length,requests:data.routes.length}];
let activeMode=modes[0],activeRoutes=data.routes;
const cvs=document.getElementById('scene'),ctx=cvs.getContext('2d');
const portFilter=document.getElementById('port-filter'),routeSelect=document.getElementById('route-select'),meshLayer=document.getElementById('mesh-layer'),limit=document.getElementById('limit'),detail=document.getElementById('detail');
const byPort=new Map(data.ports.map(p=>[p.id,p]));
const byConnector=new Map((data.connectors||[]).map(c=>[c.port,c]));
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
const modeLabel=document.createElement('label');modeLabel.className='control';modeLabel.textContent='Route mode';
const modeSelect=document.createElement('select');modeSelect.id='route-mode';for(const mode of modes)modeSelect.add(new Option(mode.label,mode.id));modeLabel.append(modeSelect);meshLayer.parentElement.before(modeLabel);
const modeHint=document.createElement('div');modeHint.id='mode-status';modeHint.className='sub';modeLabel.after(modeHint);
const connectorLabel=document.createElement('label');connectorLabel.className='control';connectorLabel.style.display='flex';connectorLabel.style.alignItems='center';connectorLabel.style.gap='8px';
const connectorToggle=document.createElement('input');connectorToggle.id='site-connectors';connectorToggle.type='checkbox';connectorToggle.checked=true;connectorToggle.style.width='auto';connectorToggle.style.margin='0';
connectorLabel.append(connectorToggle,document.createTextNode('Proposed site connections (model-clear only)'));modeHint.after(connectorLabel);
document.querySelector('.legend').insertAdjacentHTML('beforeend','<br><span style="color:#ffbd78">┄┄</span> Pink dashes = unverified rooftop departure stem. Amber dashes = proposed site-to-road connection ('+(data.connectors||[]).length+' / '+(data.connectorCount||0)+' model-clear). The short transfer may cross land outside the carriageway. Rooftop departure, landing, property access, and third-party exposure are unverified.');
function modeStatus(){modeHint.textContent=activeMode.label+': '+activeMode.successes+' successful / '+activeMode.requests+' requested (all successful routes included). '+(activeMode.id.startsWith('ramp')?'Orange lines: sloped climbs and descents that preserve attachment altitudes.':activeMode.id.startsWith('fixed')?'Purple lines: fixed-altitude candidates. Orange attachment points are displayed at that altitude; connections are unverified.':'Blue lines: primary routes.')+' Flight approvals and simultaneous operating capacity are unverified.';document.getElementById('route-count').textContent=activeRoutes.length.toLocaleString('en-US')}
modeStatus();
const searchLabel=document.createElement('label');searchLabel.className='control';searchLabel.textContent='Search route ID or port name';
const routeSearch=document.createElement('input');routeSearch.id='route-search';routeSearch.type='search';routeSearch.placeholder='e.g. P01 or Shibuya';routeSearch.setAttribute('aria-label','Search route ID or port name');searchLabel.append(routeSearch);
const resultHint=document.createElement('div');resultHint.id='route-search-status';resultHint.className='sub';resultHint.setAttribute('role','status');
routeSelect.parentElement.before(searchLabel,resultHint);
document.getElementById('port-count').textContent=data.ports.length;
document.getElementById('route-count').textContent=data.routes.length.toLocaleString('en-US');
for(const p of data.ports){const o=document.createElement('option');o.value=p.id;o.textContent=p.name||p.id;portFilter.append(o)}
const box={minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity};
function include(p){if(!p)return;box.minX=Math.min(box.minX,p[0]);box.maxX=Math.max(box.maxX,p[0]);box.minZ=Math.min(box.minZ,p[2]);box.maxZ=Math.max(box.maxZ,p[2])}
for(const p of data.ports){include(p.site);include(p.attach)}for(const r of data.routes)for(const p of r.points)include(p);
if(!Number.isFinite(box.minX)){box.minX=-500;box.maxX=500;box.minZ=-500;box.maxZ=500}
const center={x:(box.minX+box.maxX)/2,z:(box.minZ+box.maxZ)/2};
let yaw=-0.62,pitch=.72,zoom=1,selected='',width=1,height=1,drag=null;
let filteredRoutes=[],projection=null,pendingFrame=0,frameCount=0,lastDrawMs=0,visibleIds=[],visibleConnectorIds=[];
function visible(){return filteredRoutes}
function routeOptions(){
  const tokens=normalized(routeSearch.value).trim().split(/\\s+/).filter(Boolean);
  const source=portFilter.value?(routesByPort.get(portFilter.value)||[]):activeRoutes;
  filteredRoutes=tokens.length?source.filter(r=>tokens.every(token=>searchText.get(r.id).includes(token))):source;
  if(!filteredRoutes.some(r=>r.id===selected))selected='';
  const options=filteredRoutes.slice(0,200);
  if(selected&&!options.some(r=>r.id===selected)){if(options.length===200)options.pop();options.push(byRoute.get(selected))}
  const elements=[new Option('None selected',''),...options.map(r=>new Option(r.id+' · '+routeName(r),r.id))];
  routeSelect.replaceChildren(...elements);routeSelect.value=selected;
  resultHint.textContent='Matches: '+filteredRoutes.length+' / listed: '+options.length+(filteredRoutes.length>options.length?'. Enter an ID or name to narrow results.':'');
  updateDetail();
}
function updateDetail(){const r=byRoute.get(selected),p=byPort.get(portFilter.value);if(!r&&!p){detail.textContent='Select a route or port to see details.';return}let lines;if(r){const a=byPort.get(r.from),b=byPort.get(r.to);const len=r.length==null?'Not recorded':(r.length/1000).toFixed(2)+' km';lines=[r.id+' · '+(a?.name||r.from)+' → '+(b?.name||r.to),'Route length: '+len,'Waypoints: '+r.points.length,'Amber dashed site connections, if shown: model-clear proposals only; rooftop departure and landing are unverified']}else{lines=[p.name||p.id,'Demand proxy score: '+(p.score??'Not recorded')+' / 100','Building use: '+(p.usage||'Not recorded'),'Nearby buildings: '+(p.nearbyBuildings??'Not recorded')+' buildings',byConnector.has(p.id)?'Site connection: model-clear candidate; rooftop departure and landing are unverified':'No model-clear site connection for this port']}detail.replaceChildren();for(const [i,s] of lines.entries()){const e=document.createElement(i===0?'b':'div');e.textContent=s;detail.append(e)}}
function scale(){return Math.min(width,height)*.72/Math.max(box.maxX-box.minX,box.maxZ-box.minZ,500)*zoom}
function updateProjection(){const k=scale(),cy=Math.cos(yaw),sy=Math.sin(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch);projection={a:cy*k,b:sy*sp*k,c:-sy*k,d:cy*sp*k,e:width/2-center.x*cy*k+center.z*sy*k,f:height*.56-center.x*sy*sp*k-center.z*cy*sp*k,h:4*cp*k}}
function project(p){const m=projection;return [m.a*p[0]+m.c*p[2]+m.e,m.b*p[0]+m.d*p[2]+m.f-m.h*p[1]]}
function line(points,color,stroke=1,alpha=1){if(points.length<2)return;ctx.beginPath();points.forEach((p,i)=>{const [x,y]=project(p);if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)});ctx.strokeStyle=color;ctx.lineWidth=stroke;ctx.globalAlpha=alpha;ctx.stroke();ctx.globalAlpha=1}
function dashedLine(points,color,stroke=1,alpha=1){ctx.save();ctx.setLineDash([7,5]);line(points,color,stroke,alpha);ctx.restore()}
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
  const attachedPorts=new Set();
  for(const r of batch)for(const [portId,point] of [[r.from,r.points[0]],[r.to,r.points.at(-1)]]){
    const connector=byConnector.get(portId),end=connector?.points.at(-1);
    if(end&&point&&Math.hypot(end[0]-point[0],end[1]-point[1],end[2]-point[2])<1)attachedPorts.add(portId);
  }
  const visibleConnectors=connectorToggle.checked?(data.connectors||[]).filter(c=>attachedPorts.has(c.port)):[];
  visibleConnectorIds=visibleConnectors.map(c=>c.port);
  for(const c of visibleConnectors){const site=byPort.get(c.port)?.site;if(site)dashedLine([site,c.points[0]],'#ff6aa7',1.7,.95);dashedLine(c.points,c.port===portFilter.value||chosen&&[chosen.from,chosen.to].includes(c.port)?'#ffe2ac':'#ffbd78',c.port===portFilter.value?2.5:1.7,.88)}
  for(const r of batch)if(r.id!==selected)line(r.points,activeMode.color||'#2b9ac9',1.25,.48);
  if(chosen){line(chosen.points,'#defbff',3,1);for(const p of [chosen.points[0],chosen.points.at(-1)]){if(p){line([[p[0],0,p[2]],p],'#b3f2ed',1,.45);dot(p,'#f1ffff',4)}}}
  for(const p of data.ports){if(p.site)dot(p.site,'#45d4c7',2.7);if(p.attach){const attach=activeMode.id.startsWith('fixed')?[p.attach[0],Number(activeMode.id.split('-')[1]),p.attach[2]]:p.attach;dot(attach,'#efaa55',2)}}
  const fp=byPort.get(portFilter.value);if(fp){const point=fp.site||fp.attach;if(point){dot(point,'#ffffff',5);const [x,y]=project(point);ctx.fillStyle='#eaf3ff';ctx.font='12px system-ui';ctx.fillText(fp.name||fp.id,x+9,y-8)}}
  document.getElementById('hud').textContent=visibleIds.length+' / '+list.length+' routes shown'+(chosen?' (including selected route)':'')+' · '+data.ports.length+' candidate ports · mesh '+(meshLayer.value==='off'?'Off':meshLayer.value+' m');
  frameCount++;lastDrawMs=performance.now()-started;
  window.__kuroArtifactReady={ports:data.ports.length,routes:data.routes.length,connectors:(data.connectors||[]).length,meshLayers:Object.keys(data.mesh),modes:modes.map(m=>m.id)};
}
function requestDraw(){if(!pendingFrame)pendingFrame=requestAnimationFrame(()=>{pendingFrame=0;draw()})}
function resize(){const rect=cvs.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);width=rect.width;height=rect.height;cvs.width=Math.round(width*dpr);cvs.height=Math.round(height*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);requestDraw()}
portFilter.addEventListener('change',()=>{routeOptions();requestDraw()});routeSearch.addEventListener('input',()=>{routeOptions();requestDraw()});routeSelect.addEventListener('change',()=>{selected=routeSelect.value;updateDetail();requestDraw()});meshLayer.addEventListener('change',requestDraw);connectorToggle.addEventListener('change',requestDraw);limit.addEventListener('input',()=>{document.getElementById('limit-label').textContent=limit.value;requestDraw()});document.getElementById('reset').addEventListener('click',()=>{yaw=-.62;pitch=.72;zoom=1;requestDraw()});
cvs.addEventListener('pointerdown',e=>{drag=[e.clientX,e.clientY,yaw,pitch];cvs.setPointerCapture(e.pointerId);cvs.classList.add('dragging')});cvs.addEventListener('pointermove',e=>{if(!drag)return;yaw=drag[2]+(e.clientX-drag[0])*.005;pitch=Math.max(.2,Math.min(1.45,drag[3]+(e.clientY-drag[1])*.005));requestDraw()});cvs.addEventListener('pointerup',()=>{drag=null;cvs.classList.remove('dragging')});cvs.addEventListener('pointercancel',()=>{drag=null;cvs.classList.remove('dragging')});cvs.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(.3,Math.min(12,zoom*Math.exp(-e.deltaY*.001)));requestDraw()},{passive:false});
modeSelect.addEventListener('change',()=>{activeMode=modes.find(m=>m.id===modeSelect.value);activeRoutes=activeMode.id==='primary'?data.routes:activeMode.routes;selected='';indexRoutes();modeStatus();routeOptions();requestDraw()});
window.__kuroArtifactDebug={snapshot:()=>({mode:activeMode.id,frameCount,lastDrawMs,pending:Boolean(pendingFrame),visibleIds:[...visibleIds],visibleConnectorIds:[...visibleConnectorIds],matchedCount:filteredRoutes.length,selected,optionCount:routeSelect.options.length,connectorsVisible:connectorToggle.checked})};
new ResizeObserver(resize).observe(cvs);document.getElementById('limit-label').textContent=limit.value;routeOptions();resize();
})().catch(error=>{document.getElementById('hud').textContent='Load failed: '+error.message;console.error(error)});
</script></body></html>`;
const output = option('--output', path.join(dataDir, 'kuro-claude-artifact.html'));
const bytes = Buffer.byteLength(html, 'utf8');
if (bytes > 20_000_000) throw new Error(`Artifact exceeds 20 MB: ${bytes} bytes`);
fs.writeFileSync(output, html, 'utf8');
console.log(JSON.stringify({ output, ports: ports.length, routes: routes.length, modes: modes.map(m => ({ id:m.id, successes:m.successes })), bytes }));
