// CHROMIUM_PATH=/usr/bin/chromium node tools/moscow-entrance-clearance.mjs [seed ...]
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const args = process.argv.slice(2);
  const seeds = args.length ? args.map(Number) : [17, 42, 83];
  assert.ok(seeds.every(Number.isSafeInteger), 'Expected integer city seeds');
  for (const seed of seeds) {
    const page = await browser.newPage();
    await page.route('**/entrance-check', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto(server.resolvedUrls.local[0] + 'entrance-check');
    const result = await page.evaluate(async seed => {
      const THREE = await import('/node_modules/three/build/three.module.js');
      const { generateDistrict } = await import('/src/city/moscow/district.ts');
      const { cityFacades, facadeThreshold } = await import('/src/city/moscow/facades-3d.ts');
      const { districtFacades } = await import('/src/city/moscow/residential-entrances.ts');
      const { dist, inside: insidePolygon, segmentDistance } = await import('/src/city/moscow/geometry.ts');
      const { urbanScene } = await import('/src/city/moscow/urban-scene.ts');
      const { elevation } = await import('/src/city/moscow/terrain.ts');
      const { Surfaces, Instances } = await import('/src/city/moscow/scene-geometry.ts');
      const { residentialInterior } = await import('/src/city/moscow/interiors.ts');
      const { interiorTarget } = await import('/src/city/moscow/interior-target.ts');
      const plan = generateDistrict('city',seed), homes = plan.buildings.filter(b => b.kind === 'house');
      const groups = [
        homes.filter(b => !b.sections && /1917|1955/.test(b.era)),
        homes.filter(b => b.floors === 5 && ['1956-1970','1971-1991'].includes(b.era)),
        homes.filter(b => b.floors > 5 && ['1956-1970','1971-1991'].includes(b.era)),
        homes.filter(b => b.sections?.length),
      ];
      const chosen = new Set(groups.flatMap(group => {
        const count = Math.min(5, group.length);
        return Array.from({ length: count }, (_, i) => group[Math.floor((i + 0.25) * group.length / count)]);
      }));
      const ids = new Set([...chosen].map(b => b.id));
      const bodies = districtFacades(plan, new Set(plan.residentialCourts.map(c => c.buildingId)))
        .filter(b => ids.has(b.parentId ?? b.id));
      const rawGround = (x,z) => elevation(plan.site,x,z);
      const surfaces = new Surfaces(rawGround);
      urbanScene(plan, surfaces, new Instances());
      const ground = (x,z) => surfaces.sample(x,z,rawGround(x,z)).height;
      const walls = [];
      const shell = cityFacades(bodies,seed,ground,wall => walls.push(wall));
      const doors = [...chosen].flatMap(b => b.entrances.filter(e => e.kind === 'stairwell').map(e => ({ b,e })));
      const ray = new THREE.Raycaster(), v = new THREE.Vector3(), up = new THREE.Vector3(0,1,0);
      function hit(p, direction, far) {
        ray.set(v.set(p.x,p.y,p.z),direction); ray.far = far;
        return ray.intersectObjects(shell.children,false)[0]?.point;
      }
      const errors = [], examples = [], types = {};
      for (const b of bodies) {
        const original = b.yardPorches?.filter(p => p.canopy !== 'glazed').map(p => p.canopy);
        if (new Set(original).size > 1) errors.push({mixedHouseSeries:b.id});
      }
      const fronts = [];
      let clearHeight = Infinity, routeMargin = Infinity, maxJointGap = 0, lights = 0, cases = 0, phones = 0;
      for (const mesh of shell.children.filter(m => m.name.endsWith('/detail'))) {
        const pos = mesh.geometry.attributes.position, norm = mesh.geometry.attributes.normal, uv = mesh.geometry.attributes.uv;
        for (let i=0; i<pos.count; i+=4) {
          const x = (pos.getX(i)+pos.getX(i+1))/2, z = (pos.getZ(i)+pos.getZ(i+1))/2;
          const y = pos.getY(i), top = pos.getY(i+2);
          if (top-y>1.5 && Math.abs(norm.getY(i))<0.001)
            fronts.push({x,z,top,width:Math.hypot(pos.getX(i+1)-pos.getX(i),pos.getZ(i+1)-pos.getZ(i))});
          if (mesh.material.isMeshBasicMaterial && norm.getY(i)<-0.99) {
            const cx=(pos.getX(i)+pos.getX(i+2))/2, cz=(pos.getZ(i)+pos.getZ(i+2))/2;
            if (!hit({x:cx,y:y+0.0003,z:cz},up,0.10)) errors.push({fixture:[cx,y,cz]});
            lights++;
          }
          if (mesh.material.name !== 'city-entrance-panels') continue;
          if (Math.abs(uv.getX(i)-124/512)<1e-5) phones++;
          if (Math.abs(uv.getX(i)-121/512)<1e-5) cases++;
        }
      }
      for (const w of walls) {
        const centroid = {x:(w.a.x+w.b.x)/2,z:(w.a.z+w.b.z)/2};
        const soffit = hit({...centroid,y:w.level+1.99},up,2.1);
        const edge = fronts.find(f => dist(f,w.b)<0.001 && Math.abs(f.width-w.width)<0.001);
        const gap = edge && soffit ? Math.abs(edge.top-soffit.y) : Infinity;
        maxJointGap = Math.max(maxJointGap,gap);
        if (gap>0.004) errors.push({joint:w,gap});
        for (const path of plan.links) {
          const half = (path.widthM ?? (path.kind==='drive' ? 5.5 : path.kind==='sidewalk' ? 2.4 : 1.45))/2;
          const margin = segmentDistance(w.a,w.b,path.a,path.b)-w.width/2-half;
          routeMargin = Math.min(routeMargin,margin);
        }
      }
      for (const {b,e} of doors) {
        const point = (s,d) => ({x:e.at.x+s*e.outward.z+d*e.outward.x,z:e.at.z-s*e.outward.x+d*e.outward.z});
        const threshold = facadeThreshold(ground,e.at,e.outward,e.widthM/2).top;
        const inward = new THREE.Vector3(-e.outward.x,0,-e.outward.z);
        for (const s of [-e.widthM/2+0.10,0,e.widthM/2-0.10]) {
          const p=point(s,1.3), leaf=hit({...p,y:threshold+1.45},inward,1.34);
          if (!leaf || Math.hypot(leaf.x-point(s,0).x,leaf.z-point(s,0).z)>0.21) errors.push({door:b.id,index:e.doorIndex,s});
          for (const d of [0.33,0.60,0.91]) {
            const q=point(s,d), y=ground(q.x,q.z), roof=hit({...q,y:y+0.20},up,3.8);
            if (roof) clearHeight=Math.min(clearHeight, roof.y-y);
          }
        }
        const family = b.sections ? 'estate' : /1917|1955/.test(b.era) ? 'historic' : b.floors===5 ? 'five' : 'panel';
        types[family]=(types[family]??0)+1;
        if (examples.some(x=>x.family===family)) continue;
        const t = interiorTarget(b,e.doorIndex,seed,plan.venues);
        const inside = residentialInterior(t.building,t.housingClass,()=>0.5,t.doorIndex,1);
        const flight = inside.vertical.find(v => v.kind === 'stairs');
        const stair = flight?.pathUp[0];
        const well = inside.spaces.find(s => s.id === flight?.spaceId);
        if (dist(inside.entrance, e.at) > 0.01 || (b.floors > 1 && (!stair || !well || !insidePolygon(stair, well.poly))))
          errors.push({interior:b.id});
        const next = b.entrances.filter(other=>other!==e && other.kind==='stairwell').map(other=>dist(e.at,other.at));
        examples.push({family,site:b.id+'/door/'+e.doorIndex,at:e.at,stairs:stair,
          stairDistanceM:stair ? dist(e.at,stair) : null,siblingM:next.length?Math.min(...next):null});
      }
      shell.userData.dispose();
      return {seed,types,entrances:doors.length,walls:walls.length,lights,cases,phones,clearHeight,routeMargin,maxJointGap,errors:errors.slice(0,8),examples};
    }, seed);
    console.log(JSON.stringify(result));
    assert.deepEqual(result.errors, []);
    assert.ok(Object.keys(result.types).length === 4 && result.walls > 0 && result.lights > 0);
    assert.ok(result.phones > 0 && result.cases > 0);
    assert.ok(Number.isFinite(result.clearHeight) && result.clearHeight >= 2.04 && result.routeMargin >= -0.002);
    await page.close();
  }
} finally { await browser?.close(); await server.close(); }
