// Запуск из любого каталога. Не требует установки игрового проекта.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import {
  resolve,
  derive,
  estimate,
  tyre,
  trialMath,
  gravity,
  loadCase,
  stopG,
  exportCar,
} from './physics.mjs';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/^\uFEFF/, '');
const db = JSON.parse(read('catalog.json'));
const verified = new Map();
const has = (obj, key) => assert(Object.hasOwn(obj, key), 'Неизвестный ключ ' + key);
const link = (url) => assert.equal(new URL(url).protocol, 'https:');
const distinct = (keys) => assert.equal(new Set(keys).size, keys.length, 'Повтор ключа');
const positive = (x) => assert(Number.isFinite(x) && x > 0, 'Нужна положительная величина');
const near = (x, y, e = 0.01) => assert(Math.abs(x - y) <= e, x + ' ≠ ' + y);
function checkFields(values, fields = db.fields) {
  for (const [k, x] of Object.entries(values)) {
    has(fields, k);
    assert(x !== null && x !== '', k);
    if (typeof x === 'number') assert(Number.isFinite(x), k);
  }
}
function checkPlan(plan) {
  for (const [i, g] of plan.entries()) {
    [g.finalDrive, g.reduction, g.kmhPer1000Rpm, g.idealAxleNm, g.idealForceN].forEach(positive);
    const prev = plan[i - 1];
    if (prev && prev.range === g.range) {
      assert(g.kmhPer1000Rpm > prev.kmhPer1000Rpm);
      assert(g.idealForceN < prev.idealForceN);
    }
  }
}
function checkCar(car) {
  has(db.models, car.family);
  link(car.url);
  assert.match(car.id, /^[a-z0-9-]+$/);
  for (const m of [car.start, car.end]) assert.match(m, /^\d{4}-(0[1-9]|1[0-2])$/);
  assert(car.start <= car.end && car.trim.length > 0);
  distinct([...car.layers, ...car.references]);
  distinct(car.trials);
  for (const id of [...car.layers, ...car.references]) has(db.packs, id);
  for (const id of car.trials) has(db.trials, id);
  checkFields(car.catalog);
  if (car.catalog.powerHp && car.catalog.powerKw)
    near(car.catalog.powerHp * 0.73549875, car.catalog.powerKw, 0.6);
  const x = exportCar(db, car);
  const v = x.values,
    d = x.derived,
    a = x.estimates;
  checkFields(v);
  for (const [k, value] of Object.entries(v)) {
    const id = x.source[k];
    if (id === 'catalog') assert.deepEqual(value, car.catalog[k]);
    else {
      assert(car.layers.includes(id));
      assert.deepEqual(value, db.packs[id].values[k]);
      has(x.sources, x.packs[id].source);
    }
  }
  for (const k of [
    'body',
    'engine',
    'drive',
    'transmission',
    'frontSusp',
    'rearSusp',
    'frontBrake',
    'rearBrake',
    'fuel',
  ])
    assert(v[k], k);
  for (const k of [
    'lengthMm',
    'widthMm',
    'heightMm',
    'wheelbaseMm',
    'frontTrackMm',
    'rearTrackMm',
    'clearanceMm',
    'massKg',
    'grossKg',
    'powerKw',
    'powerHp',
    'powerRpm',
    'torqueNm',
    'torqueRpm',
    'tankL',
    'mixedL100',
    'cc',
    'zero100S',
    'vmaxKmh',
    'pcdMm',
    'boltCount',
  ])
    positive(v[k]);
  assert(v.wheelbaseMm < v.lengthMm);
  assert(v.frontTrackMm < v.widthMm && v.rearTrackMm < v.widthMm);
  assert(v.massKg < v.grossKg);
  if (v.frontOverhangMm != null) {
    positive(v.frontOverhangMm);
    positive(d.rearEnvelopeMm);
    if (v.rearOverhangMm != null) {
      // В NCF NM04FAE у седана 935 + 2600 + 1005 = 4540 при габарите 4545.
      if (car.family === 'corolla' && db.packs[x.source.rearOverhangMm]?.source === 'corNcf') {
        assert.deepEqual(
          [v.lengthMm, v.frontOverhangMm, v.wheelbaseMm, v.rearOverhangMm],
          [4545, 935, 2600, 1005],
        );
        assert.equal(d.overhangGapMm, 5);
      } else assert.equal(v.rearOverhangMm, d.rearEnvelopeMm);
    }
    if (v.lengthWithoutSpareMm != null) {
      assert.equal(v.lengthWithoutSpareMm, v.frontOverhangMm + v.wheelbaseMm + v.bodyRearOverhangMm);
      assert.equal(d.spareProtrusionMm, v.lengthMm - v.lengthWithoutSpareMm);
    }
  }
  if (v.axleCurbKg) assert.equal(v.axleCurbKg[0] + v.axleCurbKg[1], v.massKg);
  if (v.trunkMaxL) assert(v.trunkMaxL >= v.trunkL);
  if (v.lockInnerDeg) assert(v.lockInnerDeg > v.lockOuterDeg && v.lockOuterDeg > 0);
  if (v.frontOverhangBasis) {
    const o = a.scaledOverhangs;
    assert(!v.frontOverhangMm && !d.rearEnvelopeMm);
    assert.equal(o.frontMm + o.rearMm + v.wheelbaseMm, v.lengthMm);
    near(o.frontMm, (v.lengthMm * v.frontOverhangBasis[0]) / v.frontOverhangBasis[1], 2.5);
  }
  for (const b of a.frontBounds || []) {
    assert(car.references.includes(b.pack));
    assert(b.minPct > 0 && b.minPct < b.maxPct && b.maxPct < 100);
    assert.equal(d.frontPct, null);
    const p = db.packs[b.pack].values;
    for (const f of p.frontCurbRangeKg)
      for (const r of p.rearCurbRangeKg) {
        const pct = (100 * f) / (f + r);
        assert(pct >= b.minPct && pct <= b.maxPct);
      }
  }
  for (const sample of x.tyreTests) {
    has(x.sources, sample.source);
    assert.equal(sample.size, v.frontTyre);
  }
  if (!v.axleCurbKg && !v.curbFrontPct) assert.equal(d.frontPct, null);
  if (v.gears) assert.equal(v.gears.length, Number(v.transmission.split(' ').at(-1)));
  if (v.gears && (v.finalDrive || v.finalByGear)) {
    assert.equal(d.gearPlan.length, v.gears.length * (v.transferLow ? 2 : 1));
    checkPlan(d.gearPlan);
  } else assert.equal(d.gearPlan.length, 0);
  if (v.cvtRange) {
    assert.equal(d.cvtLimits.length, 2);
    assert(d.cvtLimits[0].kmhPer1000Rpm > d.cvtLimits[1].kmhPer1000Rpm);
  }
  for (const sc of a.gearScenarios || []) {
    assert.equal(d.gearPlan.length, 0);
    checkPlan(sc.gearPlan);
    assert.equal(sc.gearPlan.length, Number(v.transmission.split(' ').at(-1)));
    if (sc.pack) assert(car.references.includes(sc.pack));
  }
  if (a.relatedFront) {
    assert(car.references.includes(a.relatedFront.pack));
    assert.equal(d.frontPct, null);
  }
  near(v.powerHp * 0.73549875, v.powerKw, 0.6);
  assert(d.powerTorqueNm <= v.torqueNm * 1.03 && d.kwAtPeakTorque <= v.powerKw * 1.03);
  for (const k of Object.keys(a.inertiaKgM2)) positive(a.inertiaKgM2[k]);
  assert(a.cgHeightMm > 0 && a.cgHeightMm < v.heightMm);
  return x;
}

