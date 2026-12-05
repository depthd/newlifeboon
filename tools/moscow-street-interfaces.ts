import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateDistrict } from '../src/city/moscow/district.ts';
import { urbanGround } from '../src/city/moscow/urban-scene.ts';
import { Surfaces } from '../src/city/moscow/scene-geometry.ts';
import { obstacles } from '../src/city/moscow/drive-space.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';
import { center, dist, mix, project, type P } from '../src/city/moscow/geometry.ts';
import { driveCorners } from '../src/city/moscow/street-surface.ts';
import { humpPoint, humpFaces } from '../src/city/moscow/traffic-calming.ts';
import { createCar, PHYSICS_STEP, settleOnGround, step } from '../src/car/car.ts';
import { LOGAN } from '../src/car/passport.ts';

const fixed = [2354163086,3222181716,616422570,306050186,3270427717,3974987321];
const independent = [880720651,419919375,3932510201,4043431258,484051484,2612435707];
const requested = process.argv.slice(2).map(Number);
const rows = [];
for (const seed of requested.length ? requested : [...fixed,...independent]) {
  const plan = generateDistrict('city',seed);
  const base = terrainSampler(plan.site), blocked = obstacles(plan);
  const surfaces = new Surfaces(base,() => {});
  urbanGround(plan,surfaces);
  const cache = surfaces.compileSampler();
  let probes = 0, narrow = 0, raised = 0, maxDriveStep = 0, maxParkingError = 0, maxHumpError = 0;
  let crossRamps = 0, cycleDrops = 0, cycleTracks = 0, bevels = 0, signPassages = 0, maxWalkStep = 0;
  let wheelTicks = 0, minLoaded = 4, peakSpeed = 0, poleChecks = 0;
  const bad: string[] = [];
  function check(condition: boolean, what: string) { if (!condition && bad.length < 20) bad.push(what); }
  function probe(p: P) {
    probes++;
    const ref = base(p.x,p.z), hit = cache(p.x,p.z,ref);
    if (probes % 41 === 0) assert.deepEqual(hit,surfaces.sample(p.x,p.z,ref));
    return { top: hit.height-ref, material: hit.material };
  }
  for (const [i,r] of plan.ramps.entries()) {
    if (r.kind !== 'drive') {
      crossRamps++;
      if (r.kind === 'cycle-crossing') cycleDrops++;
      const front = mix(r.a,r.b,.5), back = mix(r.poly[2],r.poly[3],.5);
      const lo = probe(mix(front,back,.05)), hi = probe(mix(front,back,.95));
      check(hi.top - lo.top <= .16 && hi.top >= .18 && lo.material !== 'grass', 'pedestrian landing '+i);
      continue;
    }
    if (r.riseM) raised++; else narrow++;
    const c = mix(r.a,r.b,.5), ux=(r.b.x-r.a.x)/r.widthM, uz=(r.b.z-r.a.z)/r.widthM;
    const end = r.sidewalkWidthM + (r.riseM ? 1.8 : 0) + 0.1;
    for (const side of [-.78,0,.78]) {
      let last;
      for(let depth=-.12; depth <= end; depth += .04) {
        const at = { x:c.x+ux*side-uz*depth, z:c.z+uz*side+ux*depth }, hit = probe(at);
        check(hit.material !== 'grass', 'grass at drive ' + i);
        if (last !== undefined) {
          const delta = Math.abs(hit.top-last);
          maxDriveStep = Math.max(maxDriveStep,delta);
          check(delta < .011,'drive step '+[i,depth,side,delta]);
        }
        last = hit.top;
      }
    }
  }
  for (const r of plan.ramps.filter(r=>r.kind === 'drive')) {
    const ux = (r.b.x-r.a.x)/r.widthM, uz = (r.b.z-r.a.z)/r.widthM;
    const depth = r.riseM ? r.sidewalkWidthM - .65 : r.sidewalkWidthM/2;
    let last;
    for(let n=.03; n<r.widthM; n+=.05) {
      const at = { x:r.a.x+ux*n-uz*depth, z:r.a.z+uz*n+ux*depth };
      const top = probe(at).top;
      if (last !== undefined) maxWalkStep = Math.max(maxWalkStep,Math.abs(top-last));
      last=top;
    }
  }
  for(const path of plan.cycling.paths.filter(p=>p.kind==='track')) {
    cycleTracks++;
    for(const fraction of [.01,.25,.5,.75,.99]) {
      const at = mix(path.a,path.b,fraction), hit = probe(at);
      check(hit.top >= .18 - 1e-6 && hit.material !== 'grass','cycle track without pavement');
    }
  }
  for(const c of plan.curbs.filter(c=>c.startHeightM>.14 && c.endHeightM>.14 && dist(c.a,c.b)>3)) {
    const mid=mix(c.a,c.b,.5), length=dist(c.a,c.b);
    const normal={x:(c.a.z-c.b.z)/length,z:(c.b.x-c.a.x)/length};
    const at=(d:number)=>probe({x:mid.x+normal.x*d,z:mid.z+normal.z*d});
    if (at(-.04).material !== 'asphalt') continue;
    const face = at(.018), top = at(.042);
    check(face.top >= .178 && top.top >= .197 && top.top-face.top <= .026, 'curb bevel');
    bevels++;
  }

  check(maxWalkStep < .011, 'discontinuous pavement across drive');
  const joins = driveCorners(plan.links);
  for (const poly of joins) {
    const at = center(poly);
    check(probe(at).material !== 'grass', 'grass in drive turn');
  }
  for (const [i,lot] of plan.parking.entries())
    for (const poly of [lot.connection.poly,lot.aisle,...lot.spaces.map(s=>s.poly)]) {
      const c = center(poly);
      for(const at of [c,...poly.map(v=>mix(c,v,.8))]) {
        const err = Math.abs(probe(at).top-.048);
        maxParkingError = Math.max(err,maxParkingError);
        check(err < .004,'parking '+[i,err]);
      }
    }
  const bus = new Set(plan.transit.lines.flatMap(l=>l.streetIndices));
  for (const h of plan.humps) {
    const s = plan.streets[h.streetIndex], walk=plan.crossings.find(c=>c.id === h.crossingId)!;
    assert.equal(s.kind,'lane'); assert.ok(!bus.has(h.streetIndex) && !walk.signalId);
    assert.ok(Math.abs(dist(h.at,walk.at)-2.8-walk.width/2-12)<1e-7);
    assert.ok(plan.streetLights.some(l => l.streetIndex === h.streetIndex && dist(l,h.at) < 19));
    for(const dir of [-1,1]) {
      const panels=plan.signs.filter(p=>p.ownerId==='hump-'+walk.id && p.direction===dir);
      assert.deepEqual(panels.map(s=>s.code).sort(),['3.24','5.20']);
      for(const sign of panels) {
        assert.ok(sign.facing.x*sign.travel.x+sign.facing.z*sign.travel.z < -.999);
        const road=project(sign.at,s.a,s.b);
        assert.ok(Math.abs(dist(sign.at,road)-s.width/2-2.18)<1e-6);
        // Walk down the center of the pavement past this support. Only test
        // occupation by the new support here; pre-existing obstacles are separate.
        const sidewalk=mix(road,sign.pole,(s.width/2+1.2)/(s.width/2+2.18));
        assert.ok(dist(sidewalk,sign.pole)>.9); poleChecks++;
        check(!blocked(sidewalk,.35,base(sidewalk.x,sidewalk.z)),'blocked pavement at '+sign.id);
        signPassages++;
      }
    }
    for (const x of [-3,-2.8,-2.5,-2.2,-1.6,-1,0,1,1.6,2.2,2.5,2.8,3])
      for (const z of [-h.width/2+.01,-h.width/2+.14,-1.8,0,1.8,h.width/2-.14,h.width/2-.01]) {
        const at = humpPoint(h,x,z), sample = probe(at);
        const rise = Math.max(0,Math.min(.07,(2.8-Math.abs(x))*.07/1.2,(h.width/2-Math.abs(z))*.25));
        const err = Math.abs(sample.top-.048-rise); maxHumpError=Math.max(maxHumpError,err);
        check(err<1e-6 && sample.material === 'asphalt','hump profile '+[walk.id,x,z,err,sample.material]);
      }
    for (const square of humpFaces(h).paint) assert.ok(Math.abs(dist(square[0],square[1])-.4)<1e-7);
  }
  // The headless run uses the production tyre and suspension solver at 600 Hz.
  const drives: { kind:string; ticks:number; metres:number; peakKmh:number }[] = [];
  function drive(kind:string, at:P, forward:P, metres:number, throttle:number) {
    const car = createCar(LOGAN,at.x,at.z,Math.atan2(forward.z,forward.x));
    car.y = cache(at.x,at.z,base(at.x,at.z)).height + LOGAN.cgHeight;
    const road = (x:number,z:number) => cache(x,z,car.y);
    settleOnGround(car,LOGAN,road);
    let distance = 0, ticks = 0, speed = 0;
    while (ticks < 6000 && distance < metres) {
      step(car,LOGAN,LOGAN.шина,road,{steer:0,throttle,brake:0,handbrake:false,assist:false},PHYSICS_STEP);
      distance = (car.x-at.x)*forward.x + (car.z-at.z)*forward.z;
      assert.ok(Number.isFinite(car.y) && Math.abs(car.roll)<.3 && !blocked(car,.4,car.y),kind+' blocked');
      minLoaded = Math.min(minLoaded,car.wheels.filter(w=>w.down && w.load>0).length);
      speed = Math.max(speed,Math.hypot(car.vx,car.vz));
      ticks++;
    }
    check(distance >= metres && minLoaded === 4,kind+' wheel contact');
    peakSpeed = Math.max(speed,peakSpeed);
    wheelTicks += ticks;
    drives.push({kind,ticks,metres:distance,peakKmh:speed*3.6});
  }
  for(const dir of [-1,1]) {
    const h = plan.humps[0];
    if (h) drive('hump',humpPoint(h,-8*dir,dir*1.78),{x:dir*h.axis.x,z:dir*h.axis.z},15,.58);
  }
  for(const elevated of [false,true]) {
    const r = plan.ramps.find(r=>r.kind==='drive' && Boolean(r.riseM) === elevated);
    if (!r) continue;
    const mid=mix(r.a,r.b,.5), n={x:(r.a.z-r.b.z)/r.widthM,z:(r.b.x-r.a.x)/r.widthM};
    drive(elevated?'raised drive':'lowered drive',{x:mid.x-2*n.x,z:mid.z-2*n.z},n,
      2 + r.sidewalkWidthM + (elevated ? 1.9 : 0.4),.25);
  }
  const lot=plan.parking[0];
  if (lot) {
    const mid=center(lot.aisle);
    const edge=lot.aisle.map((a,i)=>({a,b:lot.aisle[(i+1)%4]})).sort((u,v)=>dist(v.a,v.b)-dist(u.a,u.b))[0];
    const length=dist(edge.a,edge.b), n={x:(edge.b.x-edge.a.x)/length,z:(edge.b.z-edge.a.z)/length};
    drive('parking aisle',{x:mid.x-4*n.x,z:mid.z-4*n.z},n,8,.35);
  }
  const fingerprint = (p: typeof plan) => createHash('sha256')
    .update(JSON.stringify([p.curbs,p.ramps,p.humps,p.signs,p.parking,p.cycling.paths])).digest('hex');
  const hash=fingerprint(plan);
  assert.equal(hash,fingerprint(generateDistrict('city',seed)));
  const row = {seed,cohort:fixed.includes(seed)?'fixed':'independent',narrow,raised,turns:joins.length,
    lots:plan.parking.length,spaces:plan.parking.reduce((n,l)=>n+l.spaces.length,0),humps:plan.humps.length,
    drives,poleChecks,signPassages,crossRamps,cycleDrops,cycleTracks,bevels,maxWalkStep,probes,wheelTicks,minLoaded,peakSpeed,maxDriveStep,maxParkingError,maxHumpError,hash,bad};
  console.error(JSON.stringify(row));
  rows.push(row);
}
console.log(JSON.stringify(rows,null,2));
assert.ok(rows.every(r=>!r.bad.length),'Street regression; see per-seed measurements');
