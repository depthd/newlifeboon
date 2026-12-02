// Node 24. Example: node tools/niva-lane-change.mjs --root . --out build/niva-lane-change/current
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const options = parseArgs({ options: { root: {type:'string'}, out: {type:'string'} } }).values;
const root = resolve(options.root ?? fileURLToPath(new URL('../', import.meta.url)));
const output = resolve(options.out ?? 'build/niva-lane-change');
mkdirSync(output, {recursive:true});
const load = file => import(pathToFileURL(join(root, 'src/car', file)));
const { createCar, step, точкаКузова, PHYSICS_STEP: dt } = await load('car.ts');
const { NIVA: p, доНоса } = await load('passport.ts');
const G = 9.80665, deg = 180/Math.PI, coneR = .12, coneH = .5;
const nose = доНоса(p), tail = nose - p.length;
const flat = {height:0, nx:0, ny:1, nz:0, material:'asphalt'};
const ground = () => flat;
const neutral = {steer:0, throttle:0, brake:0, handbrake:false, assist:false, autoReverse:false, lowRange:false, diffLock:false};
const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
const w1 = 1.1*p.width+.25, w3 = p.width+1, w5 = Math.max(3,1.3*p.width+.25);
const inner = w1/2, middle = inner+1+w3/2, end = inner-w5/2;
const segments = [
  {id:1, start:0, end:12, lo:-inner, hi:inner},
  {id:2, start:12, end:25.5, lo:-inner, hi:middle+w3/2},
  {id:3, start:25.5, end:36.5, lo:middle-w3/2, hi:middle+w3/2},
  {id:4, start:36.5, end:49, lo:inner-w5, hi:middle+w3/2},
  {id:5, start:49, end:61, lo:inner-w5, hi:inner},
];
const cones = [];
for (const s of segments.filter(s=>s.id%2===1)) {
  for (let i=0;i<5;i++) for (const [side, z] of [['low',s.lo-coneR],['high',s.hi+coneR]]) {
    cones.push({id:`${s.id}-${i+1}-${side}`, x:s.start+(s.end-s.start)*i/4, z});
  }
}

