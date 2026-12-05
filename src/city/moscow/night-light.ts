import * as THREE from 'three';
import type { Spot } from '../../car/ground.ts';
import type { Instances } from './scene-geometry.ts';
import type { District } from './district.ts';
import type { P } from './geometry.ts';
import { localSeed } from './land-use.ts';

export interface Lamp extends P {
  y: number;
  /** Unit vector along the street or park path. */
  dx: number;
  dz: number;
  kind: 'avenue' | 'street' | 'park' | 'court';
}

/** Install short lamps in grass beside longer internal paths. Their centres stay off the
 * walking/driving surface. A nearby shop, doorway or other lantern already serves that stretch. */
export function courtyardLamps(plan: District, props: Instances, sample: (x: number, z: number) => Spot,
  occupied: (p: P, radius: number, height: number) => boolean) {
  const bases: (P & { y: number })[] = [];
  const near = (a: P, b: P, radius: number) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < radius * radius;
  const doors = plan.buildings.flatMap(b => b.entrances.map(e => e.at));
  for (const link of plan.links) {
    if (link.kind !== 'drive' && link.kind !== 'foot') continue;
    if (link.blockId < 0 || plan.blocks[link.blockId].fabric === 'center') continue;
    const dx = link.b.x - link.a.x, dz = link.b.z - link.a.z;
    const length = Math.hypot(dx, dz);
    if (length < 25) continue;
    const ux = dx / length, uz = dz / length, verge = link.kind === 'drive' ? 3.45 : 1.65;
    const count = Math.ceil(length / 43);
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count;
      for (const side of [1, -1]) {
        const x = link.a.x + t * dx - side * verge * uz, z = link.a.z + t * dz + side * verge * ux;
        const p = { x, z }, spot = sample(x, z);
        if (spot.present === false || spot.material !== 'grass' || occupied(p, 1.1, spot.height)) continue;
        if (props.lamps.some(l => near(l, p, 25)) || doors.some(d => near(d, p, 8))) continue;
        const y = spot.height;
        props.add('trunk', { x, y: y + 1.93, z }, { x: 0.115, y: 3.86, z: 0.115 }, '#51585a');
        props.add('box', { x, y: y + 3.89, z }, { x: 0.43, y: 0.095, z: 0.31 }, '#626565', -Math.atan2(uz, ux));
        props.lamps.push({ x, y: y + 3.83, z, dx: ux, dz: uz, kind: 'court' });
        bases.push({ x, y, z });
        break;
      }
    }
  }
  return bases;
}

export function brightShop(kind: string, door: P, seed: number) {
  const odds = kind === 'pharmacy' || kind === 'grocery' ? 0.78 : kind === 'market' || kind === 'cafe' ? 0.46 : 0.17;
  return localSeed(Math.round(door.x * 10) + '/' + Math.round(door.z * 10), seed) / 4294967296 < odds;
}

interface Pool extends P {
  dx: number; dz: number;
  along: number; across: number;
  power: number; green: number; blue: number;
  /** The wall clips light behind a doorway. */
  out?: P;
}

function pools(plan: District, lamps: Lamp[]) {
  const list: Pool[] = lamps.map(lamp => {
    const wide = lamp.kind === 'avenue', park = lamp.kind === 'park' || lamp.kind === 'court';
    return { ...lamp, along: wide ? 26 : park ? 9 : 18, across: wide ? 15 : park ? 7 : 10,
      power: wide ? 0.93 : park ? 0.38 : 0.71, green: wide ? 0.76 : 0.67, blue: wide ? 0.48 : 0.34 };
  });
  const venues = new Map(plan.venues.map(v => [v.id, v]));
  for (const b of plan.buildings) for (const [i, door] of b.entrances.entries()) {
    const venue = venues.get(b.id + '/shop/' + i), out = door.outward;
    const shop = venue && brightShop(venue.kind, door.at, plan.seed);
    const along = shop ? Math.min(9, (venue.right - venue.left) * 0.55) : 2.8;
    list.push({ ...door.at, dx: -out.z, dz: out.x, along, across: shop ? 6.3 : 4.1,
      power: shop ? 0.55 : 0.34, green: shop ? 0.83 : 0.65, blue: shop ? 0.59 : 0.32, out });
  }
  return list;
}

