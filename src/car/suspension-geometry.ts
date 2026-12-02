import type { Car, ПозаКузова, Sampler, Wheel } from './car.ts';
import { cross, dot, повернуть, type Вектор } from './contact-math.ts';
import type { Spot } from './ground.ts';
import type { Passport, SuspensionGeometry } from './passport.ts';

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const vertical = { x: 0, y: 1, z: 0 };

export function bodyPoint(pose: ПозаКузова, x: number, y: number, z: number): Вектор {
  const offset = повернуть(pose.q, { x, y, z });
  return { x: pose.x + offset.x, y: pose.y + offset.y, z: pose.z + offset.z };
}

export function suspensionHub(pose: ПозаКузова, w: Wheel, travel: number): Вектор {
  return bodyPoint(pose, w.ahead, w.крепление - w.rest + travel, w.right + w.hubShift);
}

function wheelAxle(pose: ПозаКузова, w: Wheel): Вектор {
  const cs = Math.cos(w.axleTilt);
  return повернуть(pose.q, {
    x: -Math.sin(w.steer) * cs,
    y: Math.sin(w.axleTilt),
    z: Math.cos(w.steer) * cs,
  });
}

/** The same orthonormal frame is used by the tread contact and the visible rim. */
export function wheelFrame(pose: ПозаКузова, w: Wheel) {
  const forward = повернуть(pose.q, { x: Math.cos(w.steer), y: 0, z: Math.sin(w.steer) });
  const axle = wheelAxle(pose, w);
  return { hub: suspensionHub(pose, w, w.travel), forward, up: cross(axle, forward), axle };
}

function configureWheels(car: Car, p: Passport, geometry: SuspensionGeometry, staticTravel: number) {
  const [fl, fr, rl, rr] = car.wheels;
  for (const w of [fl, fr]) {
    // Equal compression gives inward camber on both sides; positive axle angle means right end up.
    w.axleTilt =
      Math.sign(w.right) * clamp((w.travel - staticTravel) * geometry.frontCamberGain, -0.14, 0.14);
  }
  // The two independent coordinates are the height of the beam centre and axle roll.
  // Spring travel specifies the vertical projection of the beam; its true length is fixed.
  const dy = rr.travel - rl.travel;
  const sine = clamp(dy / p.trackRear, -1, 1);
  const axleTilt = Math.asin(sine);
  const inset = ((1 - Math.sqrt(1 - sine * sine)) * p.trackRear) / 2;
  rl.hubShift = inset;
  rr.hubShift = -inset;
  rl.axleTilt = rr.axleTilt = axleTilt;
}

/** Lowest point of a rounded tread along a plane normal, relative to its hub. */
function treadOffset(axis: Вектор, normal: Вектор, radius: number, crown: number): Вектор {
  const component = clamp(dot(axis, normal), -1, 1);
  const projected = Math.sqrt(Math.max(0, 1 - component * component));
  const length = projected > 1e-7 ? (radius - crown) / projected : 0;
  return {
    x: -normal.x * crown - (normal.x - component * axis.x) * length,
    y: -normal.y * crown - (normal.y - component * axis.y) * length,
    z: -normal.z * crown - (normal.z - component * axis.z) * length,
  };
}

interface Support {
  readonly spot: Spot;
  readonly offset: Вектор;
  readonly desiredTravel: number;
}

function supportAt(car: Car, w: Wheel, crown: number, sample: Sampler, bodyUp: Вектор): Support {
  const hub = suspensionHub(car, w, w.travel);
  const axle = wheelAxle(car, w);
  const at = (offset: Вектор) => {
    const spot = sample(hub.x + offset.x, hub.z + offset.z);
    const alignment = bodyUp.x * spot.nx + bodyUp.y * spot.ny + bodyUp.z * spot.nz;
    const lift =
      spot.present === false || alignment <= 0.15
        ? -Infinity
        : ((spot.height - hub.y - offset.y) * spot.ny) / alignment;
    return { spot, offset, desiredTravel: w.travel + lift };
  };
  const bottom = at(treadOffset(axle, vertical, w.radius, crown));
  if (bottom.spot.present === false || Math.abs(bottom.spot.nx) + Math.abs(bottom.spot.nz) < 1e-7)
    return bottom;
  // On a convex mound the tangency estimated at the first point may fall beyond
  // its crest. Keep the candidate that actually requires the greater hub lift.
  const n = { x: bottom.spot.nx, y: bottom.spot.ny, z: bottom.spot.nz };
  const tangent = at(treadOffset(axle, n, w.radius, crown));
  return tangent.desiredTravel > bottom.desiredTravel ? tangent : bottom;
}