distinct(db.variants.map((x) => x.id));
distinct(db.variants.map((x) => x.url));
for (const s of Object.values(db.sources)) {
  link(s.url);
  assert(s.title && s.detail && s.kind);
}
for (const m of Object.values(db.models)) {
  has(db.sources, m.statSource);
  for (const r of m.regional || []) {
    has(db.sources, r.source);
    positive(r.count);
  }
}
for (const [id, p] of Object.entries(db.packs)) {
  has(db.sources, p.source);
  assert(p.context);
  checkFields(p.values);
  assert(db.variants.some((c) => c.layers.includes(id) || c.references.includes(id)));
}
for (const [id, t] of Object.entries(db.trials)) {
  has(db.sources, t.source);
  checkFields(t.values, db.trialFields);
  assert(db.variants.some((c) => c.trials.includes(id)));
  assert(['powertrain', 'related'].includes(t.scope));
  trialMath(t);
  if (t.values.frontPairKg) {
    const { frontPairKg, rearPairKg, axleFrontKg, axleRearKg, testMassKg } = t.values;
    near(frontPairKg[0] + frontPairKg[1], axleFrontKg);
    near(rearPairKg[0] + rearPairKg[1], axleRearKg);
    near(axleFrontKg + axleRearKg, testMassKg);
    near(trialMath(t).testFrontPct, (100 * axleFrontKg) / testMassKg);
  }
  if (t.values.rpm)
    for (const k of ['torqueEuro2Nm', 'torqueEuro3Nm', 'wheelForceN']) {
      assert.equal(t.values.rpm.length, t.values[k].length);
      t.values[k].forEach(positive);
    }
}
for (const tt of [db.tyreTest, ...db.otherTyreTests]) {
  has(db.sources, tt.source);
  assert(db.variants.some((c) => resolve(db, c).values.frontTyre === tt.size));
  assert.equal(tt.surfaces.length, tt.speedKmh.length);
  if (tt.endKmh) assert.equal(tt.surfaces.length, tt.endKmh.length);
  assert.deepEqual(Object.keys(tt.extra), Object.keys(tt.stopsM));
  for (const values of Object.values(tt.extra)) {
    assert.deepEqual(Object.keys(values), Object.keys(tt.extraFields));
    Object.values(values).forEach(positive);
  }
  for (const stops of Object.values(tt.stopsM)) {
    assert.equal(tt.surfaces.length, stops.length);
    stops.forEach((s, i) => positive(stopG(tt.speedKmh[i], tt.endKmh?.[i] ?? 0, s)));
  }
}
for (const car of db.variants) {
  try {
    verified.set(car.id, checkCar(car));
  } catch (err) {
    throw Error(car.id, { cause: err });
  }
}
const card = (id) => verified.get(id);
assert.equal(card('corolla-60792').values.grossKg, 1735);
assert.equal(card('corolla-60794').estimates.frontBounds.length, 2);
assert.equal(card('corolla-60793').derived.rearEnvelopeMm, 1010);
assert.equal(card('corolla-60793').values.rearOverhangMm, 1005);
assert.equal(card('camry-77607').values.rimJ, 7);
assert.equal(card('camry-77607').values.lockInnerDeg, 38.82);
assert.equal(card('camry-77603').values.lockInnerDeg, 38.87);
assert.equal(card('camry-77603').derived.frontPct, null);
near(trialMath(db.trials.camCurb).testFrontPct, 61.65);
near(trialMath(db.trials.samaraStop1).meanStopG, stopG(37.4, 0, 10.3));
assert.equal(card('duster-93740').values.trunkMaxL, 1636);
assert.equal(card('duster-93746').derived.gearPlan[5].reduction, 2.99862);
assert.equal(card('duster-93745').values.gearboxCode, 'DP8');
assert.equal(card('polo-167363').estimates.scaledOverhangs.frontMm, 845);
assert.equal(card('polo-167363').estimates.gearScenarios[0].gearPlan[4].finalDrive, 3.227);
assert.equal(card('polo-167363').values.gears, undefined);
assert.equal(card('polo-94407').values.engine, 'CWVB');
assert.equal(card('focus-64493').values.lengthMm, 4494);
assert.equal(card('focus-64493').car.catalog.lengthMm, 4468);
assert.equal(card('focus-64493').tyreTests.length, 2);
near(card('focus-64493').derived.dragAreaM2, 0.7205, 0.0001);
assert.equal(card('2114-77740').estimates.gearScenarios.length, 2);
const early = card('logan-75560');
assert.equal(early.values.lengthMm, 4346);
assert.equal(card('logan-211379').values.lengthMm, 4359);
assert.equal(early.derived.frontPct, null); // Предельные нагрузки не описывают баланс.
assert.equal(early.derived.gearPlan[0].reduction, 16.7715);
assert.equal(early.derived.gearPlan[0].kmhPer1000Rpm, 6.99);
assert.equal(tyre('185/65 R15').diameterMm, 621.5);
assert.deepEqual(early.estimates.inertiaKgM2, { rollX: 425, pitchY: 1843, yawZ: 1944 });
assert.equal(card('rio-81170').car.catalog.rearTrackMm, 1502);
assert.equal(card('rio-81170').values.rearTrackMm, 1494);
assert.equal(card('niva-183498').derived.spareProtrusionMm, 137);
assert.equal(card('niva-183502').car.catalog.frontTyre, '225/55 R17');
assert.equal(card('niva-183502').values.frontTyre, '215/65 R16');
assert.equal(card('niva-183502').values.massWithDriverKg, card('niva-183502').values.massKg + 75);
assert.equal(card('niva-183498').derived.frontPct, null);
assert.equal(trialMath(db.trials.cheBench).testFrontPct, 51);
assert.equal(card('vesta-89397').derived.frontPct, 60);
near(card('2107-78749').derived.frontPct, 53.98);
assert.equal(card('granta-221901').derived.frontPct, null);
assert.equal(card('granta-221901').estimates.relatedFront.frontPct, 59);
assert.equal(card('jolion-488116').estimates.gearScenarios.length, 2);
assert.deepEqual(
  card('jolion-488119').estimates.gearScenarios[0].gearPlan.map((g) => g.finalDrive),
  [4.733, 3.944, 3.944, 4.733, 4.733, 3.944, 3.944],
);
const dual = card('niva-legend-312069').derived.gearPlan;
assert.equal(dual[5].range, 'low');
assert(dual[5].reduction > dual[0].reduction);
const normal = { massKg: 1000, frontPct: 60, wheelbaseMm: 2500, cgHeightMm: 500 };
const braking = loadCase({ ...normal, accelG: -0.5 });
near(braking.frontN, 700 * gravity, 0.06);
near(braking.frontN + braking.rearN, 1000 * gravity, 0.11);
near(loadCase({ ...normal, extraKg: 100, extraXMm: 2500 }).staticRearKg, 500);
assert(!loadCase({ ...normal, accelG: 4 }).contact);
near(stopG(36, 0, 5), 10 / gravity, 0.0001);
near(stopG(72, 36, 15), 10 / gravity, 0.0001);

