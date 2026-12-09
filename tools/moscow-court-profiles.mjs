import assert from 'node:assert/strict';
import {generateDistrict} from '../src/city/moscow/district.ts';
import {inside} from '../src/city/moscow/geometry.ts';
const key = p => [p.x,p.z].map(n=>n.toFixed(5)).join(',');
const accessTypes = new Set();
const programmes = {panel:new Set(),estate:new Set()};
function check(plan) {
  for (const court of plan.protectedCourts) {
    const local = plan.links.filter(l=>l.blockId===court.blockId);
    assert.ok(!local.some(l=>l.kind==='drive'));
    assert.ok(!plan.parking.some(l=>l.blockId===court.blockId));
    const graph = new Map();
    for(const l of local) for(const [a,b] of [[l.a,l.b],[l.b,l.a]]) {
      if(!graph.has(key(a))) graph.set(key(a),new Set());
      graph.get(key(a)).add(key(b));
    }
    const start = local.find(l=>l.kind==='sidewalk').a;
    const visited = new Set([key(start)]);
    for (const p of visited) for (const q of graph.get(p)??[]) visited.add(q);
    const houses=plan.buildings.filter(b=>b.blockId===court.blockId);
    for(const h of houses) for(const e of h.entrances) assert.ok(visited.has(key(e.at)),h.id);
    for(const passage of court.passages) {
      assert.ok(visited.has(key(passage.a)) && visited.has(key(passage.b)));
    }
    const yards=plan.yards.filter(y=>y.blockId===court.blockId);
    programmes.estate.add(yards.map(y=>y.kind).join('/'));
    const seats=plan.restBays.filter(b=>b.blockId===court.blockId);
    for (const seat of seats) assert.ok(yards.some(y=>y.kind==='garden'&&seat.bed.every(q=>inside(q,y.poly))));
  }
}
for(const seed of [44,70,152,1,7,21,2026]){
  const p=generateDistrict('micro',seed,'inland-upland',true,true);
  check(p); assert.ok(p.protectedCourts.length);
  const type = p.kirov.accessType, entries = p.entries.filter(e=>e.blockId===4);
  accessTypes.add(type);
  assert.equal(entries.length,type==='turnaround'?1:2);
  assert.equal(new Set(entries.map(e=>e.streetId)).size,type==='corner'?2:1);
  const district = p.links.filter(l=>l.blockId===4), graph = new Map();
  for(const l of district) for(const [a,b] of [[l.a,l.b],[l.b,l.a]]) {
    if(!graph.has(key(a))) graph.set(key(a),new Set());
    graph.get(key(a)).add(key(b));
  }
  const seen=new Set([key(entries[0].at)]);
  for(const at of seen) for(const q of graph.get(at)??[]) seen.add(q);
  for(const h of p.buildings.filter(b=>b.blockId===4))
    for(const door of h.entrances) assert.ok(seen.has(key(door.at)),h.id);
  for(const lot of p.parking.filter(l=>l.blockId===4)) assert.ok(lot.spaces.length>0);
  assert.equal(p.ramps.filter(r=>r.kind==='drive'&&r.blockId===4).length,entries.length);
  console.log('Проезд',seed,type,entries.map(e=>e.streetId));
  const uses=p.yards.filter(y=>y.blockId===4).map(y=>y.kind);
  programmes.panel.add(uses.join('/'));
  assert.ok(p.parking.filter(l=>l.blockId===4).every(l=>l.markings==='none'));
  assert.ok(p.restBays.length);
  console.log('Квартал',seed,uses.join('/'),p.protectedCourts.map(c=>c.blockId),p.restBays.length);
}
assert.equal(accessTypes.size,3);
assert.ok(programmes.panel.size>=2 && programmes.estate.size>=2);
const full=generateDistrict('city',44,'inland-upland',true,false);
check(full);assert.ok(full.protectedCourts.length);
console.log('Город',full.blocks.length,'кварталов, пешеходных ЖК',full.protectedCourts.length);