interface ShoulderSupport {
  point: Вектор;
  normal: Вектор;
  force: number;
}

/** A rounded tyre can touch the bottom and a sloping wall at distinct points. */
function shoulderSupports(car: Car, wheel: Wheel, halfWidth: number, bottom: Support,
  stiffness: number, sample: Sampler): ShoulderSupport[] {
  const rim = wheelFrame(car, wheel);
  const responses: ShoulderSupport[] = [];
  const baseNormal = { x: bottom.spot.nx, y: bottom.spot.ny, z: bottom.spot.nz };
  for (const sign of [-1, 1]) {
    const zOffset = halfWidth * sign;
    const edge = sample(rim.hub.x + rim.axle.x * zOffset + bottom.offset.x,
      rim.hub.z + rim.axle.z * zOffset + bottom.offset.z);
    const normal = { x: edge.nx, y: edge.ny, z: edge.nz };
    // A continuous plane is already supported. The uphill shoulder samples
    // a new inward-facing normal when it reaches the opposite face of a rut.
    if (edge.present === false || dot(normal, rim.axle) * sign >= 0 ||
        dot(normal, baseNormal) > 0.985) continue;
    const offset = treadOffset(rim.axle, normal, wheel.radius, halfWidth);
    const point = { x: rim.hub.x + offset.x, y: rim.hub.y + offset.y, z: rim.hub.z + offset.z };
    const contact = sample(point.x, point.z);
    if (contact.present === false || contact.nx * normal.x + contact.ny * normal.y + contact.nz * normal.z < 0.985) continue;
    const penetration = (contact.height - point.y) * contact.ny;
    if (penetration > 0) responses.push({ point, normal, force: stiffness * penetration });
  }
  return responses;
}

type CornerSpring = { k: number; c: number; mass: number };