// Убедиться, что проверка ловит искажённые данные.
for (const patch of [
  { massKg: 5000 },
  { rearTrackMm: 3000 },
  { rearTyre: '000/00 R00' },
  { powerKw: 999 },
  { wheelbaseMm: 9000 },
  { wheelbaseMm: 2600 },
  { gears: [4, 3] },
  { unknown: 1 },
]) {
  const fake = structuredClone(early.car);
  fake.layers = [];
  fake.catalog = { ...early.values, ...patch };
  assert.throws(() => checkCar(fake), JSON.stringify(patch));
}
assert.throws(() => checkCar({ ...early.car, layers: ['нет такого источника'] }));
assert.throws(() => checkCar({ ...early.car, references: [early.car.layers[0]] }));
assert.throws(() => loadCase({ ...normal, frontPct: null }));
assert.throws(() => loadCase({ ...normal, extraKg: -50 }));
assert.throws(() => stopG(0, 100, 10));
assert.throws(() => stopG(Infinity, 0, 10));
assert.throws(() => stopG(80, 0, 0));
assert.throws(() => tyre('185 R15'));
assert.equal(derive({ ...early.values, finalDrive: undefined }).gearPlan.length, 0);
assert.deepEqual(resolve(db, early.car).values, early.values);
assert.deepEqual(estimate(early.values, db, early.car), early.estimates);
const template = read('viewer.html');
const ui = template
  .split('<script>')[1]
  .split('</script>')[0]
  .replace('/*__LIB__*/', () => read('physics.mjs').replace(/^export /gm, ''))
  .replace('FLEET_CATALOG', 'archive');
