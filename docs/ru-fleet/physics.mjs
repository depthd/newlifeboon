// Независимый от игры расчёт. На входе паспорт из catalog.json, без неявного водителя.
export const gravity = 9.80665;
const round = (x, places = 3) => Number(x.toFixed(places));

// Разные даты и области применимости нельзя сводить одним усреднением.
export function resolve(db, car) {
  const values = { ...car.catalog };
  const source = Object.fromEntries(Object.keys(values).map((k) => [k, 'catalog']));
  const changes = [];
  for (const id of car.layers) {
    const pack = db.packs[id];
    for (const [k, v] of Object.entries(pack.values)) {
      if (k in values && JSON.stringify(v) !== JSON.stringify(values[k]))
        changes.push({ field: k, before: values[k], from: source[k], after: v, to: id });
      values[k] = v;
      source[k] = id;
    }
  }
  return { values, source, changes };
}
export function tyre(marking) {
  const match = /^(\d{3})\/(\d{2}) R(\d{2})$/.exec(marking);
  if (!match || match.slice(1).some((n) => Number(n) === 0)) throw Error('Размер шины ' + marking);
  const [, widthMm, profilePct, rimIn] = match.map(Number);
  const sidewallMm = (widthMm * profilePct) / 100;
  const diameterMm = rimIn * 25.4 + 2 * sidewallMm;
  return {
    widthMm,
    profilePct,
    rimIn,
    sidewallMm: round(sidewallMm),
    diameterMm: round(diameterMm),
    radiusMm: round(diameterMm / 2),
    circumferenceM: round((Math.PI * diameterMm) / 1000, 5),
    nominalRevPerKm: round(1e6 / (Math.PI * diameterMm), 2),
  };
}
export function stopG(startKmh, endKmh, metres) {
  if (![startKmh, endKmh, metres].every(Number.isFinite) || !(startKmh > endKmh && endKmh >= 0 && metres > 0))
    throw Error('Неверные границы торможения');
  return round((startKmh ** 2 - endKmh ** 2) / (2 * 3.6 ** 2 * metres * gravity), 4);
}
export function trialMath(t) {
  const ans = {};
  for (const [key, value] of Object.entries(t.values)) {
    const parts = /^brake(\d+)to0M$/.exec(key);
    if (parts) ans['mean' + parts[1] + 'to0G'] = stopG(Number(parts[1]), 0, value);
  }
  const { frontN, rearN, cornerSpeedKmh, cornerRadiusM, brake100to0RangeM } = t.values;
  if (brake100to0RangeM) ans.mean100to0G = brake100to0RangeM.map((m) => stopG(100, 0, m));
  if (frontN && rearN) ans.testFrontPct = round((100 * frontN) / (frontN + rearN), 2);
  const { axleFrontKg, axleRearKg, brakeStartKmh, brakeDistanceM } = t.values;
  if (axleFrontKg && axleRearKg)
    ans.testFrontPct = round((100 * axleFrontKg) / (axleFrontKg + axleRearKg), 3);
  if (brakeDistanceM != null) ans.meanStopG = stopG(brakeStartKmh, 0, brakeDistanceM);
  if (cornerSpeedKmh && cornerRadiusM)
    ans.cornerG = round((cornerSpeedKmh / 3.6) ** 2 / (cornerRadiusM * gravity), 3);
  return ans;
}
function step(v, radius, ratio, gear, range, factor = 1) {
  const finalDrive = v.finalByGear?.[gear - 1] ?? v.finalDrive;
  const reduction = ratio * finalDrive * factor;
  return {
    gear,
    range,
    finalDrive,
    reduction: round(reduction, 5),
    kmhPer1000Rpm: round((2 * Math.PI * radius * 60) / reduction, 2),
    idealAxleNm: round(v.torqueNm * reduction, 1),
    idealForceN: round((v.torqueNm * reduction) / radius, 0),
  };
}
function frontShare(v) {
  if (v.curbFrontPct != null) return v.curbFrontPct;
  const loads = v.axleCurbKg;
  return loads ? round((100 * loads[0]) / (loads[0] + loads[1]), 4) : null;
}
// Ключи и единицы вывода соответствуют документации. Оценки никогда не заполняют паспорт.
export function derive(v) {
  const wheelFront = tyre(v.frontTyre),
    wheelRear = tyre(v.rearTyre);
  const out = {
    wheelFront,
    wheelRear,
    lengthM: v.lengthMm / 1000,
    widthM: v.widthMm / 1000,
    heightM: v.heightMm / 1000,
    wheelbaseM: v.wheelbaseMm / 1000,
    frontTrackM: v.frontTrackMm / 1000,
    rearTrackM: v.rearTrackMm / 1000,
    clearanceCatalogM: v.clearanceMm / 1000,
    overhangTotalMm: v.lengthMm - v.wheelbaseMm,
    massMarginKg: v.grossKg - v.massKg,
    kwPerTonne: round((1000 * v.powerKw) / v.massKg, 2),
    nmPerTonne: round((1000 * v.torqueNm) / v.massKg, 2),
    powerTorqueNm: round((60000 * v.powerKw) / (2 * Math.PI * v.powerRpm), 1),
    kwAtPeakTorque: round((v.torqueNm * v.torqueRpm * 2 * Math.PI) / 60000, 2),
    peakPoints: [
      ...(v.torqueAt1000Nm ? [[1000, v.torqueAt1000Nm]] : []),
      [v.torqueRpm, v.torqueNm],
      ...(v.torqueRpmEnd ? [[v.torqueRpmEnd, v.torqueNm]] : []),
    ],
    frontPct: frontShare(v),
    gearPlan: [],
    nominalRangeKm: round((100 * v.tankL) / v.mixedL100, 0),
  };
  if (v.frontOverhangMm != null) {
    out.rearEnvelopeMm = out.overhangTotalMm - v.frontOverhangMm;
    if (v.rearOverhangMm != null && out.rearEnvelopeMm !== v.rearOverhangMm)
      out.overhangGapMm = out.rearEnvelopeMm - v.rearOverhangMm;
  }
  if (v.cd && v.frontalAreaM2) out.dragAreaM2 = round(v.cd * v.frontalAreaM2, 4);
  if (v.bodyRearOverhangMm != null) out.spareProtrusionMm = out.rearEnvelopeMm - v.bodyRearOverhangMm;
  if (v.strokeMm) out.pistonSpeedMS = round((((2 * v.strokeMm) / 1000) * v.powerRpm) / 60, 2);
  const radius = (v.drive === 'Задний' ? wheelRear : wheelFront).radiusMm / 1000;
  if (v.gears && (v.finalDrive || v.finalByGear)) {
    for (const [mode, factor] of [
      ['road', v.transferHigh ?? 1],
      ['low', v.transferLow],
    ]) {
      if (factor == null) continue;
      out.gearPlan.push(...v.gears.map((ratio, n) => step(v, radius, ratio, n + 1, mode, factor)));
    }
  }
  if (v.cvtRange && v.finalDrive) {
    out.cvtLimits = v.cvtRange.map((ratio, n) => ({
      ...step(v, radius, ratio, null, 'cvt'),
      ratio,
      bound: n === 0 ? 'min' : 'max',
    }));
  }
  return out;
}
// Allen и др., SAE 2003-01-0966, уравнение 17 и таблицы 2–4.
// База, средняя колея и высота крыши в футах, вес в фунтах.
// Интерпретация единиц инерции по табл. 6 и размерности slug·ft².
export function estimate(v, db, car) {
  const base = v.wheelbaseMm / 304.8;
  const track = (v.frontTrackMm + v.rearTrackMm) / 609.6;
  const height = v.heightMm / 304.8;
  const weight = v.massKg / 0.45359237;
  const moment = (intercept, b, t, h, m) =>
    Math.round(
      10 ** intercept * base ** b * track ** t * height ** h * weight ** m * (0.45359237 * gravity * 0.3048),
    );
  const inertiaKgM2 = {
    rollX: moment(-2.1363, -0.1596, 1.9404, 0.3629, 0.9421),
    pitchY: moment(-2.0024, 1.5315, 0.2526, 0.1009, 1.0206),
    yawZ: moment(-1.7797, 1.4316, 0.3811, 0.0188, 0.98),
  };
  const out = {
    cgHeightMm: Math.round(0.39 * v.heightMm),
    inertiaKgM2,
    source: 'allen',
    caveat:
      'Высота кузова подставлена вместо измеренной высоты крыши. Статистика по разным машинам, без точности для отдельного экземпляра.',
  };
  if (v.frontOverhangBasis && v.frontOverhangMm == null) {
    const [nose, length] = v.frontOverhangBasis;
    const frontMm = 5 * Math.round((v.lengthMm * nose) / length / 5);
    out.scaledOverhangs = {
      frontMm,
      rearMm: v.lengthMm - v.wheelbaseMm - frontMm,
      basis: 'frontOverhangBasis',
      context:
        'По доле переднего свеса на чертеже. Передний округлён до 5 мм, задний получен вычитанием. Точность схемы неизвестна.',
    };
  }
  if (!db || !car) return out;
  // Справочные значения остаются в сценариях и никогда не дополняют паспорт.
  const scenarios = [];
  if (v.gears && !v.finalDrive && v.finalCandidates) {
    for (const finalDrive of v.finalCandidates) {
      scenarios.push({
        label: 'Кандидат на главную пару',
        finalDrive,
        gearPlan: derive({ ...v, finalDrive }).gearPlan,
      });
    }
  }
  for (const id of car.references) {
    const p = db.packs[id],
      ref = p.values;
    if (ref.frontCurbRangeKg && ref.rearCurbRangeKg) {
      const [f0, f1] = ref.frontCurbRangeKg,
        [r0, r1] = ref.rearCurbRangeKg;
      // В справочнике оси даны раздельно. Границы не обязаны быть достижимы одновременно.
      (out.frontBounds ??= []).push({
        pack: id,
        bodyCode: ref.bodyCode,
        minPct: Math.floor((10000 * f0) / (f0 + r1)) / 100,
        maxPct: Math.ceil((10000 * f1) / (f1 + r0)) / 100,
      });
    }
    if (frontShare(v) == null && frontShare(ref) != null && !out.relatedFront) {
      out.relatedFront = { pack: id, frontPct: frontShare(ref), context: p.context };
    }
    const sameCode = ref.gearboxCode && ref.gearboxCode === v.gearboxCode;
    if (v.gears || v.cvtRange || !ref.gears || ref.gears.length !== Number(v.transmission.split(' ').at(-1)))
      continue;
    if (v.finalDrive && !sameCode) continue;
    if (ref.finalByGear) {
      const gearPlan = derive({ ...v, gears: ref.gears, finalByGear: ref.finalByGear }).gearPlan;
      scenarios.push({ label: p.context, pack: id, finalByGear: ref.finalByGear, gearPlan });
    } else {
      const options =
        v.finalDrive || ref.finalDrive ? [v.finalDrive ?? ref.finalDrive] : ref.finalCandidates || [];
      for (const finalDrive of options) {
        scenarios.push({
          label: p.context,
          pack: id,
          finalDrive,
          gearPlan: derive({ ...v, gears: ref.gears, finalDrive }).gearPlan,
        });
      }
    }
  }
  if (scenarios.length) out.gearScenarios = scenarios;
  return out;
}
// Задача статики с явно заданной массой, координатами и продольным ускорением.
// x отсчитывается от передней оси назад, ускорение положительно при разгоне.
export function loadCase({
  massKg,
  frontPct,
  wheelbaseMm,
  cgHeightMm,
  extraKg = 0,
  extraXMm = 0,
  extraHeightMm = 0,
  accelG = 0,
}) {
  if (
    ![massKg, frontPct, wheelbaseMm, cgHeightMm, extraKg, extraXMm, extraHeightMm, accelG].every(
      Number.isFinite,
    ) ||
    !(
      massKg > 0 &&
      frontPct > 0 &&
      frontPct < 100 &&
      wheelbaseMm > 0 &&
      cgHeightMm > 0 &&
      extraKg >= 0 &&
      extraHeightMm >= 0
    )
  )
    throw Error('Укажите положительную массу, базу, высоту и долю передней оси от 0 до 100%.');
  const total = massKg + extraKg;
  const x = (massKg * (1 - frontPct / 100) * wheelbaseMm + extraKg * extraXMm) / total;
  const z = (massKg * cgHeightMm + extraKg * extraHeightMm) / total;
  const front = total * (1 - x / wheelbaseMm);
  const transfer = (total * accelG * z) / wheelbaseMm;
  return {
    totalKg: total,
    cgFromFrontMm: round(x, 1),
    combinedHeightMm: round(z, 1),
    staticFrontKg: round(front, 1),
    staticRearKg: round(total - front, 1),
    staticFrontPct: round((front / total) * 100, 2),
    transferN: round(transfer * gravity, 1),
    frontN: round((front - transfer) * gravity, 1),
    rearN: round((total - front + transfer) * gravity, 1),
    contact: front - transfer > 0 && total - front + transfer > 0,
  };
}
export function tyreTestsFor(db, size) {
  return [db.tyreTest, ...(db.otherTyreTests || [])].filter((t) => t.size === size);
}
export function exportCar(db, car) {
  const { values, source, changes } = resolve(db, car);
  const packs = Object.fromEntries([...car.layers, ...car.references].map((id) => [id, db.packs[id]]));
  const tests = car.trials.map((id) => ({ id, ...db.trials[id], derived: trialMath(db.trials[id]) }));
  const refs = new Set([...Object.values(packs), ...tests].map((t) => t.source));
  refs.add('allen');
  const tyreTests = tyreTestsFor(db, values.frontTyre);
  for (const t of tyreTests) refs.add(t.source);
  refs.add(db.models[car.family].statSource);
  for (const r of db.models[car.family].regional || []) refs.add(r.source);
  const descriptions = Object.fromEntries([...refs].map((id) => [id, db.sources[id]]));
  return {
    schemaVersion: db.schemaVersion,
    asOf: db.asOf,
    market: db.market,
    model: db.models[car.family],
    car,
    values,
    source,
    changes,
    packs,
    tests,
    tyreTests,
    derived: derive(values),
    estimates: estimate(values, db, car),
    fields: db.fields,
    trialFields: db.trialFields,
    sources: descriptions,
  };
}
