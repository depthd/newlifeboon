import { forestAlbedo } from './forest-albedo.ts';
import * as T from 'three';
import { TERRAIN_SPACING, WATER_LEVEL_M, type MudField } from './mud.ts';
import { forestAtlas } from './forest-flora.ts';
import {
  plantKinds,
  seeded,
  VARIANTS,
  forestSetting,
  shadeMap,
  canopyReflection,
  type RoadsideObject,
} from './forest-setting.ts';
import type { Point } from './view-car.ts';

type EyePoint = { x: number; y: number; d: number };
const atmosphere = `
uniform vec3 eye;
vec3 haze(vec3 color, vec3 point){
  float t=1.-exp(-.009*max(0.,distance(eye,point)-13.));
  return mix(color,vec3(.62,.69,.65),min(.88,t));
}`;
function texture(canvas: HTMLCanvasElement) {
  const t = new T.CanvasTexture(canvas);
  t.colorSpace = T.NoColorSpace;
  return t;
}
let baked: Promise<T.Texture> | undefined;
function soilTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!,
    im = g.createImageData(256, 256),
    r = seeded(885);
  const octaves = [4, 8, 16, 32, 64].map((n) => ({ n, a: Float32Array.from({ length: n * n }, r) }));
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      let shade = 0,
        amplitude = 0.52;
      for (const { n, a } of octaves) {
        const u = (x * n) / 256,
          v = (y * n) / 256,
          i = u | 0,
          j = v | 0;
        let s = u - i,
          t = v - j;
        s = s * s * (3 - 2 * s);
        t = t * t * (3 - 2 * t);
        const at = (i: number, j: number) => a[(j % n) * n + (i % n)];
        shade +=
          amplitude *
          ((1 - t) * ((1 - s) * at(i, j) + s * at(i + 1, j)) +
            t * ((1 - s) * at(i, j + 1) + s * at(i + 1, j + 1)));
        amplitude *= 0.5;
      }
      const k = (y * 256 + x) * 4;
      im.data[k] = shade * 255;
      im.data[k + 1] = r() * 255;
      im.data[k + 2] = r() < 0.018 ? 225 : 60 + r() * 80;
      im.data[k + 3] = 255;
    }
  g.putImageData(im, 0, 0);
  const tex = texture(c);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  return tex;
}
const vertex = `varying vec3 wp;varying vec2 soil;varying vec2 tile;varying float fog;
uniform vec3 eye; attribute vec2 layer;
float coord(float x,float low,float high,float lo,float hi){
 if(x<low)return .08*(x-lo)/(low-lo); if(x>high)return .92+.08*(x-high)/(hi-high);
 return .08+.84*(x-low)/(high-low);
}
void main(){wp=position;soil=layer;
 tile=vec2(coord(wp.x,10.,95.,-65.,180.),1.-coord(wp.z,-38.,7.,-115.,100.));
 fog=clamp(.007*(distance(eye,wp)-13.),0.,.78);
 gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
const earth = `varying vec3 wp;varying vec2 soil;varying vec2 tile;varying float fog;
uniform sampler2D albedo;
void main(){
 vec3 n=normalize(cross(dFdx(wp),dFdy(wp)));if(n.y<0.)n=-n;
 float light=.61+.52*max(0.,dot(n,vec3(-.351,.80,-.487)));
 float cut=clamp(soil.x*4.8+.17*soil.y,0.,.80);
 vec3 c=texture2D(albedo,tile).rgb;
 c=mix(c,c*.48+vec3(.039,.025,.013),cut)*light;
 gl_FragColor=vec4(mix(c,vec3(.62,.69,.65),fog),1.);
}`;
const waterShader =
  `varying vec3 wp;uniform sampler2D probe;uniform sampler2D noiseMap;uniform sampler2D shadows;
` +
  atmosphere +
  `
