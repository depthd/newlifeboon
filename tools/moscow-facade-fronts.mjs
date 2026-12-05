// CHROMIUM_PATH=/usr/bin/chromium node tools/moscow-facade-fronts.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage();
  await page.route('**/facade-check', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(new URL('/facade-check', server.resolvedUrls.local[0]).href);
  for (const reversed of [false, true]) {
    const result = await page.evaluate(async reversed => {
      const { cityFacades } = await import('/src/city/moscow/facades-3d.ts');
      const p = (x, z) => ({ x, z });
      const rect = (lo, hi) => {
        const ring = [p(lo, 0), p(hi, 0), p(hi, 12), p(lo, 12)];
        return reversed ? ring.reverse() : ring;
      };
      const a = rect(0, 24), b = rect(24, 48);
      const sections = [{ poly: a, height: 14 }, { poly: b, height: 22 }];
      const shop = { kind: 'coffee', name: 'Кофейня', entrance: p(7, 0) };
      // The parent carries doors for all sections; a section's first local door is its courtyard lobby.
      const doors = [p(12, 12), p(7, 0), p(15, 0)];
      const entrances = [p(36, 12), ...doors].map((at, i) => ({
        at, doorIndex: i, kind: i === 2 ? 'public' : 'stairwell', widthM: i === 2 ? 1.8 : 1.25,
      }));
      const base = { blockId: 1, kind: 'house', era: 'post1991', roof: 'flat', baseM: 2,
        groundFloorHeight: 4.6, housingClass: 'business', sections, entrances };
      const city = cityFacades([
        { ...base, id: 'a', poly: a, doors, floors: 4, eavesM: 13.45, heightM: 14, storefront: shop },
        { ...base, id: 'b', poly: b, doors: [p(36, 12)], floors: 6, eavesM: 21.45, heightM: 22 },
      ], 42);
      const glass = [], label = [], party = [];
      for (const m of city.children) {
        const pos = m.geometry.getAttribute('position'), ix = m.geometry.index.array;
        for (let i = 0; i < ix.length; i += 3) {
          const points = [ix[i], ix[i+1], ix[i+2]].map(n => [pos.getX(n), pos.getY(n) - 2, pos.getZ(n)]);
          if (m.material.name === 'city-shop-windows') glass.push(...points);
          if (m.material.name === 'city-shop-signs') {
            const normal = m.geometry.getAttribute('normal');
            label.push({ normal: [normal.getX(ix[i]), normal.getZ(ix[i])], points });
          }
          if (points.every(q => Math.abs(q[0] - 24) < 0.001)) party.push(...points.map(q => q[1]));
        }
      }
      city.userData.dispose();
      const mall = cityFacades([{ ...base, id: 'mall', kind: 'shop', sections: undefined,
        poly: a, floors: 2, eavesM: 8.5, heightM: 9, groundFloorHeight: 4.6,
        doors: [p(7,0)], storefront: { entrance: p(7,0), kind: 'market', name: 'ТЦ «Городской пассаж»' },
      }], 42);
      const lettering = mall.children.find(m => m.material.name === 'city-shop-signs');
      const signPosition = lettering.geometry.attributes.position, normal = lettering.geometry.attributes.normal;
      const frontFace = Array.from({length: signPosition.count}, (_, i) => i).filter(i => normal.getZ(i) < -0.99);
      if (!frontFace.length || frontFace.some(i => signPosition.getZ(i) >= -1.35))
        throw Error('Mall lettering must face the footway on the outer canopy fascia');
      mall.userData.dispose();
      const panel = cityFacades([{ ...base, sections: undefined, groundFloorHeight: undefined,
        housingClass: undefined, era: '1971-1991', id: 'slab', poly: rect(0, 40),
        doors: [p(20, 0)], floors: 9, eavesM: 26.4, heightM: 27 }], 42);
      const endSpans = [], frontSpans = [];
      for (const m of panel.children.filter(m => m.material.name === 'city-wall-panel')) {
        const { position, uv } = m.geometry.attributes;
        for (let i = 0; i < position.count; i += 4) {
          const points = [0, 1, 2, 3].map(j => i + j);
          const us = points.map(j => uv.getX(j));
          const span = Math.max(...us) - Math.min(...us);
          if (points.every(j => Math.abs(position.getX(j)) < 0.001)) endSpans.push(span);
          if (points.every(j => Math.abs(position.getZ(j)) < 0.001)) frontSpans.push(span);
        }
      }
      panel.userData.dispose();
      return {
        blindEnd: endSpans.length > 1 && endSpans.every(u => u < 0.04) && frontSpans.some(u => u >= 1),
        allGlassOnStreet: glass.length > 0 && glass.every(([x, , z]) => z < 0 && x < 15 - 1.25 / 2),
        glassHead: Math.max(...glass.map(q => q[1])),
        lowestParty: Math.min(...party), highestParty: Math.max(...party),
        boardX: label.filter(t => t.normal[1] < -0.99).flatMap(t => t.points.map(q => q[0])),
        blade: [-1, 1].map(side => label.some(t => side * t.normal[0] > 0.99 && t.points.every(q => q[2] < -0.15))),
        disposed: city.children.length === 0,
      };
    }, reversed);
    assert.ok(result.blindEnd, 'Short closed panel gable must sample seams, and the long front must retain windows');
    assert.ok(result.allGlassOnStreet, 'Retail must face its entrance and leave the neighbouring doorway clear');
    assert.ok(Math.abs(result.glassHead - 3.75) < 0.01, 'Glazing must follow the generated 4.6 m ground storey');
    assert.ok(Math.abs(result.lowestParty - 13.84) < 0.01 && result.highestParty === 22, 'Expose only the height step');
    assert.ok(Math.abs((Math.min(...result.boardX) + Math.max(...result.boardX)) / 2 - 7) < 0.01, 'Sign above shop door');
    assert.deepEqual(result.blade, [true, true], 'A driver approaching from either side can see the blade');
    assert.ok(result.disposed);
  }
  console.log('Facade geometry OK: both ring windings, party wall, street/shop door, neighbouring entrance, two-sided sign.');
  const portals = await page.evaluate(async () => {
    const { cityFacades } = await import('/src/city/moscow/facades-3d.ts');
    const types = ['pre1917', '1917-1955', '1971-1991', 'standard', 'comfort', 'business', 'premium'];
    const houses = types.map((type, i) => {
      const x = 10 + i * 18, at = { x, z: 0 };
      return { id: 'entry-' + i, blockId: 1, kind: 'house', floors: 3, heightM: 13, eavesM: 12.5,
        groundFloorHeight: 4.2, roof: 'flat', era: i < 3 ? type : 'post1991', housingClass: i < 3 ? undefined : type,
        poly: [{ x:x-8, z:0 }, { x:x+8, z:0 }, { x:x+8, z:12 }, { x:x-8, z:12 }],
        doors: [at], entrances: [{ at, widthM: 1.25, kind: 'stairwell' }] };
    });
    const city = cityFacades(houses, 42);
    const skins = city.children.filter(mesh => mesh.material.name === 'city-entrance-panels');
    const detail = city.children.filter(mesh => mesh.name.endsWith('/detail'));
    const profiles = houses.map(({ doors: [door] }) => {
      const profile = { clearance: true, depths: [], crown: [], glazedWidth: 0, glazedHead: 0 };
      for (const mesh of detail) {
        const pos = mesh.geometry.attributes.position;
        for (let i = 0; i < pos.count; i += 4) {
          const points = [0,1,2,3].map(j => [pos.getX(i+j) - door.x, pos.getY(i+j), -pos.getZ(i+j)]);
          if (points.some(([x,,d]) => Math.abs(x) > 2.5 || d < -0.01)) continue;
          const xs = points.map(p => p[0]), ys = points.map(p => p[1]), ds = points.map(p => p[2]);
          const lo = Math.min(...xs), hi = Math.max(...xs), bottom = Math.min(...ys), top = Math.max(...ys);
          const depth = Math.max(...ds);
          // A person can get from the approach to the handle without crossing a porch cheek or jamb.
          if (depth > 0.235 && lo < 0.62 && hi > -0.62 && bottom < 2.05 && top > 0.23) profile.clearance = false;
          if (bottom < 0.1 && top > 1.9) profile.depths.push(depth);
          if (bottom > 2.18 && depth > 0.20 && hi - lo < 0.5) profile.crown.push(Math.round(top * 100));
          if (mesh.material.name === 'city-entrance-panels' && mesh.geometry.attributes.uv.getX(i+1) - mesh.geometry.attributes.uv.getX(i) > 0.45) {
            profile.glazedWidth = hi - lo; profile.glazedHead = top;
          }
        }
      }
      return profile;
    });
    const batches = skins.length;
    city.userData.dispose();
    return { batches, profiles };
  });
  assert.equal(portals.batches, 1, 'Seven houses in the same detail tile must share their entrance draw');
  assert.ok(portals.profiles.every(p => p.clearance), 'Keep 1.25 m door approaches clear of projecting architecture');
  const [historic, later, panel, ...estates] = portals.profiles;
  assert.ok(new Set(historic.crown).size >= 4 && new Set(later.crown).size <= 2, 'Curved and straight masonry heads');
  assert.ok(panel.depths.some(d => Math.abs(d - 0.77) < 0.001), 'Concrete side walls must project from the panel facade');
  assert.ok(estates.every((p, i) => !i || p.glazedWidth > estates[i-1].glazedWidth + 0.4), 'Glazing widens by housing class');
  assert.ok(estates[2].glazedHead > estates[0].glazedHead + 0.25, 'Business vestibules have taller transoms');
  console.log('Residential entrances OK: masonry profiles, panel porch, four estate classes, clearance, shared tile.');
  const relief = await page.evaluate(async () => {
    const { cityFacades } = await import('/src/city/moscow/facades-3d.ts');
    const { sidewalkWidth } = await import('/src/city/moscow/geometry.ts');
    const rect = (left, near, right, far) => [
      { x: left, z: near }, { x: right, z: near }, { x: right, z: far }, { x: left, z: far },
    ];
    const front = 4 + sidewalkWidth(4) + 0.2, back = front + 14;
    const casing = { poly: rect(0, 0, 68, 61), widths: [4, 4, 4, 4] };
    const base = {
      kind: 'house', id: 'masonry', blockId: 1, poly: rect(15, front, 45, back), doors: [],
      streetBlock: casing, roof: 'flat', era: 'pre1917', eavesM: 13.45, heightM: 14, floors: 4, groundFloorHeight: 4.2,
    };
    function wallPanels(city, z) {
      const spans = [];
      for (const mesh of city.children.filter(m => m.material.name.startsWith('city-wall-'))) {
        const { position: p, uv } = mesh.geometry.attributes;
        for (let i = 0; i < p.count; i += 4) {
          if (![i, i+1, i+2, i+3].every(j => Math.abs(p.getZ(j) - z) < 1e-4)) continue;
          spans.push({ lo: Math.min(p.getX(i), p.getX(i+1)), hi: Math.max(p.getX(i), p.getX(i+1)),
            bottom: p.getY(i), top: p.getY(i+2), uSpan: uv.getX(i+1) - uv.getX(i) });
        }
      }
      return spans;
    }
    const blocker = { ...base, id: 'service', kind: 'service', poly: rect(13, 1, 47, front - 0.37) };
    const city = cityFacades([base], 44);
    const street = wallPanels(city, front - 0.52);
    const yard = wallPanels(city, back + 0.52);
    const streetGround = wallPanels(city, front).some(s => s.bottom < 1 && s.top > 4);
    city.userData.dispose();
    const blocked = cityFacades([base, blocker], 44);
    const short = cityFacades([base, { ...blocker, heightM: 2, eavesM: 1.8, floors: 1 }], 44);
    const terrace = cityFacades([base], 44, (_x, z) => z < front - 0.55 ? 2 : 0);
    const panel = cityFacades([{ ...base, era: '1971-1991', id: 'panel', floors: 7, heightM: 21, eavesM: 20.5,
      doors: [{ x: 30, z: back }] }], 44);
    const result = {
      street, yard, streetGround,
      blocked: wallPanels(blocked, front - 0.52).length,
      overLowRoof: wallPanels(short, front - 0.52).length,
      terrace: wallPanels(terrace, front - 0.52).length,
      stair: wallPanels(panel, back + 0.42),
      panelStreet: wallPanels(panel, front - 0.42).length,
    };
    [blocked, short, terrace, panel].forEach(city => city.userData.dispose());
    return result;
  });
  assert.ok(relief.street.length > 0 && Math.abs(relief.street.reduce((u, span) => u + span.uSpan, 0) - 0.5) < 0.001,
    'Two whole historic window bays and their UVs must move together');
  assert.ok(relief.streetGround && relief.street.every(s => s.bottom > 4.19 && s.top > 13.4));
  assert.deepEqual(relief.yard, [], 'The historic courtyard keeps its flat wall');
  assert.equal(relief.blocked, 0, 'Relief cannot intersect a nearby wall of comparable height');
  assert.ok(relief.overLowRoof > 0, 'Clear height above a lower neighbour permits relief');
  assert.equal(relief.terrace, 0, 'A higher approach keeps its headroom');
  assert.ok(relief.stair.length > 0 && relief.stair.every(s => s.lo > 29.07 && s.hi < 30.93 && s.uSpan < 0.04),
    'The courtyard relief belongs to the actual stair axis and keeps atlas windows off the shaft');
  assert.equal(relief.panelStreet, 0, 'No invented stair shaft on the other elevation');
  console.log('Exterior relief OK: original UVs, courtyard stair axis, doors, headroom and nearby walls.');
  const axes = await page.evaluate(async () => {
    const { cityFacades } = await import('/src/city/moscow/facades-3d.ts');
    const doors = [{ x: 8.25, z: 0 }, { x: 14.19, z: 0 }, { x: 21.63, z: 0 }];
    const slab = { id: 'axes', blockId: 1, kind: 'house', floors: 9, heightM: 27, eavesM: 26.4,
      era: '1971-1991', roof: 'flat', doors,
      poly: [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 12 }, { x: 0, z: 12 }],
      entrances: doors.map((at, doorIndex) => ({ at, doorIndex, widthM: 1.25,
        kind: doorIndex === 1 ? 'public' : 'stairwell' })) };
    const city = cityFacades([slab], 42);
    const windows = {}, plaques = [];
    for (const mesh of city.children.filter(m => m.material.name === 'city-entrance-panels')) {
      const { position: p, uv } = mesh.geometry.attributes;
      for (let i = 0; i < p.count; i += 4) {
        const x = (p.getX(i) + p.getX(i + 1)) / 2;
        const h = p.getY(i + 2) - p.getY(i);
        if (Math.abs(p.getZ(i) + 0.053) < 1e-4 && Math.abs(h - 0.77) < 1e-4) {
          const center = x.toFixed(2);
          windows[center] = (windows[center] ?? 0) + 1;
        }
        if (Math.abs(p.getY(i) - 1.73) < 1e-4 && Math.abs(h - 0.23) < 1e-4) {
          const digit = Math.round((uv.getX(i) * 512 - 113) / 32);
          plaques.push(digit);
        }
      }
    }
    city.userData.dispose();
    function fullWindowAtAddress(addressPlaque) {
      const facade = cityFacades([{ ...slab, addressPlaque }], 42);
      const found = facade.children.filter(m => m.material.name === 'city-wall-panel').some(m => {
        const { position: p, uv } = m.geometry.attributes;
        for (let i = 0; i < p.count; i += 4) {
          if (Math.abs(p.getZ(i)) < 1e-4 && Math.abs(p.getZ(i + 1)) < 1e-4 &&
            p.getY(i + 2) < 3.6 && p.getX(i) > 33 && p.getX(i + 1) < 33 &&
            Math.abs(uv.getX(i + 1) - uv.getX(i)) > 0.1) return true;
        }
        return false;
      });
      facade.userData.dispose();
      return found;
    }
    return { windows, plaques, addressPier: [fullWindowAtAddress(), fullWindowAtAddress({
      at: { x: 33, z: -0.14 }, normal: { x: 0, z: -1 },
    })] };
  });
  assert.deepEqual(axes.windows, { '8.25': 8, '21.63': 8 }, 'The stair windows share the measured door axes');
  assert.deepEqual(axes.plaques, [1, 2], 'Number the residential doors in order, even beside a public door');
  assert.deepEqual(axes.addressPier, [true, false], 'Keep the address plates on a solid pier');
  console.log('Panel stairs align with the doors. Entrance numbers and address piers are reserved.');
  // Examine the rendered vertices against independently sampled pavement in the audited city.
  const audit = await page.evaluate(async () => {
    const { cityFacades } = await import('/src/city/moscow/facades-3d.ts');
    const { facadeLights } = await import('/src/city/moscow/facade-lights.ts');
    const { generateDistrict } = await import('/src/city/moscow/district.ts');
    const { elevation } = await import('/src/city/moscow/terrain.ts');
    const { urbanScene } = await import('/src/city/moscow/urban-scene.ts');
    const { Surfaces, Instances } = await import('/src/city/moscow/scene-geometry.ts');
    const plan = generateDistrict('city', 44);
    const bare = (x, z) => elevation(plan.site, x, z);
    const surfaces = new Surfaces(bare);
    urbanScene(plan, surfaces, new Instances());
    const pavement = (x, z) => surfaces.sample(x, z, bare(x, z)).height;
    // Match the native renderer's geometry: a wing becomes separate facade sections.
    const buildings = plan.buildings.flatMap(b => b.sections?.length ? b.sections.map((s, i) => ({
      ...b, id: b.id + '-' + i, poly: s.poly, floors: s.floors, doors: [s.entry, ...(s.frontage.door ? [s.frontage.door] : [])],
      heightM: s.height, eavesM: s.height - 0.55, finish: s.material, storefront: s.storefront,
    })) : [b]);
    const key = (x, z) => Math.floor(x) + ',' + Math.floor(z);
    const result = [];
    for (const [mode, support] of [['terrain', bare], ['pavement', pavement]]) {
      const facades = cityFacades(buildings, 44, support);
      const landings = new Map(), leaves = new Map(), apronLips = new Map();
      function index(map, x, z, y, width) {
        const cell = key(x, z);
        if (!map.has(cell)) map.set(cell, []);
        map.get(cell).push({x, z, y, width});
      }
      for (const mesh of facades.children) {
        if (!mesh.name.endsWith('/detail') || mesh.material.name !== 'city-entrance-panels') continue;
        const pos = mesh.geometry.attributes.position, norm = mesh.geometry.attributes.normal;
        for (let i = 0; i < pos.count; i += 4) {
          const width = Math.hypot(pos.getX(i+1) - pos.getX(i), pos.getZ(i+1) - pos.getZ(i));
          const depth = Math.hypot(pos.getX(i+2) - pos.getX(i+1), pos.getZ(i+2) - pos.getZ(i+1));
          const x = (pos.getX(i) + pos.getX(i+2)) / 2, z = (pos.getZ(i) + pos.getZ(i+2)) / 2;
          if (norm.getY(i) > 0.999 && Math.abs(depth - 0.34) < 0.001) {
            index(landings, x, z, pos.getY(i), width);
          } else if (norm.getY(i) > 0.7 && Math.abs(depth - 0.38) < 0.001) {
            for (const j of [i, i+1]) index(apronLips, pos.getX(j), pos.getZ(j), pos.getY(j), 0);
          } else if (depth < 0.001 && pos.getY(i+2) - pos.getY(i) > 2.0) {
            index(leaves, x, z, pos.getY(i), width);
          }
        }
      }
      const find = (map, x, z, width) => {
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
          const item = map.get(key(x+dx, z+dz))?.find(p =>
            Math.hypot(p.x - x, p.z - z) < 0.001 && Math.abs(p.width - width) < 0.001);
          if (item) return item;
        }
      };
      const nightLights = facadeLights(plan, support).geometry.attributes.position;
      const lights = new Map();
      for (let i = 0; i < nightLights.count; i += 2) {
        const position = k => (nightLights[k](i) + nightLights[k](i+1)) / 2;
        index(lights, position('getX'), position('getZ'), position('getY'), 0);
      }
      let count = 0, leases = 0, leaseMisses = 0, oldMisses = 0, maxLipError = 0, maxCenterRise = 0, maxApproachRise = 0;
      const named = [], bad = [];
      for (const b of buildings) for (const point of b.doors) {
        const e = b.entrances.find(e => Math.hypot(e.at.x - point.x, e.at.z - point.z) < 0.02);
        const n = e.outward, label = b.id + '/' + e.doorIndex, w = e.widthM;
        const at = (s,d) => [point.x + n.x*d + n.z*s, point.z + n.z*d - n.x*s];
        const landing = find(landings, ...at(0,0.17), w);
        const shopDoor = b.storefront && Math.hypot(b.storefront.entrance.x-point.x, b.storefront.entrance.z-point.z) < 0.02;
        const door = find(leaves, ...at(0, shopDoor ? 0.153 : 0.078), w);
        const light = find(lights, ...at(0,0.28), 0);
        const samples = [0,0.34].flatMap(d => [-w/2,0,w/2].map(s => support(...at(s,d))));
        const highest = Math.max(...samples), middle = support(...at(0,0));
        const highGrade = Math.abs(b.baseM - bare(point.x,point.z)) > 0.5;
        oldMisses += highGrade;
        if (b.leaseDoor && Math.hypot(b.leaseDoor.x-point.x, b.leaseDoor.z-point.z) < 0.02) {
          leases++; leaseMisses += highGrade;
        }
        count++;
        if (!landing || !door || !light) { bad.push({label, landing:!!landing, door:!!door, light:!!light}); continue; }
        maxLipError = Math.max(maxLipError, Math.abs(landing.y - highest - 0.015));
        maxCenterRise = Math.max(maxCenterRise, landing.y - middle);
        for (const s of [-w/2, 0, w/2]) {
          const tip = at(s,0.72), lip = find(apronLips, ...tip, 0);
          if (!lip || Math.abs(lip.y - support(...tip) - 0.01) > 0.001) bad.push({label, lip});
          else maxApproachRise = Math.max(maxApproachRise, lip.y - support(...tip));
        }
        if (Math.abs(door.y - landing.y - 0.02) > 0.001 || Math.abs(light.y - landing.y - 2.42) > 0.001)
          bad.push({label, leaf:door.y, light:light.y, landing:landing.y});
        if (label === 'm44-5/0' || label === 'm42-2/1') named.push({label, base:b.baseM, grade:middle, sill:landing.y, leaf:door.y});
      }
      facades.userData.dispose();
      result.push({mode, count, leases, leaseMisses, oldMisses, maxLipError, maxCenterRise, maxApproachRise, named, bad:bad.slice(0,10)});
    }
    // A long falling wall must reach the ground at every bay, with horizontal plinth
    // courses. Check the actual shell vertices and compare the entire roof buffer.
    const big = plan.buildings.find(b => b.id === 'm34-1');
    const flat = cityFacades([big], 44), graded = cityFacades([big], 44, bare);
    const roof = g => g.children.find(m => m.material.name === 'city-roof').geometry.attributes.position.array;
    const a = roof(flat), b = roof(graded);
    const roofSame = a.length === b.length && a.every((v, i) => v === b[i]);
    const caps = new Set(), holes = [];
    for (const m of graded.children.filter(m => !m.name.endsWith('/detail') && !m.material.map)) {
      const p = m.geometry.attributes.position, c = m.geometry.attributes.color;
      for (let i = 0; i < p.count; i += 4) {
        if (i + 3 >= p.count) break;
        // Only the foundation has this vertex colour (linear sRGB from #928f87).
        if (Math.abs(c.getX(i) - 0.287441) > 0.001 || Math.abs(c.getZ(i) - 0.242281) > 0.001) continue;
        const top = p.getY(i+2), bottom = p.getY(i);
        if (top - bottom < 0.2) continue; // omit the coping and its top surface
        caps.add(Math.round(1000 * (top - big.baseM)));
        const walk = Math.ceil(Math.hypot(p.getX(i+1)-p.getX(i), p.getZ(i+1)-p.getZ(i)));
        for (let j = 0; j <= walk; j++) {
          const t = j / walk;
          const ground = bare(p.getX(i)*(1-t)+p.getX(i+1)*t, p.getZ(i)*(1-t)+p.getZ(i+1)*t);
          if (bottom > ground || top < ground || Math.abs(top - p.getY(i+3)) > 0.001) holes.push([i,j]);
        }
      }
    }
    // At one interior station per edge, integrate the atlas rows of the complete
    // wall stack. Each full texture repeat contains four window storeys.
    const rows = big.poly.map((p, i) => {
      const q = big.poly[(i + 1) % big.poly.length];
      const x = 0.627*p.x + 0.373*q.x, z = 0.627*p.z + 0.373*q.z;
      let total = 0;
      for (const mesh of graded.children.filter(m => m.material.name.startsWith('city-wall-'))) {
        const { position: v, uv } = mesh.geometry.attributes;
        for (let j = 0; j < v.count; j += 4) {
          const dx = v.getX(j+1) - v.getX(j), dz = v.getZ(j+1) - v.getZ(j);
          const ax = x - v.getX(j), az = z - v.getZ(j), length = Math.hypot(dx,dz);
          const along = (ax*dx + az*dz) / length;
          if (along < 0 || along > length || Math.abs(ax*dz - az*dx) > 0.001 * length) continue;
          total += 4 * (uv.getY(j+2) - uv.getY(j));
        }
      }
      return total;
    });
    flat.userData.dispose(); graded.userData.dispose();
    const plannedDoors = plan.buildings.flatMap(b => b.entrances.map(e => ({ b, e })));
    const expected = { count: plannedDoors.length,
      high: plannedDoors.filter(({ b, e }) => Math.abs(b.baseM - bare(e.at.x, e.at.z)) > 0.5).length,
      leases: plan.buildings.filter(b => b.leaseDoor).length };
    return {doors:result, expected, roofSame, rows, floors:big.floors, steps:caps.size, holes:holes.length};
  });
  for (const run of audit.doors) {
    assert.equal(run.count, audit.expected.count, 'Every planned doorway must have a rendered threshold');
    assert.equal(run.oldMisses, audit.expected.high);
    assert.equal(run.leases, audit.expected.leases);
    assert.ok(run.oldMisses > 0 && run.leases > 0);
    assert.deepEqual(run.bad, []);
    assert.ok(run.maxLipError < 0.001 && run.maxApproachRise < 0.011);
    assert.equal(run.named.length, 2);
    console.log(run.mode, run.count, 'thresholds; maximum rise over door centre', run.maxCenterRise, 'at approach:', run.maxApproachRise, run.named);
  }
  assert.ok(audit.rows.every(n => Math.abs(n - audit.floors) < 0.001), 'Window storeys missing on slope: ' + audit.rows);
  assert.ok(audit.roofSame && audit.steps > 10 && audit.holes === 0, JSON.stringify(audit));
  console.log('m34-1 roof unchanged;', audit.steps, 'plinth elevations, no daylight below the shell.');
} finally {
  await browser?.close();
  await server.close();
}
