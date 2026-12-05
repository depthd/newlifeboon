// CHROMIUM_PATH=/usr/bin/chromium node tools/moscow-parked-review.mjs output-directory
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
const out = resolve(process.argv[2] ?? '/tmp/parked-review'), root=resolve('.');
await mkdir(out,{recursive:true});
function swap(code, marker, replacement) {
  assert.equal(code.split(marker).length,2,marker);
  return code.replace(marker,replacement);
}
const probe = {
  name:'parked-review',enforce:'pre',transform(code,id) {
    if (id===root+'/src/city/moscow/view.ts') return swap(code,'function draw() {',`
      window.measureParkingBuffers=async()=>{
        const {parkedCarScene}=await import('./parked-car-mesh.ts');
        return [true,false].map(multi=>{
          const scene=parkedCarScene(plan.parkedCars,multi), buffers=new Set();
          let meshes=0;
          scene.group.traverse(o=>{
            if(!o.isMesh) return;
            meshes++;
            for(const a of [...Object.values(o.geometry.attributes),o.geometry.index])
              buffers.add(a.array.buffer);
          });
          const bytes=[...buffers].reduce((n,b)=>n+b.byteLength,0);
          scene.group.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.envMap?.dispose();o.material.dispose();o.dispose?.();}});
          return {multi,cars:plan.parkedCars.length,meshes,geometryBytes:bytes};
        });
      };
      window.focusParkingRow=()=>{
        if (!plan) return;
        const rows=plan.parking.map((lot,i)=>({lot,i,cars:plan.parkedCars.filter(c=>c.lot===i)}));
        const row=rows.sort((a,b)=>b.cars.length-a.cars.length)[0];
        const at=center(row.lot.aisle);
        x=at.x; z=at.z;
        const base=Math.min((canvas.clientWidth-24)/(mapExtent.maxX-mapExtent.minX),
          (canvas.clientHeight-24)/(mapExtent.maxZ-mapExtent.minZ));
        zoom=Math.min(36,9/base);
        draw();
        return {lot:row.i, cars:row.cars.length, spaces:row.lot.spaces.length,total:plan.parkedCars.length};
      };
      function draw() {`);
    if(id===root+'/src/city/moscow/native-world.ts') {
      code="import { пройти, упереть, глубинаКузова } from '../твердь.ts';\nimport { parkedModels } from './parked-cars.ts';\nimport { LOGAN } from '../../car/passport.ts';\n"+code;
      code=swap(code,'const origin = picked ?? spawnPoint(plan);',`
        const groups=plan.parking.map((lot,i)=>({lot,i,cars:plan.parkedCars.filter(c=>c.lot===i)}));
        const site = groups.filter(g=>g.cars.length>=4).sort((a,b)=>b.cars.length-a.cars.length)[0];
        let target = site.cars[Math.floor(site.cars.length/2)];
        const start = site.lot.connection.aisleAt, end = site.lot.spaces.at(-1).at;
        let path=start, walkLot=site.i, found=false, best=Infinity;
        if(params.get('review')==='walk') {
          for(const row of groups) if(row.cars.length>=3) for(const car of row.cars) {
            for(const l of plan.links) if(l.kind==='foot'||l.kind==='sidewalk') {
              const closest=project(car.at,l.a,l.b), length=dist(l.a,l.b);
              if(length<0.5 || dist(closest,car.at)>15) continue;
              for (const shift of [0,-5,5]) {
                const p=mix(l.a,l.b,Math.min(1,Math.max(0,(dist(l.a,closest)+shift)/length)));
                const d=dist(p,car.at);
                if(d<6 || d>15) continue;
                const ux=(car.at.x-p.x)/d, uz=(car.at.z-p.z)/d;
                const alignment=Math.abs(ux*Math.cos(car.heading)+uz*Math.sin(car.heading));
                const spread=row.cars.filter(c=>{
                  const dx=c.at.x-p.x, dz=c.at.z-p.z, depth=dx*ux+dz*uz, lateral=Math.abs(dx*uz-dz*ux);
                  return depth>0 && lateral>1.8 && lateral<depth*0.68;
                }).length;
                const score=0.25*Math.abs(d-10)+4*Math.abs(alignment-0.63)-1.4*Math.min(3,spread);
                if(score>=best || blocked(p,0.42) ||
                  [0.15,0.35,0.55,0.75].some(t=>blocked(mix(p,car.at,t),0.18))) continue;
                best=score; path=p; target=car; walkLot=row.i; found=true;
              }
            }
          }
        }
        const parkPose=(p,to)=>({...p,y:sample(p.x,p.z).height,yaw:Math.atan2(to.z-p.z,to.x-p.x)});
        const origin=params.get('review')==='drive'?parkPose(start,end):(picked??spawnPoint(plan));
        let maxSupportError=0, contacts=0;
        for(const c of plan.parkedCars) {
          const m=parkedModels[c.model],u=Math.cos(c.heading),v=Math.sin(c.heading);
          for(const f of [-m.wheelbase/2,m.wheelbase/2]) for(const r of [-m.track/2,m.track/2]) {
            const x=c.at.x+u*f-v*r, z=c.at.z+v*f+u*r, ground=sample(x,z,c.groundY);
            if(ground.material!=='asphalt') throw Error('Wheel outside asphalt');
            maxSupportError=Math.max(maxSupportError,Math.abs(ground.height-c.groundY-c.forwardGrade*f-c.rightGrade*r));
          }
          const space=plan.parking[c.lot].spaces[c.space];
          const sign=Math.cos(c.heading-space.headingRad)>0?1:-1, dx=u*sign,dz=v*sign;
          const state=solidAt(c.groundY), from=d=>({x:c.at.x-dx*d,z:c.at.z-dz*d});
          const a=from(m.length/2+1), b=from(m.length/2-0.35);
          const stopped=пройти(state,a.x,a.z,b.x,b.z,0.28);
          if(dist(stopped,c.at)<m.length/2+0.27) throw Error('Pedestrian penetrated car');
          const body={...from((m.length+LOGAN.length)/2-0.14),yaw:Math.atan2(dz,dx),vx:dx*2,vz:dz*2,yawRate:0};
          const size={длина:LOGAN.length,ширина:LOGAN.width};
          if(глубинаКузова(state,body,size)<0.1 || упереть(state,body,size,LOGAN.mass,LOGAN.yawInertia)<=0)
            throw Error('No Logan bumper contact');
          contacts++;
        }
        if(maxSupportError>0.028) throw Error('Poor tyre support '+maxSupportError);
        window.parkingTest={lot:params.get('review')==='walk'?walkLot:site.i,realFootpath:found,contacts,maxSupportError,cars:plan.parkedCars.length,local:groups[walkLot].cars.length,
          spaces:plan.parking[walkLot].spaces.length,seed:plan.seed,aisle:start,path,
          missingSolids:plan.parkedCars.filter(c=>!blocked(c.at,0.25,c.groundY)).length};
      `);
      return swap(code,'const walkSpawn = pedestrianStart(params);', "const walkSpawn = params.get('review')==='walk'?parkPose(path,target.at):pedestrianStart(params);");
    }
    if(id!==root+'/src/render.ts') return;
    code=swap(code,"let безКадра = new URLSearchParams(location.search).get('кадр') === 'нет';",'let безКадра = true;');
    code=swap(code,'кадр(Math.min(0.1, dt), dt);','if (!window.holdParking) кадр(Math.min(0.1, dt), dt);');
    return swap(code,'const кадр = (dt: number, elapsed: number): void => {',`
      const parkedGroup=scenery?.group.getObjectByName('city-parked-cars');
      const gl=renderer.getContext();
      window.parkingProbe={
        setup() {
          window.holdParking=true; window.__времяТравы(1);
          return {driver:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
            multi:multiDraw, batches:parkedGroup?.children.length};
        },
        transition() {
          const lineup=[...new Set(scenery.plan.parkedCars.map(c=>c.model))].sort().map((model,i)=>({
            ...scenery.plan.parkedCars.find(c=>c.model===model), at:{x:(i-1.5)*7,z:0}, groundY:0,
            heading:0.62, forwardGrade:0, rightGrade:0,paint:['#a2a4a4','#823f3e','#273749','#dcdad4'][i]
          }));
          const fixture=new THREE.Scene(); fixture.background=new THREE.Color(0x677663);
          fixture.add(new THREE.HemisphereLight(0xfffaf0,0x77836d,1.9));
          const light=new THREE.DirectionalLight(0xffffff,1.7);light.position.set(-5,9,5);fixture.add(light);
          const eye=new THREE.PerspectiveCamera(48,gl.drawingBufferWidth/gl.drawingBufferHeight,0.2,400);
          eye.position.set(0,3.8,115);eye.lookAt(0,0.8,0);
          const shots=[];
          for (const multi of [true,false]) {
            if(multi&&!multiDraw)continue;
            const candidate=parkedCarScene(lineup,multi); fixture.add(candidate.group);
            for(const distance of [0,300]) {
              candidate.update(new THREE.Vector3(0,distance,0));
              renderer.render(fixture,eye);
              const data=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
              gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,data);
              shots.push(data);
            }
            fixture.remove(candidate.group);
            candidate.group.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.envMap?.dispose();o.material.dispose();o.dispose?.();}});
          }
          function diff(a,b) {
            let covered=0,seenA=0,seenB=0,silhouette=0,delta=0,over32=0;
            for(let i=0;i<a.length;i+=4) {
              const car=k=>Math.max(...[0,1,2].map(j=>Math.abs(k[i+j]-k[j])))>3;
              const x=car(a),y=car(b); if(!x&&!y)continue;
              covered++;seenA+=Number(x);seenB+=Number(y);silhouette+=Number(x!==y);
              const d=[0,1,2].map(j=>Math.abs(a[i+j]-b[i+j]));delta+=(d[0]+d[1]+d[2])/3;
              over32+=Number(Math.max(...d)>32);
            }
            return {covered,seenA,seenB,silhouette,over32,meanRGB:delta/covered};
          }
          return {models:lineup.map(c=>c.model), distance:115,detail:diff(shots[0],shots[1]),
            fallback:shots.length===4?diff(shots[0],shots[2]):null};
        },
        step(){кадр(1/60,1/60);},
        draw(visible, photo) {
          parkedGroup.visible=visible;
          renderer.shadowMap.needsUpdate=true;
          безКадра=false;
          renderer.info.autoReset=false; renderer.info.reset();
          const t=performance.now(); кадр(0,0);
          gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
          const ms=performance.now()-t;
          безКадра=true; renderer.info.autoReset=true;
          return {ms,triangles:renderer.info.render.triangles,calls:renderer.info.render.calls,camera:camera.position.toArray(),
            rotation:camera.quaternion.toArray(), image:photo?renderer.domElement.toDataURL('image/webp',0.94).split(',')[1]:null};
        }
      };
      const кадр = (dt: number, elapsed: number): void => {`);
  }
};
const server=await createServer({root,plugins:[probe],server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'});
await server.listen();
const hardware=process.env.MOSCOW_HARDWARE==='1';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:hardware?
  ['--use-gl=angle','--use-angle=gl','--disable-software-rasterizer']:['--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
const result=[];
try {
  for(const [name,mode,seed,view] of [
    ['panel-cabin','micro',58921,'drive'],['centre-walk','center',44,'walk'],
    ['estate-walk','estate',77341,'walk'],['control-avenue','city',2354163086,'avenue'],
  ].filter(row=>!process.env.PARKING_VIEW || row[0]===process.env.PARKING_VIEW)) {
    const page=await browser.newPage({viewport:view==='avenue'?{width:608,height:360}:{width:864,height:500}});
    await page.route(/https:\/\/fonts\./,r=>r.abort());
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    page.on('console',m=>{if(m.type()==='error'&&/shader|webgl/i.test(m.text())) errors.push(m.text())});
    await page.goto(server.resolvedUrls.local[0]+'?scene=Москва&mode='+mode+'&seed='+seed+'&review='+view+'&quality=high'+
      (view==='avenue'?'&street=city-79&along=0.08&direction=1':''),{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.__ready&&window.parkingTest&&window.__moscow?.()&&window.parkingProbe,null,{timeout:240000});
    const env=await page.evaluate(()=>({...window.parkingTest,...window.parkingProbe.setup()}));
    assert.equal(env.missingSolids,0); assert.equal(env.contacts,env.cars); if(view==='walk')assert.ok(env.realFootpath); if(hardware)assert.doesNotMatch(env.driver,/swiftshader|llvmpipe/i);
    assert.equal(await page.evaluate(()=>!!window.__walker()),view==='walk');
    let meters=0;
    if(view==='avenue') {
      await page.keyboard.down('w');
      meters=await page.evaluate(()=>{const a=window.__car();let d=0;for(let i=0;i<2000&&d<95;i++){
        window.parkingProbe.step();const b=window.__car();d=Math.hypot(b.x-a.x,b.z-a.z);} return d});
      await page.keyboard.up('w');assert.ok(meters>=95);
    } else await page.evaluate(()=>{for(let i=0;i<36;i++)window.parkingProbe.step()});
    await page.evaluate(()=>window.parkingProbe.draw(true,false));
    const frames=[];
    for(const [i,on] of (view==='avenue'?[false,true,true,false,false,true,true,false]:[false,true,false,true]).entries()) {
      const {image,...frame}=await page.evaluate(({on,photo})=>window.parkingProbe.draw(on,photo),{on,photo:i<2&&view!=='avenue'});
      if(image) await writeFile(resolve(out,name+'-'+(on?'after':'before')+'.webp'),Buffer.from(image,'base64'));
      frames.push({on,...frame});
    }
    assert.deepEqual(frames[0].camera,frames[1].camera);assert.deepEqual(frames[0].rotation,frames[1].rotation);
    const transition=name==='centre-walk'?await page.evaluate(()=>window.parkingProbe.transition()):null;
    if(transition) {
      assert.equal(transition.models.length,4); assert.ok(transition.detail.seenA>50 && transition.detail.seenB>50);
      assert.ok(Math.abs(transition.detail.seenA/transition.detail.seenB-1)<0.10);
      assert.ok(transition.detail.silhouette/transition.detail.covered<0.06);
      if (transition.fallback) {
        assert.ok(transition.fallback.silhouette/transition.fallback.covered<0.02);
        assert.ok(transition.fallback.meanRGB<3);
      }
    }
    if(name==='estate-walk') {
      await page.locator('#moscow-light').selectOption('night');
      for(const on of [false,true]) {
        const f=await page.evaluate(on=>window.parkingProbe.draw(on,true),on);
        await writeFile(resolve(out,'estate-night-'+(on?'after':'before')+'.webp'),Buffer.from(f.image,'base64'));
      }
    }
    assert.deepEqual(errors,[]);
    result.push({name,mode,seed,view,env,meters,frames,transition});
    await writeFile(resolve(out,'frames.json'),JSON.stringify(result,null,2)+'\n');
    console.log(name,env,frames.map(f=>[Math.round(f.ms),f.triangles,f.calls]));await page.close();
  }
  if (!process.env.PARKING_VIEW || process.env.PARKING_VIEW==='panel-map') {
    const page=await browser.newPage({viewport:{width:1250,height:700}});
    await page.route(/https:\/\/fonts\./,r=>r.abort());
    await page.goto(server.resolvedUrls.local[0]+'moscow.html?mode=micro&seed=58921');
    const state=await page.waitForFunction(()=>window.focusParkingRow?.(),null,{timeout:120000});
    const row=await state.jsonValue(), cabin=result.find(r=>r.name==='panel-cabin')?.env;
    if (cabin) assert.deepEqual(row,{lot:cabin.lot,cars:cabin.local,spaces:cabin.spaces,total:cabin.cars});
    await page.locator('#map').screenshot({path:resolve(out,'panel-map.png')});
    await writeFile(resolve(out,'panel-map.json'),JSON.stringify(row,null,2)+'\n');
    console.log('panel-map',row);
    await page.close();
  }
  if (!process.env.PARKING_VIEW || process.env.PARKING_VIEW==='geometry') {
    const page=await browser.newPage();
    await page.route(/https:\/\/fonts\./,r=>r.abort());
    await page.goto(server.resolvedUrls.local[0]+'moscow.html?mode=city&seed=2354163086');
    await page.waitForFunction(()=>window.focusParkingRow?.(),null,{timeout:120000});
    const sizes=await page.evaluate(()=>window.measureParkingBuffers());
    await writeFile(resolve(out,'geometry.json'),JSON.stringify(sizes,null,2)+'\n');
    console.log('geometry',sizes);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
