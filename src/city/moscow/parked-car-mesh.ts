import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { carReflectionSky } from './sedan-view.ts';
import { parkedModels, type ParkedCar, type ParkedModel } from './parked-cars.ts';

type V = [number, number, number];
const dark = '#292c2d', rubber = '#242627', chrome = '#abb0ae';
const lerp = (a: V, b: V, t: number): V => a.map((v,i) => v + (b[i]-v)*t) as V;

/** One indexed, opaque shell per model and paint. Windows reflect the sky more
 * towards their upper edge. Lamps are unlit and the nose faces local +X. */
function prototype(model: ParkedModel, paint: string, near: boolean) {
  const pos: number[] = [], colors: number[] = [], gloss: number[] = [], ix: number[] = [];
  const palette = new Map<string, THREE.Color>();
  function face(points: V[], color: string | string[], towards: V) {
    const start = pos.length / 3;
    for (const [i,p] of points.entries()) {
      pos.push(...p);
      const hex = typeof color === 'string' ? color : color[i];
      let c = palette.get(hex);
      if (!c) { c = new THREE.Color(hex); palette.set(hex,c); }
      colors.push(c.r,c.g,c.b);
      gloss.push(typeof color !== 'string' ? 1.8 : hex === paint ? 0.85 : hex === chrome ? 0.4 : 0);
    }
    const [a,b,c] = points;
    const ab = b.map((v,i) => v-a[i]), ac = c.map((v,i) => v-a[i]);
    const reverse = (ab[1]*ac[2]-ab[2]*ac[1])*towards[0] + (ab[2]*ac[0]-ab[0]*ac[2])*towards[1]
      + (ab[0]*ac[1]-ab[1]*ac[0])*towards[2] < 0;
    for (let i=1; i<points.length-1; i++) {
      if (reverse) ix.push(start, start+i+1, start+i);
      else ix.push(start, start+i, start+i+1);
    }
  }
  const spec = parkedModels[model], L = spec.length, W = spec.width/2, H = spec.height, R = spec.tyre;
  const tall = model === 'crossover', longRoof = model !== 'sedan';
  const low = tall ? 0.29 : 0.22, belt = H * (tall ? 0.625 : 0.61);
  const axles = [-spec.wheelbase/2, spec.wheelbase/2];
  const stations = [-L/2, -L/2+0.12, ...axles.flatMap(x =>
    (near ? [-1,-0.87,-0.5,0,0.5,0.87,1] : [-1,0,1]).map(t => x + (R+0.045)*t)), L/2-0.15,L/2];
  function section(x: number) {
    const end = Math.pow(Math.abs(2*x/L), 5), side = W*(1-0.12*end);
    const dx = Math.min(...axles.map(a => Math.abs(x-a)));
    const opening = dx <= R+0.045 ? R + Math.sqrt(Math.max(0,(R+0.045)**2-dx**2)) : low;
    const waist = belt - end*(x>0 ? 0.14 : 0.055);
    return { x, side, bottom: Math.max(low,opening), waist, top:waist+0.045 };
  }
  const rearCab = (longRoof ? -0.446 : -0.327)*L, frontCab = 0.254*L;
  stations.push(rearCab, frontCab);
  stations.sort((a,b) => a-b);
  for (let i=0; i<stations.length-1; i++) {
    const a=section(stations[i]), b=section(stations[i+1]);
    for (const s of [-1,1]) {
      const pa:V=[a.x,a.bottom,s*a.side*0.945], pb:V=[b.x,b.bottom,s*b.side*0.945];
      const qa:V=[a.x,a.waist,s*a.side], qb:V=[b.x,b.waist,s*b.side];
      const shoulderA:V=[a.x,a.top,s*a.side*0.94], shoulderB:V=[b.x,b.top,s*b.side*0.94];
      if (near) {
        const ma:V=[a.x,Math.max(a.bottom,a.waist-0.085),s*(a.side+0.008)];
        const mb:V=[b.x,Math.max(b.bottom,b.waist-0.085),s*(b.side+0.008)];
        face([pa,pb,mb,ma],paint,[0,0,s]); face([ma,mb,qb,qa],paint,[0,0,s]);
        face([qa,qb,shoulderB,shoulderA],paint,[0,1,s]);
      } else face([pa,pb,shoulderB,shoulderA],paint,[0,0,s]);
    }
    face([[a.x,a.top,-a.side*0.94],[b.x,b.top,-b.side*0.94],[b.x,b.top,b.side*0.94],
      [a.x,a.top,a.side*0.94]],paint,[0,1,0]);
  }
  // A recessed liner catches the light behind the tyre instead of exposing the opposite street.
  if (near) for (const x of axles) for (const s of [-1,1]) {
    const z=s*(W-0.26), arch:V[]=[[x-R-0.055,low,z],[x+R+0.055,low,z]];
    for(let i=0;i<=6;i++) arch.push([x+(R+0.055)*Math.cos(i*Math.PI/6),
      R+(R+0.055)*Math.sin(i*Math.PI/6),z]);
    face(arch,'#272b2c',[0,0,s]);
  }
  face([[-L*0.47,low,-W*0.82],[L*0.47,low,-W*0.82],[L*0.47,low,W*0.82],[-L*0.47,low,W*0.82]],rubber,[0,-1,0]);
  for (const s of [-1,1]) {
    const a=section(s*L/2), z=a.side, x=a.x, fascia=s>0 ? 0.04 : 0.03;
    face([[x,low,-z*0.975],[x,low,z*0.975],[x,a.waist,z],[x,a.waist,-z]],paint,[s,0,0]);
    face([[x,a.waist,-z],[x,a.waist,z],[x,a.top,z*0.94],[x,a.top,-z*0.94]],paint,[s,0,0]);
    function fasciaPanel(y0:number,y1:number,z0:number,z1:number,color:string, level = 0.003) {
      const fx=x+s*level;
      face([[fx,y0,z0],[fx,y0,z1],[fx,y1,z1],[fx,y1,z0]],color,[s,0,0]);
    }
    fasciaPanel(low+0.045,low+0.14,-z*0.85,z*0.85,dark);
    if (s>0) fasciaPanel(a.waist-0.16,a.waist-0.04,-z*0.52,z*0.52,'#32383a');
    if(near && s<0) fasciaPanel(low+0.26,low+0.28,-z*0.64,z*0.64,'#52595b');
    if(near) fasciaPanel(low+0.15,low+0.275,-0.275,0.275,'#41474a');
    fasciaPanel(low+0.163,low+0.262,-0.25,0.25,'#d9dbcc',0.005);
    if (near) for(const n of [-0.16,-0.105,-0.05,0.02,0.065,0.14])
      fasciaPanel(low+0.19,low+0.227,n,n+0.022,'#626767',0.007);
    for (const d of [-1,1]) {
      fasciaPanel(a.waist-0.16,a.waist-fascia, d*z*0.55,d*z*0.94,s>0?'#e4e6d9':'#b13c35');
      if (near) fasciaPanel(a.waist-0.14,a.waist-0.112,d*z*0.55,d*z*0.79,s>0?'#b8c2c2':'#c8997f',0.005);
    }
  }
  // Body-coloured posts frame four separate panes. The wagon carries an extra quarter light.
  const roofRear=(longRoof ? (model==='wagon' ? -0.382 : -0.336) : -0.178)*L;
  const roofFront=(tall ? 0.095 : 0.074)*L;
  const back=section(rearCab), front=section(frontCab);
  type Quad=[V,V,V,V];
  function cabinPanel(quad:Quad, n:V, windows:number[], inset:number) {
    face(quad,paint,n);
    const [bl,br,tr,tl]=quad;
    const pt=(u:number,v:number,pad:number):V => lerp(lerp(bl,br,u),lerp(tl,tr,u),v).map((w,i)=>w+n[i]*pad) as V;
    for(let i=1;i<windows.length;i++) {
      const a=windows[i-1]+inset,b=windows[i]-inset;
      if (near) face([pt(a,0.09,0.003),pt(b,0.09,0.003),pt(b,0.92,0.003),pt(a,0.92,0.003)],dark,n);
      face([pt(a+0.009,0.13,0.007),pt(b-0.009,0.13,0.007),pt(b-0.009,0.89,0.007),pt(a+0.009,0.89,0.007)],
        ['#37494f','#405458','#93a5ac','#8498a3'],n);
    }
  }
  for(const s of [-1,1]) {
    cabinPanel([[rearCab,back.top,s*back.side*0.91],[frontCab,front.top,s*front.side*0.91],
      [roofFront,H-0.035,s*W*0.73],[roofRear,H-0.035,s*W*0.73]], [0,0,s],
      model==='wagon'?[0,0.21,0.56,1]:[0,0.49,1],0.015);
    const side=section(0).side;
    if (near) for(const x of [-0.20*L,0.045*L]) {
      face([[x-0.06,belt-0.042,s*(side+0.003)],[x+0.065,belt-0.042,s*(side+0.003)],
        [x+0.065,belt-0.018,s*(side+0.003)],[x-0.06,belt-0.018,s*(side+0.003)]],dark,[0,0,s]);
    }
    if (!near) continue;
    const mx=frontCab-0.18, my=belt+0.10;
    face([[mx-0.11,my,s*W],[mx+0.04,my,s*W],[mx+0.02,my+0.085,s*(W+0.08)],
      [mx-0.09,my+0.085,s*(W+0.08)]],paint,[0,1,s]);
  }
  for(const s of [-1,1]) {
    const base=s>0?front:back, upper=s>0?roofFront:roofRear;
    cabinPanel([[base.x,base.top,-base.side*0.91],[base.x,base.top,base.side*0.91],
      [upper,H-0.035,W*0.73],[upper,H-0.035,-W*0.73]],[s,0.45,0],[0,1],0.035);
  }
  for(const s of [-1,1]) {
    face([[roofRear,H-0.035,s*W*0.73],[roofFront,H-0.035,s*W*0.73],[roofFront,H,0],[roofRear,H,0]],paint,[0,1,0]);
  }
  for(const x of axles) for(const s of [-1,1]) {
    const outside=s*(spec.track/2+0.093), inner=outside-s*0.188;
    const wheel=(j:number,r:number,z:number):V => [x+r*Math.sin(j*Math.PI/6),R-r*Math.cos(j*Math.PI/6),z];
    if (!near) {
      // At street distance the tyre and rim have separate silhouettes, but the
      // tread, cutouts and lettering are already subpixel.
      const tyreFace:V[]=[], hubFace:V[]=[];
      for(let j=0;j<8;j++) {
        tyreFace.push(wheel(1.5*j,R,outside));
        hubFace.push(wheel(1.5*j,R*0.60,outside+s*0.006));
      }
      face(tyreFace,rubber,[0,0,s]); face(hubFace,'#92999a',[0,0,s]);
      for(const end of [-1,1]) face([wheel(3*end,R,outside),wheel(3*end,R,inner),wheel(0,R,inner),wheel(0,R,outside)],
        rubber,[end,-1,0]);
      continue;
    }
    for(let j=0;j<12;j++) {
      const edgeA=wheel(j,R,outside), edgeB=wheel(j+1,R,outside);
      face([edgeA,edgeB,wheel(j+1,R,inner),wheel(j,R,inner)],rubber,
        [Math.sin((j+0.5)*Math.PI/6),-Math.cos((j+0.5)*Math.PI/6),0]);
      const hubA=wheel(j,R*0.63,outside+s*0.005), hubB=wheel(j+1,R*0.63,outside+s*0.005);
      face([edgeA,edgeB,hubB,hubA],rubber,[0,0,s]);
      face([hubA,hubB,[x,R,outside+s*0.014]],chrome,[0,0,s]);
      if(j%2===0) {
        const z=outside+s*0.017;
        face([wheel(j+0.15,R*0.50,z),wheel(j+0.9,R*0.50,z),wheel(j+0.6,R*0.24,z)],'#525b60',[0,0,s]);
      }
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  g.setAttribute('coat',new THREE.Float32BufferAttribute(gloss,1));
  g.setIndex(ix); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}

export function parkedCarScene(cars: readonly ParkedCar[], multiDraw: boolean) {
  const group = new THREE.Group();
  group.name = 'city-parked-cars';
  const material = new THREE.MeshPhongMaterial({ vertexColors:true, specular:0x626e74, shininess:58,
    envMap:cars.length ? carReflectionSky() : null, combine:THREE.MixOperation, reflectivity:0.16 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float coat; varying float vCoat;\n' +
      shader.vertexShader.replace('#include <color_vertex>','#include <color_vertex>\nvCoat = coat;');
    shader.fragmentShader = 'varying float vCoat;\n' + shader.fragmentShader.replace(
      '#include <specularmap_fragment>','#include <specularmap_fragment>\nspecularStrength *= vCoat;');
  };
  const catalog = new Map<string, THREE.BufferGeometry[]>();
  const entries = cars.map(car => {
    const key=car.model+car.paint;
    let levels=catalog.get(key);
    if (!levels) {
      levels=[prototype(car.model,car.paint,false),prototype(car.model,car.paint,true)];
      catalog.set(key,levels);
    }
    const c=Math.cos(car.heading), s=Math.sin(car.heading);
    const forward=new THREE.Vector3(c,car.forwardGrade,s).normalize();
    const up=new THREE.Vector3(-s,car.rightGrade,c).cross(forward).normalize();
    const right=new THREE.Vector3().crossVectors(forward,up);
    const matrix=new THREE.Matrix4().makeBasis(forward,up,right).setPosition(car.at.x,car.groundY,car.at.z);
    return { levels,matrix,instance:0 };
  });
  const tiles = new Map<string, typeof entries>();
  for (const car of entries) {
    const m=car.matrix.elements, key=Math.floor(m[12]/96)+'/'+Math.floor(m[14]/96);
    const tile=tiles.get(key);
    if(tile) tile.push(car); else tiles.set(key,[car]);
  }
  function add(mesh: THREE.Mesh) {
    mesh.castShadow=mesh.receiveShadow=true;
    group.add(mesh);
  }
  let batch: THREE.BatchedMesh | undefined;
  const ids=new Map<THREE.BufferGeometry,number>();
  if (multiDraw && cars.length) {
    const shapes=[...catalog.values()].flat();
    batch=new THREE.BatchedMesh(Math.max(cars.length,shapes.length),shapes.reduce((n,g)=>n+g.attributes.position.count,0),
      shapes.reduce((n,g)=>n+g.index!.count,0),material);
    batch.sortObjects=false;
    for(const g of shapes) ids.set(g,batch.addGeometry(g));
    for (const e of entries) {
      e.instance=batch.addInstance(ids.get(e.levels[0])!);
      batch.setMatrixAt(e.instance,e.matrix);
    }
    batch.computeBoundingSphere();
    add(batch);
  }
  const point=new THREE.Vector3();
  const cells=[...tiles.values()].map(tile=>{
    const bounds=new THREE.Box3();
    for(const e of tile) bounds.expandByPoint(point.setFromMatrixPosition(e.matrix));
    bounds.expandByScalar(3);
    const meshes: THREE.Mesh[]=[];
    if (!batch) {
      for (let level=0;level<2;level++) {
        const parts=tile.map(e=>e.levels[level].clone().applyMatrix4(e.matrix));
        const geometry=mergeGeometries(parts);
        // Merged tiles contain a copy per vehicle. Pack the finished world-space
        // normals and material channels while keeping positions at survey precision.
        const normals=Int8Array.from(geometry.attributes.normal.array, n=>Math.round(n*127));
        const colors=Uint16Array.from(geometry.attributes.color.array, c=>Math.round(c*65535));
        const gloss=Uint16Array.from(geometry.attributes.coat.array, THREE.DataUtils.toHalfFloat);
        geometry.setAttribute('normal',new THREE.Int8BufferAttribute(normals,3,true));
        geometry.setAttribute('color',new THREE.Uint16BufferAttribute(colors,3,true));
        geometry.setAttribute('coat',new THREE.Float16BufferAttribute(gloss,1));
        geometry.computeBoundingSphere();
        const mesh=new THREE.Mesh(geometry,material);
        for(const g of parts) g.dispose();
        mesh.visible=level===0; add(mesh); meshes.push(mesh);
      }
    }
    const variants = batch ? tile.map(e => ({
      instance:e.instance, coarse:ids.get(e.levels[0])!, detailed:ids.get(e.levels[1])!,
    })) : [];
    return { bounds,variants,meshes,near:false };
  });
  for (const levels of catalog.values()) for (const g of levels) g.dispose();
  // Geometry, poses and the two draw ranges are already resident. On crossing a
  // neighbourhood boundary only the existing geometry IDs change.
  function update(eye: THREE.Vector3) {
    for(const cell of cells) {
      const near=cell.bounds.distanceToPoint(eye)<(cell.near?135:115);
      if(near===cell.near) continue;
      cell.near=near;
      if(batch) {
        for(const car of cell.variants) batch.setGeometryIdAt(car.instance,near ? car.detailed : car.coarse);
      } else {
        cell.meshes[0].visible=!near; cell.meshes[1].visible=near;
      }
    }
  }
  return { group,update, setDaylight(daylight:number) { material.reflectivity=0.005+0.155*daylight; } };
}