/** Integrate four unsprung masses; rigid rear axle heave and roll retain distinct inertia. */
export function stepSuspension(
  car: Car, p: Passport, geometry: SuspensionGeometry, sample: Sampler,
  maximum: number, springs: readonly CornerSpring[], dt: number,
) {
  const gravity = 9.80665;
  const up = повернуть(car.q, vertical);
  const staticTravel = springs[0].mass * gravity / springs[0].k;
  const frameSpeed = (w: Wheel) => {
    const hub = suspensionHub(car, w, w.travel);
    const rotation = cross(car.вращение, { x: hub.x-car.x, y: hub.y-car.y, z: hub.z-car.z });
    return (car.vx+rotation.x)*up.x + (car.vy+rotation.y)*up.y + (car.vz+rotation.z)*up.z;
  };
  if (!car.wheels[0].verticalMotion) {
    // At spawn the radius in the passport is the rolling radius under nominal load.
    for (let i=0;i<4;i++) {
      const w=car.wheels[i];
      const support=supportAt(car,w,(i<2?p.wheelFront:p.wheelRear).width/2,sample,up);
      w.travel=clamp(support.desiredTravel,0,maximum);
      w.verticalMotion={rate:0,carrierSpeed:frameSpeed(w),tyreCompression:0};
    }
  }
  configureWheels(car,p,geometry,staticTravel);
  const velocity = car.wheels.map(w=>{
    const v=frameSpeed(w), state=w.verticalMotion!;
    // An acceleration of the body changes relative wheel speed without changing
    // wheel momentum. Using the measured delta also accounts for pitch and roll.
    const relative=state.rate+state.carrierSpeed-v;
    state.carrierSpeed=v;
    return relative;
  });
  const wheelSpring = (i:number,travel:number,rate:number) => {
    const {k,c}=springs[i];
    // Oil damper offers more resistance on extension than on compression.
    return k*travel + c*(rate<0 ? 1.18 : 0.82)*rate;
  };
  const beamRatio=geometry.rearSpringTrack/p.trackRear;
  const outer=(1+beamRatio)/2, inner=1-outer;
  const left=car.wheels[2].travel, right=car.wheels[3].travel;
  // B maps hub motion to the inboard seats; B transpose returns their reactions.
  const lf=wheelSpring(2,outer*left+inner*right,outer*velocity[2]+inner*velocity[3]);
  const rf=wheelSpring(3,inner*left+outer*right,inner*velocity[2]+outer*velocity[3]);
  const springForces=[wheelSpring(0,car.wheels[0].travel,velocity[0]),
    wheelSpring(1,car.wheels[1].travel,velocity[1]),outer*lf+inner*rf,inner*lf+outer*rf];
  for(let i=0;i<4;i++){
    const w=car.wheels[i],spring=springs[i];
    const over=Math.max(0,w.travel-p.suspension.travel);
    springForces[i]+=8*spring.k*over + 0.45*spring.c*Math.max(0,velocity[i])*clamp(over/0.025,0,1);
    // Progressive rebound buffer in the final 12 mm of droop.
    const stop=Math.max(0,0.012-w.travel);
    springForces[i]-=9*spring.k*stop + 0.5*spring.c*Math.max(0,-velocity[i])*stop/0.012;
  }
  for(const [a,b,bar] of [[0,1,p.suspension.barFront],[2,3,p.suspension.barRear]]){
    const twist=(car.wheels[a].travel-car.wheels[b].travel)*bar/2;
    springForces[a]+=twist;
    springForces[b]-=twist;
  }
  const hubForces:number[]=[];
  const supports=car.wheels.map((w,i)=>{
    const contact=supportAt(car,w,(i<2?p.wheelFront:p.wheelRear).width/2,sample,up);
    const n={x:contact.spot.nx,y:contact.spot.ny,z:contact.spot.nz}, alignment=dot(up,n);
    const kt=geometry.rearContactStiffness;
    const nominalDeflection=(springs[i].mass+p.unsprung)*gravity/kt;
    const touches=up.y>0.2 && alignment>0.15 && Number.isFinite(contact.desiredTravel)
      && (w.down || contact.desiredTravel<maximum+0.07);
    const compression=touches?Math.max(0,(contact.desiredTravel-w.travel)*alignment+nominalDeflection):0;
    const state=w.verticalMotion!;
    // At first contact a newly sampled ledge may already overlap the tyre.
    // Its finite elastic response belongs here. Differentiating that new
    // overlap invents a velocity proportional to the simulation frequency.
    const rate=state.tyreCompression>0 ? (compression-state.tyreCompression)/dt : 0;
    // Small tyre loss (3% of critical) is bounded at initial contact by
    // the elastic reaction. A road-height discontinuity cannot act as an impulse.
    const loss=2*0.03*Math.sqrt(p.unsprung*kt)*rate;
    const elastic=kt*compression;
    const normalLoad=compression>0?Math.max(0,elastic+clamp(loss,-elastic,elastic)):0;
    w.down=normalLoad>=1;
    w.load=w.down ? normalLoad : 0;
    state.tyreCompression=compression;
    state.nominalDeflection=nominalDeflection;
    state.normal=n;
    w.groundPrev=contact.spot.height;
    const shoulder = up.y > 0.2
      ? shoulderSupports(car, w, (i < 2 ? p.wheelFront : p.wheelRear).width / 2, contact, kt, sample) : [];
    const secondarySupport = shoulder.reduce((sum, hit) => sum + hit.force * dot(hit.normal, up), 0);
    hubForces[i]=w.load*alignment + secondarySupport - springForces[i];
    return {...contact, shoulder, bodyForceY:0};
  });
  const accel=hubForces.map(f=>f/p.unsprung-gravity*up.y);
  // A uniform beam has one third of the roll inertia of the same mass at
  // its ends; the remaining wheel-end masses retain their full roll inertia.
  const angularRatio=1-2*geometry.beamMassFraction/3;
  const heave=(accel[2]+accel[3])/2, roll=(accel[3]-accel[2])/(2*angularRatio);
  accel[2]=heave-roll;
  accel[3]=heave+roll;
  const stopDelta:number[]=[];
  for(let i=0;i<4;i++){
    const w=car.wheels[i];
    const trial=velocity[i]+accel[i]*dt;
    const final=clamp(trial,-w.travel/dt,(maximum-w.travel)/dt);
    stopDelta[i]=(trial-final)/dt;
    w.verticalMotion!.rate=final;
    w.travel=clamp(w.travel+final*dt,0,maximum);
  }
  // Body receives the equal and opposite hard-stop impulse; the coupled
  // mass matrix includes both ends of a live axle.
  const stopHeave=(stopDelta[2]+stopDelta[3])/2, stopRoll=(stopDelta[3]-stopDelta[2])*angularRatio/2;
  stopDelta[2]=stopHeave-stopRoll;
  stopDelta[3]=stopHeave+stopRoll;
  for(let i=0;i<4;i++) supports[i].bodyForceY=(springForces[i]+p.unsprung*stopDelta[i])*up.y;
  configureWheels(car,p,geometry,staticTravel);
  return supports;
}