void main(){
 vec2 p=wp.xz;vec3 v=normalize(eye-wp);
 float grain=texture2D(noiseMap,p*vec2(.48,2.1)).r;
 float sky=pow(1.-abs(v.y),3.);
 float canopy=texture2D(shadows,vec2((p.x+40.-v.x*5.)/202.,1.-(p.y+98.-v.z*5.)/172.)).r;
 vec3 reflected=reflect(-v,normalize(vec3((grain-.5)*.045,1.,(texture2D(noiseMap,p*1.1).r-.5)*.028)));
 vec2 direction=vec2(.5+atan(reflected.z,reflected.x)/6.2831853,asin(clamp(reflected.y,0.,1.))/1.5707963);
 vec3 refl=texture2D(probe,direction).rgb*vec3(.89,.94,.91)*(.91+.09*canopy);
 vec3 c=mix(vec3(.272,.224,.153),refl,.13+.79*sky);
 c+=(grain-.52)*.08;
 gl_FragColor=vec4(haze(c,wp),.57+.40*sky);
}`;
interface Patch {
  geom: T.BufferGeometry;
  pos: T.BufferAttribute;
  layer: T.BufferAttribute;
  i0: number;
  j0: number;
  nx: number;
  nz: number;
  rev: number;
}
interface ForestDevice {
  gl: T.WebGLRenderer;
  mounted: boolean;
  software: boolean;
}
let atlas: T.CanvasTexture | undefined, noise: T.CanvasTexture | undefined;
const views = new WeakMap<HTMLCanvasElement, ForestDevice | null>();
function device(canvas: HTMLCanvasElement) {
  if (views.has(canvas)) return views.get(canvas);
  try {
    const gl = new T.WebGLRenderer({ alpha: true, antialias: false, powerPreference: 'high-performance' });
    gl.setClearColor(0, 0);
    gl.outputColorSpace = T.LinearSRGBColorSpace;
    const mounted = canvas.parentElement?.id === 'outside' || canvas.parentElement?.id === 'cab';
    if (mounted) {
      gl.domElement.className = 'forest-layer';
      gl.domElement.setAttribute('aria-hidden', 'true');
      canvas.before(gl.domElement);
    }
    const context = gl.getContext(),
      info = context.getExtension('WEBGL_debug_renderer_info');
    const rendererName = info ? String(context.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    const result = { gl, mounted, software: /swiftshader|llvmpipe|softpipe|software/i.test(rendererName) };
    views.set(canvas, result);
    return result;
  } catch {
    views.set(canvas, null);
    return null;
  }
}
export function hideForestLayer(canvas: HTMLCanvasElement) {
  const view = views.get(canvas);
  if (view?.mounted) view.gl.domElement.hidden = true;
}

export class ForestRenderer {
  readonly setting;
  private scene = new T.Scene();
  private camera = new T.Camera();
  private eye = new T.Vector3();
  private side = new T.Vector2();
  private patches: Patch[] = [];
  private revision = -1;
  private herbs?: {
    positions: T.BufferAttribute;
    offsets: T.BufferAttribute;
    lean: T.BufferAttribute;
    plants: number[];
  };
  private shadow: T.Texture;
  private reflection?: T.CanvasTexture;
  private reflectedAtlasVersion = -1;
  private material: T.ShaderMaterial;
  constructor(private readonly field: MudField) {
    this.setting = forestSetting(field);
    const shade = shadeMap(this.setting.plants);
    this.shadow = texture(shade);
    noise ??= soilTexture();
    const uniforms = {
      eye: { value: this.eye },
      noiseMap: { value: noise },
      shadows: { value: this.shadow },
      albedo: { value: this.shadow as T.Texture },
    };
    this.material = new T.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: earth,
      uniforms,
      side: T.DoubleSide,
    });
    baked ??= forestAlbedo(this.field, shade).then((c) => {
      const t = texture(c);
      t.anisotropy = 2;
      return t;
    });
    void baked.then((t) => {
      uniforms.albedo.value = t;
    });
    this.ground();
    const pool = field.waterBounds;
    if (pool) {
      this.reflection = new T.CanvasTexture(document.createElement('canvas'));
      this.reflection.wrapS = T.RepeatWrapping;
      const geom = new T.PlaneGeometry(pool.xMax - pool.xMin, pool.zMax - pool.zMin);
      geom.rotateX(-Math.PI / 2);
      geom.translate((pool.xMin + pool.xMax) / 2, WATER_LEVEL_M - 0.00015, (pool.zMin + pool.zMax) / 2);
      const water = new T.Mesh(
        geom,
        new T.ShaderMaterial({
          uniforms: { ...uniforms, probe: { value: this.reflection } },
          vertexShader:
            'varying vec3 wp;void main(){wp=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
          fragmentShader: waterShader,
          transparent: true,
          depthWrite: false,
          side: T.DoubleSide,
        }),
      );
      this.scene.add(water);
    }
    this.vegetation();
    this.roadside();
  }

  private ground() {
    const grid = this.field.forestGrid!;
    const mesh = (positions: number[], layers: number[], idx: number[]) => {
      const g = new T.BufferGeometry(),
        pos = new T.Float32BufferAttribute(positions, 3),
        layer = new T.Float32BufferAttribute(layers, 2);
      g.setAttribute('position', pos);
      g.setAttribute('layer', layer);
      g.setIndex(idx);
      g.computeBoundingSphere();
      if (g.boundingSphere) g.boundingSphere.radius += 0.35;
      this.scene.add(new T.Mesh(g, this.material));
      return { geom: g, pos, layer };
    };
    const indices = (idx: number[], k: number, w: number) =>
      idx.push(k, k + 1, k + w + 1, k, k + w + 1, k + w);
    for (let j = 0; j < grid.rows - 1; j += 60)
      for (let i = 0; i < grid.columns - 1; i += 60) {
        const nx = Math.min(60, grid.columns - 1 - i),
          nz = Math.min(60, grid.rows - 1 - j);
        const xyz: number[] = [],
          layer: number[] = [],
          idx: number[] = [];
        for (let v = 0; v <= nz; v++)
          for (let u = 0; u <= nx; u++) {
            const k = (v + j) * grid.columns + i + u,
              x = grid.x + (i + u) * TERRAIN_SPACING,
              z = grid.z + (v + j) * TERRAIN_SPACING;
            xyz.push(x, grid.baseline[k] - grid.depth[k], z);
            layer.push(grid.depth[k], grid.damage[k]);
            if (u < nx && v < nz) indices(idx, v * (nx + 1) + u, nx + 1);
          }
        this.patches.push({ ...mesh(xyz, layer, idx), i0: i, j0: j, nx, nz, rev: -1 });
      }
    // Outside the deformable field the forest floor follows the same sampler.
    const right = grid.x + (grid.columns - 1) * TERRAIN_SPACING,
      top = grid.z + (grid.rows - 1) * TERRAIN_SPACING;
    const apron = (x0: number, x1: number, z0: number, z1: number) => {
      const nx = Math.ceil((x1 - x0) / 1.6),
        nz = Math.ceil((z1 - z0) / 1.6);
      if (nx < 1 || nz < 1) return;
      const xyz: number[] = [],
        layer: number[] = [],
        idx: number[] = [];
      for (let j = 0; j <= nz; j++)
        for (let i = 0; i <= nx; i++) {
          const x = x0 + ((x1 - x0) * i) / nx,
            z = z0 + ((z1 - z0) * j) / nz;
          xyz.push(x, this.field.sample(x, z).height, z);
          layer.push(0, 0);
          if (i < nx && j < nz) indices(idx, j * (nx + 1) + i, nx + 1);
        }
      mesh(xyz, layer, idx);
    };
    apron(-65, grid.x, -115, 100);
    apron(right, 180, -115, 100);
    apron(grid.x, right, -115, grid.z);
    apron(grid.x, right, top, 100);
  }
  private vegetation() {
    atlas ??= texture(
      forestAtlas(() => {
        if (atlas) atlas.needsUpdate = true;
      }),
    );
    atlas.premultiplyAlpha = true;
    const pos: number[] = [],
      quad: number[] = [],
      uv: number[] = [],
      tint: number[] = [],
      idx: number[] = [];
    for (const p of this.setting.plants) {
      const k = pos.length / 3,
        ix = plantKinds.indexOf(p.kind),
        v = p.variant;
      for (const [across, up] of [
        [-0.5, 0],
        [0.5, 0],
        [0.5, 1],
        [-0.5, 1],
      ]) {
        pos.push(p.x, p.y - 0.014, p.z);
        quad.push(across * p.width, up * p.height);
        uv.push((ix + across + 0.5) / plantKinds.length, 1 - (v + 1 - up) / VARIANTS);
        tint.push(p.tint);
      }
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('offset', new T.Float32BufferAttribute(quad, 2));
    const lean = new T.Float32BufferAttribute(new Float32Array(tint.length), 1);
    g.setAttribute('lean', lean);
    this.herbs = {
      positions: g.getAttribute('position') as T.BufferAttribute,
      offsets: g.getAttribute('offset') as T.BufferAttribute,
      lean,
      plants: this.setting.plants.flatMap((p, i) =>
        p.height < 1.6 && this.field.contains(p.x, p.z) ? [i] : [],
      ),
    };
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setAttribute('tint', new T.Float32BufferAttribute(tint, 1));
    g.setIndex(idx);
    const mat = new T.ShaderMaterial({
      uniforms: {
        eye: { value: this.eye },
        side: { value: this.side },
        leaves: { value: atlas },
      },
      side: T.DoubleSide,
      vertexShader: `attribute vec2 offset;
      attribute float tint,lean;
      uniform vec2 side;
      uniform vec3 eye;
      varying vec2 tex;
      varying float shade,fog;
      void main(){
        vec3 wp=position+vec3(side.x*offset.x,offset.y,side.y*offset.x)+vec3(lean,0.,lean*.23);
        tex=uv; shade=tint;
        fog=min(.88,1.-exp(-.009*max(0.,distance(eye,wp)-13.)));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(wp,1.);
      }`,
      fragmentShader: `uniform sampler2D leaves;
      varying vec2 tex;
      varying float shade,fog;
      void main(){
        vec4 c=texture2D(leaves,tex);
        if(c.a<.31)discard;
        gl_FragColor=vec4(mix(c.rgb*(shade/c.a),vec3(.62,.69,.65),fog),1.);
      }`,
    });
    const plants = new T.Mesh(g, mat);
    plants.frustumCulled = false;
    this.scene.add(plants);
  }

  private roadside() {
    const pieces: T.BufferGeometry[] = [],
      cols: number[] = [],
      positions: number[] = [];
    const rng = seeded(271);
    const part = (geom: T.BufferGeometry, color: number, at: T.Vector3, align?: T.Quaternion) => {
      if (align) geom.applyQuaternion(align);
      geom.translate(at.x, at.y, at.z);
      const raw = geom.index ? geom.toNonIndexed() : geom,
        vv = raw.getAttribute('position'),
        nn = raw.getAttribute('normal');
      const r = ((color >> 16) & 255) / 255,
        g = ((color >> 8) & 255) / 255,
        b = (color & 255) / 255;
      for (let i = 0; i < vv.count; i += 3) {
        const light =
          0.67 + 0.35 * Math.max(0, nn.getY(i) * 0.83 - nn.getX(i) * 0.33 - nn.getZ(i) * 0.44) + 0.05 * rng();
        for (let j = 0; j < 3; j++) {
          positions.push(vv.getX(i + j), vv.getY(i + j), vv.getZ(i + j));
          cols.push(r * light, g * light, b * light);
        }
      }
      pieces.push(geom);
      if (raw !== geom) pieces.push(raw);
    };
    const cylinder = (a: T.Vector3, b: T.Vector3, r1: number, r2: number, col: number) => {
      const v = b.clone().sub(a);
      part(
        new T.CylinderGeometry(r2, r1, v.length(), 10),
        col,
        a.clone().lerp(b, 0.5),
        new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize()),
      );
    };
    const timber = (o: RoadsideObject) => {
      const stump = o.kind === 'stump',
        len = o.size;
      const a = new T.Vector3(o.x, o.y + (stump ? -0.03 : 0.18), o.z);
      const dx = Math.cos(o.angle) * len,
        dz = Math.sin(o.angle) * len;
      const b = stump
        ? a.clone().add(new T.Vector3(0.08, len * 1.35, 0.04))
        : new T.Vector3(o.x + dx, this.field.sample(o.x + dx, o.z + dz).height + 0.25, o.z + dz);
      const axis = b.clone().sub(a).normalize(),
        r = stump ? 0.3 : 0.2;
      cylinder(a, b, r * 1.19, r, 0x514539);
      cylinder(b, b.clone().addScaledVector(axis, 0.018), r * 0.94, r * 0.94, 0xaf8960);
      cylinder(
        b.clone().addScaledVector(axis, 0.019),
        b.clone().addScaledVector(axis, 0.02),
        r * 0.57,
        r * 0.57,
        0x987653,
      );
      for (let i = 0; i < (stump ? 7 : 4); i++) {
        const t = rng() * 6.28,
          start = a.clone().lerp(b, stump ? 0.22 : 0.18 + i * 0.18),
          spread = stump ? 0.76 : 0.38;
        const x = start.x + Math.cos(t) * spread,
          z = start.z + Math.sin(t) * spread;
        const end = new T.Vector3(
          x,
          stump ? this.field.sample(x, z).height + 0.01 : start.y + 0.1 + rng() * 0.4,
          z,
        );
        cylinder(start, end, stump ? 0.085 : 0.049, 0.012, 0x574b3a);
      }
    };
    for (const o of this.setting.objects) {
      if (o.kind !== 'stone') {
        timber(o);
        continue;
      }
      const g = new T.IcosahedronGeometry(1, 0);
      g.rotateY(o.angle);
      g.scale(o.size, o.size * 0.59, o.size * 0.79);
      part(g, rng() < 0.5 ? 0x797767 : 0x887d68, new T.Vector3(o.x, o.y + 0.07 * o.size, o.z));
    }
    for (const geom of pieces) geom.dispose();
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(cols, 3));
    this.scene.add(new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })));
  }
  // The road survey is on half-metre triangles. Collapse a block only if
  // *every* 10 cm node, including the diagonal, lies on those same planes.
  // A tyre imprint or the rough outer margin automatically restores fine faces.
  private surfaceIndices(p: Patch) {
    const idx = p.geom.index!.array;
    let count = 0;
    const w = p.nx + 1,
      h = (i: number, j: number) => p.pos.getY(j * w + i);
    const quad = (i: number, j: number, nx: number, nz: number) => {
      const a = i + j * w,
        b = a + nx,
        d = a + nz * w,
        c = d + nx;
      idx[count++] = a;
      idx[count++] = b;
      idx[count++] = c;
      idx[count++] = a;
      idx[count++] = c;
      idx[count++] = d;
    };
    for (let j = 0; j < p.nz; j += 5)
      for (let i = 0; i < p.nx; i += 5) {
        const size = Math.min(5, p.nx - i, p.nz - j),
          a = h(i, j),
          b = h(i + size, j),
          c = h(i + size, j + size),
          d = h(i, j + size);
        let coarse = size === 5;
        for (let v = 0; coarse && v <= size; v++)
          for (let u = 0; coarse && u <= size; u++) {
            const side = u >= v ? b : d;
            const y = a + (Math.max(u, v) * (side - a) + Math.min(u, v) * (c - side)) / size;
            coarse = Math.abs(y - h(i + u, j + v)) < 0.000001;
          }
        if (coarse) quad(i, j, size, size);
        else
          for (let v = j; v < Math.min(p.nz, j + 5); v++)
            for (let u = i; u < Math.min(p.nx, i + 5); u++) quad(u, v, 1, 1);
      }
    const buf = p.geom.index!;
    buf.clearUpdateRanges();
    buf.addUpdateRange(0, count);
    buf.needsUpdate = true;
    p.geom.setDrawRange(0, count);
  }
  private update() {
    if (this.revision === this.field.revision) return;
    const grid = this.field.forestGrid!;
    for (const patch of this.patches) {
      const x = grid.x + patch.i0 * TERRAIN_SPACING,
        z = grid.z + patch.j0 * TERRAIN_SPACING;
      let rev = 0;
      for (let j = Math.floor(z); j <= Math.floor(z + patch.nz * TERRAIN_SPACING); j++)
        for (let i = Math.floor(x); i <= Math.floor(x + patch.nx * TERRAIN_SPACING); i++)
          rev = Math.max(rev, this.field.revisionAt(i + 0.01, j + 0.01));
      if (rev === patch.rev) continue;
      const first = patch.rev < 0;
      patch.rev = rev;
      let heightChanged = false,
        layerChanged = false;
      for (let j = 0; j <= patch.nz; j++) {
        for (let i = 0; i <= patch.nx; i++) {
          const k = (patch.j0 + j) * grid.columns + patch.i0 + i,
            v = j * (patch.nx + 1) + i;
          const depth = Math.fround(grid.depth[k]),
            damage = Math.fround(grid.damage[k]);
          if (patch.layer.getX(v) === depth && patch.layer.getY(v) === damage) continue;
          const y = Math.fround(grid.baseline[k] - grid.depth[k]);
          if (patch.pos.getY(v) !== y) {
            patch.pos.setY(v, y);
            heightChanged = true;
          }
          patch.layer.setXY(v, depth, damage);
          layerChanged = true;
        }
      }
      if (first || heightChanged) this.surfaceIndices(patch);
      if (heightChanged) patch.pos.needsUpdate = true;
      if (layerChanged) patch.layer.needsUpdate = true;
    }
    if (this.herbs) {
      const { positions, offsets, lean, plants } = this.herbs;
      let changed = false;
      for (const i of plants) {
        const p = this.setting.plants[i];
        if (this.field.revisionAt(p.x, p.z) <= Math.max(0, this.revision)) continue;
        const bend = this.field.compressedAt(p.x, p.z),
          y = this.field.sample(p.x, p.z).height;
        for (let j = 0; j < 4; j++) {
          positions.setY(i * 4 + j, y - 0.014);
          offsets.setY(i * 4 + j, j < 2 ? 0 : p.height * (1 - 0.89 * bend));
          lean.setX(i * 4 + j, j < 2 ? 0 : 0.65 * p.height * bend);
        }
        changed = true;
      }
      if (changed) positions.needsUpdate = offsets.needsUpdate = lean.needsUpdate = true;
    }
    this.revision = this.field.revision;
  }

  draw(
    ctx: CanvasRenderingContext2D,
    cam: Point,
    yaw: number,
    project: (p: Point) => EyePoint,
    w: number,
    h: number,
    f: number,
    horizon: number,
    roll: number,
    pivot: number,
  ) {
    const view = device(ctx.canvas);
    if (!view) return false;
    const { gl, mounted } = view;
    if (atlas && this.reflection && this.reflectedAtlasVersion !== atlas.version) {
      const pool = this.field.waterBounds!;
      this.reflection.image = canopyReflection(this.setting.plants, atlas.image, {
        x: (pool.xMin + pool.xMax) / 2,
        y: WATER_LEVEL_M,
        z: (pool.zMin + pool.zMax) / 2,
      });
      this.reflection.needsUpdate = true;
      this.reflectedAtlasVersion = atlas.version;
    }
    this.update();
    this.eye.set(cam.x, cam.y, cam.z);
    this.side.set(-Math.sin(yaw), Math.cos(yaw));
    // Obtain the affine camera basis from the exact game sightline, including
    // cabin lean and look. Hand, wheel, spray and soil all share the projection.
    const origin = project({ x: 0, y: 0, z: 0 });
    const basis = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ].map(([x, y, z]) => {
      const p = project({ x, y, z });
      return { x: p.x - origin.x, y: p.y - origin.y, d: p.d - origin.d };
    });
    const cr = Math.cos(roll),
      sr = Math.sin(roll),
      near = 0.35,
      far = 220,
      dy = horizon - pivot;
    const columns = [...basis, origin].map((p, i) => [
      (2 / w) * (cr * f * p.x - sr * (f * p.y + dy * p.d)),
      (1 - (2 * pivot) / h) * p.d - (2 / h) * (sr * f * p.x + cr * (f * p.y + dy * p.d)),
      ((far + near) / (far - near)) * p.d - (i === 3 ? (2 * far * near) / (far - near) : 0),
      p.d,
    ]);
    this.camera.projectionMatrix.fromArray(columns.flat());
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    const scale = view.software ? Math.min(1, 500 / w, 330 / h) : Math.min(1, 1440 / w);
    const rw = Math.round(w * scale),
      rh = Math.round(h * scale);
    if (gl.domElement.width !== rw || gl.domElement.height !== rh) gl.setSize(rw, rh, false);
    if (mounted) {
      const sky = gl.domElement;
      sky.hidden = false;
      const horizonPct = Math.max(0, Math.min(100, (horizon / h) * 100)).toFixed(0) + '%';
      sky.style.background =
        'linear-gradient(' +
        (180 + (roll * 180) / Math.PI).toFixed(1) +
        'deg,#90a9b3 0%,#d3d9ce ' +
        horizonPct +
        ',#a8b09a 100%)';
    }
    gl.render(this.scene, this.camera);
    if (!mounted) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(gl.domElement, 0, 0, ctx.canvas.width, ctx.canvas.height);
      ctx.restore();
    }
    return true;
  }
  dispose() {
    const materials = new Set<T.Material>();
    this.scene.traverse((obj) => {
      if (obj instanceof T.Mesh) {
        obj.geometry.dispose();
        materials.add(obj.material);
      }
    });
    for (const material of materials) material.dispose();
    this.shadow.dispose();
    this.reflection?.dispose();
  }
}

let active: { field: MudField; world: ForestRenderer } | undefined;
export function forestWorld(field: MudField, canvas: HTMLCanvasElement) {
  if (!device(canvas)) return undefined;
  if (active?.field !== field) {
    active?.world.dispose();
    active = { field, world: new ForestRenderer(field) };
  }
  return active.world;
}

export function hasForestLayer(canvas: HTMLCanvasElement) {
  return !!views.get(canvas)?.mounted;
}