// Receiver irradiance in linear RGB. A texel spans 1.5 survey metres, including the half-texel
// offset. The fourth channel records the receiving terrain elevation to separate stacked decks.
function bake(plan: District, lamps: Lamp[], ground: (x: number, z: number) => number) {
  const lights = pools(plan, lamps), step = 1.5;
  let minX = 0, minZ = 0, maxX = plan.width, maxZ = plan.height;
  for (const p of lights) {
    const r = Math.max(p.along, p.across);
    minX = Math.min(minX, p.x - r); maxX = Math.max(maxX, p.x + r);
    minZ = Math.min(minZ, p.z - r); maxZ = Math.max(maxZ, p.z + r);
  }
  minX -= step; minZ -= step;
  const w = Math.ceil((maxX - minX) / step) + 1, h = Math.ceil((maxZ - minZ) / step) + 1;
  const data = new Uint8Array(w * h * 4);
  for (const p of lights) {
    const r = Math.max(p.along, p.across), cx = (p.x - minX) / step - 0.5, cz = (p.z - minZ) / step - 0.5;
    for (let j = Math.ceil(cz - r / step); j <= cz + r / step; j++) for (let i = Math.ceil(cx - r / step); i <= cx + r / step; i++) {
      const x = (i - cx) * step, z = (j - cz) * step;
      const u = (x * p.dx + z * p.dz) / p.along, v = (z * p.dx - x * p.dz) / p.across;
      const q = u * u + v * v;
      if (q >= 1 || (p.out && x * p.out.x + z * p.out.z < -0.75)) continue;
      const value = 255 * p.power * (1 - q) ** 2 / (1 + 1.6 * q), k = (j * w + i) * 4;
      if (!data[k + 3]) data[k + 3] = THREE.MathUtils.clamp(Math.round((ground(p.x + x, p.z + z) + 16) * 4), 1, 255);
      data[k] = Math.min(255, data[k] + value);
      data[k + 1] = Math.min(255, data[k + 1] + p.green * value);
      data[k + 2] = Math.min(255, data[k + 2] + p.blue * value);
    }
  }
  const texture = new THREE.DataTexture(data, w, h);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { texture, bounds: new THREE.Vector4(minX, minZ, 1 / (w * step), 1 / (h * step)) };
}

function lenses(lamps: Lamp[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(lamps.flatMap(p => [p.x, p.y, p.z]), 3));
  const dots = new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying float strength;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * eye;
        gl_PointSize = clamp(240. / max(1., -eye.z), 2., 32.);
        strength = 1. - smoothstep(120., 390., -eye.z);
      }`,
    fragmentShader: `varying float strength;
      void main() {
        float r = length(gl_PointCoord * 2. - 1.);
        float core = 1. - smoothstep(.10,.43,r);
        gl_FragColor = vec4(mix(vec3(1.,.72,.38),vec3(1.,.96,.82),core),
          strength * (core + .27 * pow(max(1.-r,0.),2.)));
      }`,
  }));
  dots.name = 'moscow-lamp-lenses';
  return dots;
}

type GroundMaterial = THREE.MeshLambertMaterial | THREE.MeshStandardMaterial;

export function cityNight(plan: District, lamps: Lamp[], ground: (x: number, z: number) => number) {
  let atlas: ReturnType<typeof bake> | undefined;
  const group = new THREE.Group(), materials = new Set<GroundMaterial>();
  group.visible = false;
  function receive(mat: GroundMaterial, facade = false) {
    if (materials.has(mat)) return;
    materials.add(mat);
    const previous = mat.onBeforeCompile, key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + (group.visible ? (facade ? '/wall-light' : '/street-light') : '');
    mat.onBeforeCompile = function(shader, renderer) {
      previous.call(this, shader, renderer);
      if (!group.visible || !atlas) return;
      shader.uniforms.streetLight = { value: atlas.texture };
      shader.uniforms.streetBounds = { value: atlas.bounds };
      shader.vertexShader = 'varying vec3 vStreet;\nuniform vec4 streetBounds;\n' +
        shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
          vStreet = vec3((position.xz - streetBounds.xy) * streetBounds.zw, position.y);`);
      shader.fragmentShader = 'varying vec3 vStreet;\nuniform sampler2D streetLight;\n' +
        shader.fragmentShader.replace('#include <opaque_fragment>', `
          vec4 pool = texture2D(streetLight,vStreet.xy);
          float groundY = pool.a * 63.75 - 16.;
          outgoingLight += diffuseColor.rgb * pool.rgb * ${facade ? '0.82' : '1.0'} *
            (1. - smoothstep(1.0, ${facade ? '5.2' : '3.0'}, abs(vStreet.z - groundY)));
          #include <opaque_fragment>`);
    };
  }
  function set(on: boolean) {
    if (on === group.visible) return;
    if (on && !atlas) {
      atlas = bake(plan, lamps, ground);
      group.add(lenses(lamps));
    }
    group.visible = on;
    for (const mat of materials) mat.needsUpdate = true;
  }
  return { group, receive, set };
}
