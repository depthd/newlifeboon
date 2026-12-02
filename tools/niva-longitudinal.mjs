// Node 24. Use --source /path/to/checkout to repeat with the same test driver on a different revision.
import { parseArgs } from 'node:util';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
const {values}=parseArgs({options:{source:{type:'string'},json:{type:'string'},hz:{type:'string',default:'600'}}});
const root=values.source??fileURLToPath(new URL('../',import.meta.url));
const file=(path)=>pathToFileURL(resolve(root,path)).href;
const {step,createCar}=await import(file('src/car/car.ts'));
const {NIVA}=await import(file('src/car/passport.ts'));
const hz=Number(values.hz),dt=1/hz;
if(!Number.isInteger(hz)||hz<100)throw Error('hz must be an integer >=100');
const flat={height:0,nx:0,ny:1,nz:0,material:'asphalt'},sample=()=>flat;
const pedals={steer:0,throttle:0,brake:0,handbrake:false,assist:false,autoReverse:false};
const result={source:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),hz,
  road:'flat, dry asphalt, still air, 1 driver; no reaction time or rollout', vehicle:{massKg:NIVA.mass,abs:NIVA.abs},
  columns:['s','x_m','km_h','ax_m_s2','gear','rpm','pedal','engineLoad','engineTorque_Nm','shaft_rpm','clutch_Nm','brake','front_slip','rear_slip','front_pressure','rear_pressure'],measurements:{},runs:{}};
const fix=n=>Math.round(n*1e4)/1e4;
const refs={t50:4.9,t100:17.7,t400:20.4,t1000:38.8,third:10.8,fourth:14.2,fifth:30.3,cold:48.7};
const fixed=(gear)=>({...NIVA,переключение:{вверх:Infinity,вниз:0}});
function simulate(name,{passport=NIVA,start=0,gear=0,time,control,done}){
  const c=createCar(passport,0,0,0);
  for(let n=0;n<hz;n++)step(c,passport,passport.шина,sample,pedals,dt);
  c.vx=start/3.6;
  c.gear=gear;
  for(const w of c.wheels)w.spin=c.vx/w.radius;
  const shaft=()=>c.wheels.reduce((v,w)=>v+w.spin*.25,0)*passport.gears[c.gear]*passport.finalDrive*passport.transferCase.high*60/(2*Math.PI);
  c.rpm=Math.max(passport.idleRpm,shaft());
  const rows=[],marks={},shifts=[];
  let lastSpeed=start,lastX=c.x;
  for(let n=1;n<=Math.round(time*hz);n++){
    const t=(n-1)*dt,input={...pedals,...control(t)},formerGear=c.gear;
    step(c,passport,passport.шина,sample,input,dt);
    const v=c.vx*3.6,x=c.x;
    for(const k of [50,80,100,120])if(lastSpeed<k&&v>=k&&marks['v'+k]===undefined)marks['v'+k]=t+dt*(k-lastSpeed)/(v-lastSpeed);
    for(const k of [400,1000])if(lastX<k&&x>=k&&marks['x'+k]===undefined)marks['x'+k]=t+dt*(k-lastX)/(x-lastX);
    if(lastSpeed>1&&v<=1&&marks.brakeM===undefined)marks.brakeM=lastX+(x-lastX)*(lastSpeed-1)/(lastSpeed-v);
    if(c.gear!==formerGear)shifts.push({s:fix(n*dt),kmh:fix(v),from:formerGear+1,to:c.gear+1});
    if(n===1 || n%Math.max(1,Math.round(hz/20))===0){
      const w=c.wheels;
      rows.push([n*dt,x,v,(v-lastSpeed)/3.6/dt,c.gear+1,c.rpm,input.throttle,c.engineLoad,c.engineTorqueNm,shaft(),c.clutchTorqueNm??null,input.brake,
        (w[0].slip+w[1].slip)/2,(w[2].slip+w[3].slip)/2,(w[0].brakePressure+w[1].brakePressure)/2,(w[2].brakePressure+w[3].brakePressure)/2].map(n=>n===null?null:fix(n)));
    }
    lastSpeed=v;lastX=x;
    if(done?.(c,n*dt))break;
  }
  result.runs[name]={marks,shifts,rows};
  return {marks,rows,car:c};
}
function measured(key,value,reference){
  result.measurements[key]={model:fix(value),reference:reference??null,delta:reference?fix(value-reference):null};
}
const wot=simulate('full_throttle',{time:160,control:()=>({throttle:1})});
for(const [id,key] of [['v50','t50'],['v100','t100'],['x400','t400'],['x1000','t1000']])measured(key,wot.marks[id],refs[key]);
measured('terminal_kmh',wot.car.vx*3.6,142);
for(const [key,gear,from,to] of [['third',2,60,100],['fourth',3,60,100],['fifth',4,80,120]]){
  const {marks}=simulate(key,{passport:fixed(gear),start:from,gear,time:65,control:()=>({throttle:1}),done:c=>c.vx*3.6>=to});
  measured(key,marks['v'+to],refs[key]);
}
const decel=simulate('full_brake',{start:100,gear:3,time:15,control:()=>({brake:1}),done:c=>c.vx*3.6<.02});
measured('cold',decel.car.x,refs.cold);
simulate('pedal_steps',{time:12,control:t=>({throttle:t<1?0:t<3?.06:t<7?.22:t<10?.35:0})});
simulate('neutral_steps',{time:10,control:t=>({neutral:true,throttle:t<1?0:t<3?.06:t<6?.35:t<8?1:0})});
simulate('partial_brake',{start:80,gear:3,time:6,control:t=>({brake:t>1?.30:0})});
result.sources={brochure:'https://static.lada.ru/files/brochures/models_pdf/2021/Niva_Legend-brochures.pdf',roadTest:'https://autoreview.ru/articles/sravnitel-nye-testy/mostotrest',note:'Related LADA 4×4 Urban 1.7 road test (2020). Different tyres, mass and conditions may change results.'};
console.table(result.measurements);
if(values.json){mkdirSync(dirname(values.json),{recursive:true});writeFileSync(values.json,JSON.stringify(result));}
