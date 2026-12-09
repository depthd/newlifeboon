import assert from 'node:assert/strict';
import { generateDistrict, type Mode } from '../src/city/moscow/district.ts';
import { selectedSpawn, obstacleOutlines } from '../src/city/moscow/drive-space.ts';
import { conflict, parkingPavementRise, shape } from '../src/city/moscow/courtyard.ts';
import { carOutline, parkedModels, placeParkedCars } from '../src/city/moscow/parked-cars.ts';
import { inside, rect } from '../src/city/moscow/geometry.ts';
import { terrainSampler } from '../src/city/moscow/terrain.ts';
import { LOGAN } from '../src/car/passport.ts';

const examples: [Mode,number][] = [['city',2354163086],['city',76193],['center',44],
  ['micro',58921],['estate',77341],['city',3222181716]];
const supplied = process.argv.slice(2).filter(a => /^\d+$/.test(a));
const selected: [Mode, number][] = supplied.length ? supplied.map(a => ['city',Number(a)]) : examples;
for (const [mode, seed] of selected) {
  const p = generateDistrict(mode,seed), elev=terrainSampler(p.site);
  const fixedOutlines=obstacleOutlines({...p,parkedCars:[]}).map(o=>o.poly);
  assert.deepEqual(p.parkedCars, placeParkedCars(p,fixedOutlines));
  if (process.argv.includes('--broken')) {
    const car = p.parkedCars[0];
    car.at = p.parking[car.lot].connection.aisleAt;
  }
  const outlines=fixedOutlines.map(poly=>shape(poly,0.06));
  const lanes = (mappedParking: boolean) => p.links.map(l => {
    // The survey maps unmarked parking on the same asphalt as the service road.
    // Keep an actual moving Logan clear of the parked mirrors along that road.
    const halfWidth = l.kind === 'drive'
      ? mappedParking && l.surveyRole === 'mapped' ? LOGAN.width / 2 + 0.25 : (l.widthM ?? 4.8) / 2
      : {foot:0.725, sidewalk:1.55, crossing:2}[l.kind];
    return shape([l.a, l.b], halfWidth);
  });
  const protectedAreas=[
    ...outlines,
    ...p.streets.map(s=>shape([s.a,s.b],s.width/2)),
    ...(p.shore?.roads ?? []).flatMap(s=>s.points.slice(1).map((b,i)=>shape([s.points[i],b],s.widthM/2))),
    ...(p.shore?.paths ?? []).flatMap(s=>s.points.slice(1).map((b,i)=>shape([s.points[i],b],s.widthM/2))),
    ...p.markings.flatMap(m=>m.polygons.map(poly=>shape(poly))),
    ...p.ramps.map(r=>shape(r.poly)),...p.entries.map(e=>shape([e.at],3)),
    ...p.buildings.flatMap(b=>b.entrances.map(e=>shape([e.at],3.9))),
    ...p.gates.map(g=>shape([g.a,g.b],0.5)),...p.transit.portals.map(t=>shape([t.at],2)),
    ...p.cycling.paths.map(c=>shape([c.a,c.b],c.widthM/2)),
    ...p.frontages.flatMap(f=>f.gardens.map(g=>shape(g.poly))),
    ...p.estateItems.map(s=>shape(s.poly)),...p.equipment.map(e=>shape([e.at],e.clearRadiusM)),
    ...p.destinations.signs.map(s=>shape([s.at],0.6)),...p.streetLights.map(s=>shape([s],0.25)),
    ...p.parking.flatMap(l=>[shape(l.aisle),shape(l.connection.poly)]),
  ];
  const regularClearance = protectedAreas.concat(lanes(false)), mappedClearance = protectedAreas.concat(lanes(true));
  const footprints: ReturnType<typeof shape>[] = [];
  let maxTyreError=0, minRowFree=Infinity;
  for(const [li,l] of p.parking.entries()) {
    const row=p.parkedCars.filter(c=>c.lot===li);
    assert.equal(new Set(row.map(c=>c.space)).size,row.length);
    if ((!l.kerbside && !l.sourceBayId || l.visitor) && l.spaces.length > 1)
      minRowFree=Math.min(minRowFree,l.spaces.length-row.length);
    for(const c of row) {
      const corners=carOutline(c), hull=shape(corners);
      assert.ok(corners.every(v=>inside(v,l.spaces[c.space].poly)), 'Кузов выступает за границы своего места');
      const clearance = l.sourceBayId ? mappedClearance : regularClearance;
      const obstacle=clearance.find(b=>conflict(hull,b));
      assert.equal(obstacle,undefined,JSON.stringify({seed,li,c,obstacle}));
      assert.ok(!footprints.some(b=>conflict(hull,b)));
      footprints.push(hull);
      const m=parkedModels[c.model],u=Math.cos(c.heading),v=Math.sin(c.heading);
      for(const f of [-m.wheelbase/2,m.wheelbase/2]) for(const r of [-m.track/2,m.track/2]) {
        const y=elev(c.at.x+u*f-v*r,c.at.z+v*f+u*r)+parkingPavementRise;
        maxTyreError=Math.max(maxTyreError,Math.abs(y-c.groundY-c.forwardGrade*f-c.rightGrade*r));
      }
    }
  }
  assert.ok(minRowFree>=1 && maxTyreError<=0.0251);
  const parallelSpaces = p.parking.filter(l => l.layout === 'parallel').reduce((n,l) => n+l.spaces.length,0);
  const parkedParallel = p.parkedCars.filter(c => p.parking[c.lot].layout === 'parallel').length;
  if ([595722793,4026347063,992448573].includes(seed)) {
    assert.ok(parallelSpaces > 0 && parkedParallel > 0 && parkedParallel < parallelSpaces,
      'Контрольный исторический двор должен содержать занятые и свободные продольные места');
  }
  // Check the whole swept length of each selectable travel lane, both directions.
  for(const [i,s] of p.streets.entries()) for(const direction of [-1,1]) {
    const car=selectedSpawn(p,'city-'+i,0.5,direction)!;
    const sweep=shape(rect(car,car.yaw,Math.hypot(s.b.x-s.a.x,s.b.z-s.a.z)+LOGAN.length,LOGAN.width+0.2));
    assert.ok(!footprints.some(b=>conflict(b,sweep)));
  }
  console.log(JSON.stringify({mode,seed,lots:p.parking.length,spaces:p.parking.reduce((n,l)=>n+l.spaces.length,0),
    cars:p.parkedCars.length,parallelSpaces,parkedParallel,minRowFree,maxTyreError,colors:new Set(p.parkedCars.map(c=>c.paint)).size,
    models:Object.fromEntries(Object.keys(parkedModels).map(m=>[m,p.parkedCars.filter(c=>c.model===m).length]))}));
}
