import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve as path, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { derive, estimate, resolve, trialMath, stopG } from './physics.mjs';
const root = dirname(fileURLToPath(import.meta.url));
const read = (file) => readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/, '');
const db = JSON.parse(read('catalog.json'));
const dest = path(process.argv[2] || join(root, 'build'));
mkdirSync(dest, { recursive: true });
const save = (file, data) => writeFileSync(join(dest, file), data);
const csv = (file, rows) => {
  const cell = (x) => '"' + String(x ?? '').replaceAll('"', '""') + '"';
  save(file, '\uFEFF' + rows.map((row) => row.map(cell).join(';')).join('\r\n') + '\r\n');
};
const val = (x) =>
  typeof x === 'number'
    ? String(x).replace('.', ',')
    : typeof x === 'boolean'
      ? x
        ? 'да'
        : 'нет'
      : Array.isArray(x)
        ? x.map(val).join(' / ')
        : x;
const title = (v) => db.models[v.family].name;
const keys = Object.keys(db.fields);
const heading = ['ID', 'Модель', 'Комплектация', 'Начало', 'Окончание'];
const meta = (v) => [v.id, title(v), v.trim, v.start, v.end];
const facts = [
  [...heading, ...Object.values(db.fields).map(([, label, u]) => label + (u ? ', ' + u : '')), 'Каталог'],
];
const plans = [
  [
    'ID',
    'Ряд',
    'Передача',
    'Общее отношение',
    'км/ч на 1000 об/мин',
    'Идеальный момент на оси, Н·м',
    'Идеальная сила, Н',
  ],
];
const sources = [['ID', 'Источник', 'Тип', 'Где смотреть', 'URL']];
for (const [id, s] of Object.entries(db.sources)) sources.push([id, s.title, s.kind, s.detail, s.url]);
const provenance = [
  ['ID', 'Поле', 'Название', 'Единицы', 'Значение', 'Происхождение', 'Источник', 'Примечание'],
];
const tests = [
  [
    'ID опыта',
    'Испытание',
    'Сопоставимость',
    'Показатель',
    'Единицы',
    'Значение',
    'Источник',
    'Условия',
    'Связанные карточки',
  ],
];
const estimates = [
  [
    'ID',
    'Высота центра масс, мм',
    'Крен Ix, кг·м²',
    'Тангаж Iy, кг·м²',
    'Рыскание Iz, кг·м²',
    'Источник',
    'Метод',
    'Передний свес по чертежу, мм',
    'Задний свес по чертежу, мм',
    'Источник чертежа',
    'Передняя доля по диапазонам осей, % и блоки источников',
  ],
];
const scenarios = [['ID', 'Гипотеза', 'Блок для сверки', 'Главная пара', ...plans[0].slice(1)]];
const records = [];
for (const v of db.variants) {
  const { values, source, changes } = resolve(db, v);
  const derived = derive(values);
  records.push({ id: v.id, values, source, changes, derived, estimates: estimate(values, db, v) });
  const a = records.at(-1).estimates;
  const { rollX, pitchY, yawZ } = a.inertiaKgM2;
  estimates.push([
    v.id,
    a.cgHeightMm,
    rollX,
    pitchY,
    yawZ,
    a.source,
    a.caveat,
    a.scaledOverhangs?.frontMm,
    a.scaledOverhangs?.rearMm,
    db.packs[source.frontOverhangBasis]?.source,
    a.frontBounds
      ?.map((b) => b.bodyCode + ' ' + val(b.minPct) + '–' + val(b.maxPct) + ' (' + b.pack + ')')
      .join(' / '),
  ]);
  for (const sc of a.gearScenarios || [])
    for (const g of sc.gearPlan)
      scenarios.push([
        v.id,
        sc.label,
        sc.pack,
        val(g.finalDrive),
        g.range,
        g.gear,
        ...[g.reduction, g.kmhPer1000Rpm, g.idealAxleNm, g.idealForceN].map(val),
      ]);
  facts.push([...meta(v), ...keys.map((k) => val(values[k])), v.url]);
  const sourceTitle = [title(v), db.models[v.family].shape === 'multi' ? values.body : '', v.trim]
    .filter(Boolean)
    .join(' ');
  sources.push([v.id, sourceTitle, 'каталог', 'Дром, ' + v.start + ' — ' + v.end, v.url]);
  for (const entry of derived.gearPlan)
    plans.push([
      v.id,
      entry.range === 'road' ? 'Основной' : 'Пониженный',
      entry.gear,
      ...[entry.reduction, entry.kmhPer1000Rpm, entry.idealAxleNm, entry.idealForceN].map(val),
    ]);
  const put = (set, kind, src, note) => {
    for (const [k, x] of Object.entries(set))
      provenance.push([v.id, k, ...db.fields[k].slice(1), val(x), kind, src, note]);
  };
  put(v.catalog, 'каталог', v.id, '');
  for (const pid of [...v.layers, ...v.references]) {
    const p = db.packs[pid];
    put(p.values, v.references.includes(pid) ? 'справочно' : 'уточнение', p.source, p.context);
  }
}
for (const [id, t] of Object.entries(db.trials)) {
  const ids = db.variants
    .filter((v) => v.trials.includes(id))
    .map((v) => v.id)
    .join(', ');
  for (const [k, x] of Object.entries(t.values))
    tests.push([
      id,
      t.title,
      t.scope === 'powertrain' ? 'силовая установка' : 'другая версия',
      ...db.trialFields[k],
      val(x),
      t.source,
      t.context,
      ids,
    ]);
}
const tyres = [
  [
    'Размер',
    'Шина',
    'Поверхность',
    'Начальная скорость, км/ч',
    'Конечная скорость, км/ч',
    'Путь, м',
    'Среднее замедление, g',
    'Источник',
  ],
];
const tyreExtra = [['Размер', 'Шина', 'Испытание', 'Единицы', 'Значение', 'Источник']];
for (const tyre of [db.tyreTest, ...(db.otherTyreTests || [])]) {
  for (const [name, stops] of Object.entries(tyre.stopsM))
    stops.forEach((s, i) =>
      tyres.push([
        tyre.size,
        name,
        tyre.surfaces[i],
        tyre.speedKmh[i],
        tyre.endKmh?.[i] ?? 0,
        val(s),
        val(stopG(tyre.speedKmh[i], tyre.endKmh?.[i] ?? 0, s)),
        tyre.source,
      ]),
    );
  for (const [brand, samples] of Object.entries(tyre.extra))
    for (const [key, value] of Object.entries(samples))
      tyreExtra.push([tyre.size, brand, ...tyre.extraFields[key], val(value), tyre.source]);
}
csv('traction.csv', tyreExtra);
csv('estimates.csv', estimates);
csv('gear-scenarios.csv', scenarios);
csv('cars.csv', facts);
csv('sources.csv', sources);
csv('facts.csv', provenance);
csv('tests.csv', tests);
csv('gears.csv', plans);
csv('tyres.csv', tyres);
save(
  'fleet.json',
  JSON.stringify(
    {
      ...db,
      records,
      trialResults: Object.fromEntries(Object.entries(db.trials).map(([id, t]) => [id, trialMath(t)])),
    },
    null,
    2,
  ) + '\n',
);
const code = read('physics.mjs').replace(/^export /gm, '');
const html = read('viewer.html')
  .replace('/*__LIB__*/', () => code)
  .replace('FLEET_CATALOG', () => JSON.stringify(db).replaceAll('<', '\\u003c'));
save('fleet.html', html);
console.log(
  db.variants.length +
    ' комплектаций, ' +
    (plans.length - 1) +
    ' строк передач, ' +
    (provenance.length - 1) +
    ' значений с источниками.',
);