// Проверяем первую отрисовку, когда каталог открыт без ссылки на конкретную машину.
const nodes = new Map(
  [...template.split('<script>')[0].matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [
    id,
    { innerHTML: '', setAttribute() {} },
  ]),
);
const context = {
  archive: db,
  document: { getElementById: (id) => nodes.get(id) },
  location: { hash: '' },
  window: { scrollTo() {} },
};
const presets = new Script(ui + '\nselections;').runInNewContext(context, { timeout: 5000 });
const welcome = nodes.get('overview');
assert.equal(welcome.hidden, false);
assert(!/undefined|NaN|Infinity|Invalid Date/.test(welcome.innerHTML));
assert.equal((welcome.innerHTML.match(/data-demo=/g) || []).length, presets.length);
for (const [, id] of welcome.innerHTML.matchAll(/data-open="([^"]+)"/g)) assert(verified.has(id), id);
distinct(presets.map(([family]) => family));
for (const [family, , id, , , ids] of presets) {
  assert.equal(db.models[family].batch, 2);
  assert(ids.length >= 2 && ids.length <= 4);
  distinct(ids);
  for (const key of [id, ...ids]) assert.equal(verified.get(key)?.car.family, family, key);
}
const cards = [...verified.values()];
const total = (test) => cards.filter(test).length;
console.log(
  'Проверено',
  cards.length,
  'карточек. Ряды',
  total((c) => c.derived.gearPlan.length),
  '· вариаторы',
  total((c) => c.derived.cvtLimits),
  '· гипотезы',
  total((c) => c.estimates.gearScenarios),
  '· свесы',
  total((c) => c.derived.rearEnvelopeMm),
  '· развесовка',
  total((c) => c.derived.frontPct != null),
);
