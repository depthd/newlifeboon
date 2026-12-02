// Node 24. Re-run: node tools/niva-suspension.mjs --out build/niva-suspension [--baseline ../niva-reference]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
const {values} = parseArgs({options:{out:{type:'string',default:'build/niva-suspension'},baseline:{type:'string'}}});
const out=resolve(values.out);
mkdirSync(out,{recursive:true});
const g=9.80665;
const flat={height:0,nx:0,ny:1,nz:0,material:'asphalt'};
const neutral={throttle:0,brake:0,handbrake:false,steer:0,assist:false,autoReverse:false,neutral:true};
const rates=[300,600,1200];
const scenarios=['right-bump-25','right-bump-40','lost-right-rear','diagonal','drop'];
const tests=[];
const table=[];
const revisions=[['current',resolve(import.meta.dirname,'..')]];
if(values.baseline) revisions.push(['baseline',resolve(values.baseline)]);
for (const [label,root] of revisions) {
 const {createCar,step,wheelFrame}=await import(pathToFileURL(join(root,'src/car/car.ts')));
 const {NIVA:p}=await import(pathToFileURL(join(root,'src/car/passport.ts')));
 for(const hz of rates) for(const name of scenarios) {
  const dt=1/hz, car=createCar(p,0,0,0);
  for(let n=0;n<2*hz;n++) step(car,p,p.шина,()=>flat,neutral,dt);
  const staticHeave=car.y, rests=car.wheels.map(w=>w.travel), staticLoad=car.wheels.map(w=>w.load);
  const speed=name.startsWith('right-bump')?(name.endsWith('25')?25:40)/3.6:0;
  car.vx=speed;
  for(const w of car.wheels)w.spin=speed/w.radius;
  let time=0;
  const road=(x,z)=>{
   if(name.startsWith('right-bump')&&z>0&&x>4&&x<5.2){
    const u=(x-4)/1.2;
    const h=.10*Math.sin(Math.PI*u)**2,slope=.10*Math.PI/1.2*Math.sin(2*Math.PI*u),norm=Math.hypot(1,slope);
    return {...flat,height:h,nx:-slope/norm,ny:1/norm};
   }
   if(name==='lost-right-rear'&&x<0&&z>0&&time>=.3&&time<.4)return {...flat,present:false};
   if(name==='diagonal'){
    const u=Math.min(1,Math.max(0,(time-.3)/.65),Math.max(0,(2.3-time)/.65));
    return {...flat,height:Math.sign(x*z)*.09*(1-Math.cos(Math.PI*u))/2};
   }
   if(name==='drop')return {...flat,height:time>=.3?-.15:0};
   return flat;
  };
  const duration=name==='diagonal'?4:3;
  const header=['t_s','x_m','body_y_m','body_vy_mps','body_az_mps2','pitch_deg','roll_deg',
  ...['fl','fr','rl','rr'].flatMap(id=>['travel_m','hub_y_m','load_N','contact'].map(code=>id+'_'+code))];
  const rows=[header.join(',')];
  let maxTravel=0,maxDelta=0,maxBodyAccel=0,airborneLoaded=0,falseContact=0,maxLoad=0;
  let minLoadedInHole=Infinity,lastHoleLoad=0,firstHoleTravel=null,peakRoll=0,lastDisturbance=0;
  let peakRearTilt=0,peakSpringSpread=0,minBeam=Infinity,maxBeam=0,maxTailSpeed=0,maxTailTravel=0;
  let maxContactSwitches=0, switches=[0,0,0,0], oldState=car.wheels.map(w=>w.down), impulse=0;
  let airborneSamples=0,bumpStopSeconds=0,loadedWheelsFinal=0,lastSpeed=0;
  for(let n=0;n<duration*hz;n++) {
   time=n*dt;
   const oldVy=car.vy,before=car.wheels.map(w=>w.travel);
   step(car,p,p.шина,road,neutral,dt);
   const elapsed=(n+1)*dt,frames=car.wheels.map(w=>wheelFrame(car,w));
   const a=(car.vy-oldVy)/dt;
   maxBodyAccel=Math.max(maxBodyAccel,Math.abs(a));peakRoll=Math.max(peakRoll,Math.abs(car.roll)*180/Math.PI);
   maxTravel=Math.max(maxTravel,...car.wheels.map(w=>w.travel));
   maxDelta=Math.max(maxDelta,...car.wheels.map((w,i)=>Math.abs(w.travel-before[i])/dt));
   maxLoad=Math.max(maxLoad,...car.wheels.map(w=>w.load));
   if(car.wheels.some(w=>w.travel>=p.suspension.travel))bumpStopSeconds+=dt;
   peakRearTilt=Math.max(peakRearTilt,Math.abs(car.wheels[2].axleTilt)*180/Math.PI);
   peakSpringSpread=Math.max(peakSpringSpread,Math.abs(car.wheels[2].travel-car.wheels[3].travel));
   const beam=Math.hypot(...['x','y','z'].map(k=>frames[3].hub[k]-frames[2].hub[k]));
   minBeam=Math.min(minBeam,beam);maxBeam=Math.max(maxBeam,beam);
   for(let i=0;i<4;i++) {
    const w=car.wheels[i];
    if(!w.down){airborneSamples++;if(w.load>1)airborneLoaded++;}
    if(w.down&&w.load<1)falseContact++;
    if(oldState[i]!==w.down){switches[i]++;oldState[i]=w.down;}
   }
   if(name==='lost-right-rear'&&time>=.3&&time<.4){
    firstHoleTravel??=car.wheels[3].travel;
    minLoadedInHole=Math.min(minLoadedInHole,car.wheels[3].load);lastHoleLoad=car.wheels[3].load;
   }
   if(time>.30 && (Math.abs(car.vy)>.035||car.wheels.some((w,i)=>Math.abs(w.travel-rests[i])>.007)))lastDisturbance=elapsed;
   if(time>duration-.3){maxTailSpeed=Math.max(maxTailSpeed,Math.abs(car.vy));maxTailTravel=Math.max(maxTailTravel,...car.wheels.map((w,i)=>Math.abs(w.travel-rests[i])));}
   impulse+=car.wheels.reduce((v,w)=>v+w.load,0)*dt;
   if((n+1)%(hz/100)===0) rows.push([elapsed,car.x,car.y,car.vy,a,car.pitch*180/Math.PI,car.roll*180/Math.PI,...car.wheels.flatMap((w,i)=>[w.travel,frames[i].hub.y,w.load,Number(w.down)])].map(v=>v.toFixed(7)).join(','));
   lastSpeed=car.vx;loadedWheelsFinal=car.wheels.filter(w=>w.load>100).length;
  }
  maxContactSwitches=Math.max(...switches);
  const data={label,name,hz,initialStaticTravelM:rests,staticLoadN:staticLoad,staticHeaveM:staticHeave,initialSpeedKmh:speed*3.6,finalSpeedKmh:lastSpeed*3.6,
   maxTravelM:maxTravel,peakTravelSpeedMps:maxDelta,peakBodyAccelMps2:maxBodyAccel,peakLoadN:maxLoad,airborneLoadedSamples:airborneLoaded,emptyReportedContacts:falseContact,
   maxWheelContactTransitions:maxContactSwitches,airborneSamples,firstHoleTravelM:firstHoleTravel,peakAbsRollDeg:peakRoll,peakRearTiltDeg:peakRearTilt,
   peakRearTravelDifferenceM:peakSpringSpread,minBeamM:minBeam,maxBeamM:maxBeam,lastDisturbanceS:lastDisturbance,tailVyMps:maxTailSpeed,tailMaxTravelFromStaticM:maxTailTravel,
   contactImpulseNs:impulse,bumpStopSeconds,loadedWheelsFinal};
  if(name==='lost-right-rear'){data.minHoleLoadN=minLoadedInHole;data.lastHoleLoadN=lastHoleLoad;}
  table.push(data);writeFileSync(join(out,[label,name,hz].join('-')+'.csv'),rows.join('\n')+'\n');
 }
}
const c=table.filter(r=>r.label==='current');
const check=(name,ok)=>tests.push({name,pass:!!ok});
check('finite positive contact, unweighted airborne wheels',c.every(s=>Number.isFinite(s.peakLoadN)&&s.airborneLoadedSamples===0));
check('no contact flag with zero normal reaction',c.every(s=>s.emptyReportedContacts===0));
check('continuous first wheel travel after support removal',c.filter(s=>s.name==='lost-right-rear').every(s=>s.initialStaticTravelM[3]-s.firstHoleTravelM<.008 && s.lastHoleLoadN===0));
check('rigid axle length within 0.01 mm',c.every(s=>s.maxBeamM-s.minBeamM<.00001));
check('recovers all four contacts after every disturbance',c.every(s=>s.loadedWheelsFinal===4&&s.tailVyMps<.045&&s.tailMaxTravelFromStaticM<.009));
check('moving bump rolls body and articulates rear axle',c.filter(s=>s.name.startsWith('right-bump')).every(s=>s.peakAbsRollDeg>0.6&&s.peakRearTiltDeg>1));
for(const name of scenarios){
 const a=c.filter(s=>s.name===name);
 check(name+': wheel load peak within 15% across steps',Math.max(...a.map(s=>s.peakLoadN))/Math.min(...a.map(s=>s.peakLoadN))<1.15);
}
writeFileSync(join(out,'suspension.json'),JSON.stringify({protocol:'Coasting at the specified initial speed, transmission neutral. Right bump: 0.10 m raised cosine over 1.20 m. Rear suspension gap: 0.10 s absent support beneath right rear tyre. Drop: all pads descend 0.15 m. Diagonal: opposite pads +/-0.09 m over 0.65 s. CSV at 100 Hz. Body acceleration is vertical world acceleration, gravity included in dynamics.',tests,table},null,2)+'\n');
console.table(table.filter(r=>r.hz===600).map(r=>({model:r.label,scenario:r.name,peakWheelLoad_N:Math.round(r.peakLoadN),peakTravelSpeed_mps:r.peakTravelSpeedMps.toFixed(2),peakBodyA_mps2:r.peakBodyAccelMps2.toFixed(2),emptyContacts:r.emptyReportedContacts,firstGap_mm:r.firstHoleTravelM===null?'':(r.firstHoleTravelM*1000).toFixed(1),settledBy_s:r.lastDisturbanceS.toFixed(2)})));
console.table(tests);
if(tests.some(t=>!t.pass))process.exitCode=1;