// Horizontal projection of the bounding box below cone height: roll, pitch, and both overhangs matter.
const lower = (p.clearance ?? .18) - p.cgHeight, upper = p.height-p.cgHeight;
const corners = [];
for (const x of [tail,nose]) for (const y of [lower,upper]) for (const z of [-p.width/2,p.width/2]) corners.push([x,y,z]);
const edges = [];
for(let i=0;i<8;i++) for(const bit of [1,2,4]) if(i<(i^bit)) edges.push([i,i^bit]);
const cross = (a,b,c) => (b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
function hull(points) {
  points.sort((a,b)=>a.x-b.x || a.z-b.z);
  function half(list) {
    const out=[];
    for (const v of list) {
      while(out.length>=2 && cross(out.at(-2),out.at(-1),v)<=0) out.pop();
      out.push(v);
    }
    out.pop(); return out;
  }
  return [...half(points), ...half([...points].reverse())];
}
function footprint(c, side) {
  const box = corners.map(local=>точкаКузова(c,...local));
  const points=box.filter(v=>v.y>=0&&v.y<=coneH);
  for(const [i,j] of edges) for(const height of [0,coneH]) {
    const a=box[i], b=box[j];
    if ((a.y-height)*(b.y-height)>=0) continue;
    const f=(height-a.y)/(b.y-a.y);
    points.push({x:a.x+f*(b.x-a.x), z:a.z+f*(b.z-a.z)});
  }
  return { low: hull(points.map(q=>({x:q.x,z:side*q.z}))),
    minX:Math.min(...box.map(v=>v.x)), maxX:Math.max(...box.map(v=>v.x)) };
}
function slab(poly, x, keepRight) {
  const clipped = [];
  for(let i=0;i<poly.length;i++) {
    const a=poly[i], b=poly[(i+1)%poly.length];
    const inside=keepRight ? a.x>=x : a.x<=x, nextInside=keepRight ? b.x>=x : b.x<=x;
    if(inside) clipped.push(a);
    if(inside!==nextInside) clipped.push({x,z:a.z+(b.z-a.z)*(x-a.x)/(b.x-a.x)});
  }
  return clipped;
}
function coneClearance(poly, c) {
  let squared=Infinity, inside=true;
  for(let i=0;i<poly.length;i++) {
    const a=poly[i], b=poly[(i+1)%poly.length];
    if(cross(a,b,c)<0) inside=false;
    const dx=b.x-a.x, dz=b.z-a.z, n=dx*dx+dz*dz;
    const t=n?clamp(((c.x-a.x)*dx+(c.z-a.z)*dz)/n,0,1):0;
    squared=Math.min(squared,(c.x-a.x-t*dx)**2+(c.z-a.z-t*dz)**2);
  }
  return (inside?0:Math.sqrt(squared))-coneR;
}
function margins(poly) {
  const minX=Math.min(...poly.map(q=>q.x)), maxX=Math.max(...poly.map(q=>q.x));
  let boundary=Infinity, section=null, cone=Infinity, nearestCone=null;
  for(const s of segments) {
    if(s.start>maxX || s.end<minX) continue;
    const part=slab(slab(poly,s.start,true),s.end,false);
    for(const q of part) {
      const clearance=Math.min(q.z-s.lo,s.hi-q.z);
      if(clearance<boundary){ boundary=clearance; section=s.id; }
    }
  }
  for(const c of cones) {
    if(c.x < minX - 2 || c.x > maxX + 2) continue;
    const d=coneClearance(poly,c);
    if(d<cone){cone=d;nearestCone=c.id;}
  }
  return {boundary,section,cone,nearestCone};
}
function rolling(kmh) {
  const c=createCar(p,-nose,0,0);
  for(let i=0;i<2/dt;i++) step(c,p,p.шина,ground,neutral,dt);
  c.vx=kmh/3.6;
  for(const w of c.wheels) w.spin=c.vx/w.radius;
  const rpm = gear=>c.wheels[0].spin*p.finalDrive*(p.transferCase?.high ?? 1)*p.gears[gear]*60/(2*Math.PI);
  while(c.gear<p.gears.length-1 && rpm(c.gear)>p.переключение.вверх*.8) c.gear++;
  c.rpm=Math.max(p.idleRpm,rpm(c.gear));
  return c;
}
function blend(x,start,finish) {
  const u=clamp((x-start)/(finish-start),0,1);
  return u*u*u*(10+u*(-15+6*u));
}
function demand(c,side,control) {
  if(control==='straight') return 0;
  const speed=Math.hypot(c.vx,c.vz), ahead=clamp(2.2+.22*speed,3.8,7.0);
  const x=c.x+ahead;
  const far=middle+(control==='clip'?.82:0);
  const wanted=side*(far*blend(x,segments[0].end,26)+(end-far)*blend(x,35,50));
  const dz=wanted-c.z;
  const lateral=-Math.sin(c.yaw)*ahead+Math.cos(c.yaw)*dz;
  return clamp(Math.atan2(2*p.wheelbase*lateral,ahead*ahead+dz*dz)/p.steerLock,-1,1);
}
const columns=['run','t_s','x_m','z_m','kmh','yaw_deg','roll_deg','lateral_g','roll_rate_deg_s','steer_requested','road_wheel_deg','throttle','brake','load_FL_N','load_FR_N','load_RL_N','load_RR_N','side_load_transfer','corridor_margin_m','cone_margin_m','section','nearest_cone'];
const trace=[columns.join(',')];
const finite = x => Number.isFinite(x)?x:null;
function test(kmh,side,control='driver') {
  const id=`${control}-${side===1?'right':'left'}-${kmh}`;
  const c=rolling(kmh); let previous=footprint(c,side);
  const r={id,side:side===1?'right':'left',control,requestedKmh:kmh,entryKmh:3.6*Math.hypot(c.vx,c.vz),segmentEntryKmh:{},
    completed:false,firstBoundary:null,firstCone:null,minCorridorM:Infinity,minConeM:Infinity,peakRollDeg:0,peakLateralG:0,
    minWheelN:Infinity,maxAbsSideLoadTransfer:0,minLoadedWheels:4,wheelLiftTimeS:0, maxRollRateDegS:0};
  let elapsed=0, peakRollAtStart=c.roll;
  for(let i=0;i<Math.round(15/dt);i++) {
    const u={...neutral,steer:demand(c,side,control),throttle:previous.maxX<2?.12:0};
    const vx=c.vx, vz=c.vz, roll=c.roll;
    step(c,p,p.шина,ground,u,dt); elapsed=(i+1)*dt;
    const f=footprint(c,side);
    if(!f.low.length){r.bodyAboveConeHeight=true; break;}
    const m=margins(hull([...previous.low,...f.low]));
    const speed=3.6*Math.hypot(c.vx,c.vz);
    for(const s of segments) if(f.maxX>=s.start && !(s.id in r.segmentEntryKmh)) r.segmentEntryKmh[s.id]=speed;
    const ay=(-(c.vx-vx)*Math.sin(c.yaw)+(c.vz-vz)*Math.cos(c.yaw))/dt/G;
    const rollRate=deg*(c.roll-roll)/dt;
    const loads=c.wheels.map(w=>w.load), loaded=loads.filter(n=>n>1).length;
    const sum=loads.reduce((a,b)=>a+b,0), transfer=sum?(loads[0]+loads[2]-loads[1]-loads[3])/sum:0;
    const event=()=>({t_s:elapsed, x_m:c.x, z_m:c.z, section:m.section, kmh:speed});
    if(!r.firstBoundary && m.boundary < -1e-7) r.firstBoundary=event();
    if(!r.firstCone && m.cone < -1e-7) r.firstCone={...event(), cone:m.nearestCone};
    r.minCorridorM=Math.min(r.minCorridorM,m.boundary); r.minConeM=Math.min(r.minConeM,m.cone);
    r.peakRollDeg=Math.max(r.peakRollDeg,Math.abs((c.roll-peakRollAtStart)*deg));
    r.peakLateralG=Math.max(r.peakLateralG,Math.abs(ay)); r.maxRollRateDegS=Math.max(r.maxRollRateDegS,Math.abs(rollRate));
    r.minWheelN=Math.min(r.minWheelN,...loads); r.maxAbsSideLoadTransfer=Math.max(r.maxAbsSideLoadTransfer,Math.abs(transfer));
    r.minLoadedWheels=Math.min(r.minLoadedWheels,loaded); if(loaded<4) r.wheelLiftTimeS+=dt;
    r.completed=f.minX>61;
    if(i===0 || (i+1)%Math.round(.05/dt)===0 || r.completed) {
      const row=[id,elapsed,c.x,c.z,speed,deg*c.yaw,deg*c.roll,ay,rollRate,u.steer,deg*c.steer,u.throttle,u.brake,...loads,transfer,finite(m.boundary),finite(m.cone),m.section,m.nearestCone];
      trace.push(row.map(v=>typeof v==='number'?v.toFixed(5):v??'').join(','));
    }
    previous=f;
    if(r.completed || speed<1 || Math.abs(c.roll)>1.3) break;
  }
  r.elapsedS=elapsed; r.endKmh=3.6*Math.hypot(c.vx,c.vz);
  r.passed=r.completed && !r.firstBoundary && !r.firstCone && !r.bodyAboveConeHeight;
  return r;
}

const runs = [];
for (const kmh of [30, 40, 50, 60]) {
  const pair = [-1, 1].map(side => test(kmh, side));
  assert.equal(pair[0].passed, pair[1].passed, 'mirror corridor result');
  for (const key of ['peakRollDeg', 'peakLateralG', 'minCorridorM'])
    assert.ok(Math.abs(pair[0][key] - pair[1][key]) < 0.02, 'mirror ' + key);
  runs.push(...pair);
}
assert.ok(runs.some(r => r.passed), 'at least one offset traversal must clear the gates');
const straight = test(40, 1, 'straight');
assert.ok(straight.firstBoundary && !straight.passed, 'straight trajectory must leave offset lane');
runs.push(straight);
writeFileSync(join(output,'traces.csv'), trace.join('\n')+'\n');
writeFileSync(join(output,'summary.json'), JSON.stringify({
  head: execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
  dt, segments, runs,
},null,2)+'\n');
console.table(runs.map(r => ({run:r.id,passed:r.passed,marginM:r.minCorridorM,rollDeg:r.peakRollDeg,peakG:r.peakLateralG})));
