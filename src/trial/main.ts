import { WALL_ENTRY_THROTTLE, wallInput, wallStrategy, wetWallEntry } from './rut-manoeuvre.ts';
import { TRAIL_FINISH, TRAIL_SECONDS, TRAIL_THROTTLE, trailInput } from './forest-trail.ts';
import { type Car, type Controls, createCar, PHYSICS_STEP, step } from '../car/car.ts';
import { createDriver, type DriveLayout, type KeyboardSteering } from '../car/controls.ts';
import { LOGAN, NIVA, VIPER, type Passport } from '../car/passport.ts';
import { halfWidth, laneOffset, practiceLaneCenter, pointAt, progressAt, trackLength, trackSurface } from './course.ts';
import { type Balance, trialPassport } from './profiles.ts';
import { TrackView, resizeCanvas } from './view.ts';
import { bindRim } from './rim.ts';

import { createOffroadCar, createTowRig, LOCK_START, OFFROAD_START, stepTowRig, towEndpoints } from './offroad.ts';
import { TRAINER, SLIDE_START_KMH, slideExerciseStart, type SlideAssist } from './road-feel.ts';
import { demoHint, demoInput, demoTime, degrees, type Exercise, guide, laneDeviation, padGround, rough, sideslip } from './exercises.ts';
import { drawSuspension } from './suspension-chart.ts';
import { drawRutSection } from './rut-section.ts';
import { createTrialVehicleAudio } from '../audio/tyres/player.ts';
import { vehicleSoundFrame } from '../audio/tyres/frame.ts';
import { createMudCar, createMudField, terrainContact, terrainContacts, TERRAIN_PRESETS, type TerrainPreset, crossRutInput, MUD_START, MUD_FRESH_Z, MUD_EDGE_Z, MUD_EXIT_X, MUD_GENTLE_GAS, stepMud } from './mud.ts';
import { attachWinch, createWinch, detachWinch, frontHitch, MUD_ANCHOR, stepWinch, type Winch } from './winch.ts';

type Mode = 'stock' | 'balance' | 'assist';
type Letter = 'A' | 'B';
type Sample = { t: number; x: number; z: number; kmh: number; steer: number; wheelAngle: number; gas: number; brake: number;
  rollDeg: number; pitchDeg: number; slipDeg: number; travelMm: number[]; wheelLoadsN: number[]; wheelSlip: number[];
  diffLock: boolean; tensionN?: number; towedX?: number; towedZ?: number; poseScale: number;
  rutMaxCm?: number; wheelRutCm?: number[]; wheelCamberDeg?: number[]; rearAxleDeg?: number;
  wheelDown?: boolean[];
  wheelTerrain?: ReturnType<typeof terrainContact>[];
  wheelTerrainPatches?: ReturnType<typeof terrainContacts>[];
  winchN?: number; winchLengthM?: number; winchAttached?: boolean; lowRange?: boolean; direction?: 'forward' | 'reverse'; steeringAssist?: boolean;
};
type Run = {
  model: string;
  exercise: Exercise;
  obstacleStart?: string;
  start_z: number;
  initialRutMaxCm?: number;
  mudPedal?: string;
  trailStrategy?: string;
  wallEntry?: ReturnType<typeof wetWallEntry>;
  mudLine?: string;
  terrainPreset?: TerrainPreset;
  fordDepthM?: number;
  demonstration: boolean;
  takeover_s?: number;
  slideAid?: SlideAssist;
  mode: Mode;
  letter: string;
  balance: Balance;
  assist: boolean;
  layout: DriveLayout;
  start_m: number;
  keyboard: KeyboardSteering;
  start_kmh: number;
  samples: Sample[];
  laps: number[];
  clipped: boolean;
};
function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}
const scene = element<HTMLCanvasElement>('scene'),
  map = element<HTMLCanvasElement>('map');
const view = new TrackView(scene);
const cab = element('cab');
const windshield = element<HTMLCanvasElement>('windshield');
const insideView = new TrackView(windshield, true);
const outside = element('outside');
const rim = element('rim');
const rimFace = rim.firstElementChild as HTMLElement;
const pedalEl = element('pedal'), settingEl = element('setting'), offsetEl = element('offset');
const go = element<HTMLButtonElement>('start'),
  exportButton = element<HTMLButtonElement>('export');
const speedEl = element('speed'),
  gearEl = element('gear'),
  cabRpm = element('cab-rpm'),
  clockEl = element('simclock'),
  lapEl = element('lap'),
  steeringEl = element('steering-angle');
const speedSelect = element<HTMLSelectElement>('start-speed'),
  keyboardSelect = element<HTMLSelectElement>('keyboard-steering');
const experiments = element('experiments'),
  brief = element('brief'),
  details = element('details'),
  state = element('state');
const reveal = element<HTMLButtonElement>('reveal');
const legend = element('legend');
const choose = element<HTMLButtonElement>('choose');
const bit = () => (crypto.getRandomValues(new Uint32Array(1))[0] & 1) === 1;
function blindOrder(): { balance: boolean; assist: boolean } {
  const key = 'lifeboon-handling-order-v1';
  try {
    const saved = localStorage.getItem(key);
    if (saved && /^[01]{2}$/.test(saved)) return { balance: saved[0] === '1', assist: saved[1] === '1' };
    const fresh = { balance: bit(), assist: bit() };
    localStorage.setItem(key, Number(fresh.balance).toString() + Number(fresh.assist));
    return fresh;
  } catch {
    return { balance: bit(), assist: bit() };
  }
}
const order = blindOrder();
const choices: Record<string, Letter> = {};
const neutral: Controls = { steer: 0, throttle: 0, brake: 0, handbrake: false, assist: false };
const params = new URLSearchParams(location.search);
let driverOnly = params.get('drive') === 'driver';
let layout: DriveLayout = params.get('drive') === 'classic' ? 'classic' : 'cockpit';
const courseSelect = element<HTMLSelectElement>('exercise');
const bodySelect = element<HTMLSelectElement>('body-view');
const aidSelect = element<HTMLSelectElement>('slide-aid');
const lock = element<HTMLInputElement>('diff-lock');
const offroadStart = element<HTMLSelectElement>('offroad-start');
const mudThrottle = element<HTMLSelectElement>('mud-throttle'), mudLine = element<HTMLSelectElement>('mud-line');
const terrainPreset = element<HTMLSelectElement>('terrain-preset');
const fordDepth = element<HTMLSelectElement>('ford-depth');
const keepRuts = element<HTMLInputElement>('keep-ruts');
const requestedTerrain = TERRAIN_PRESETS.find(preset => preset === params.get('terrain'));
terrainPreset.value = requestedTerrain ?? (params.has('line') || params.has('pedal') ? 'clay' : 'forest-trail');
const trailDrive = element<HTMLSelectElement>('trail-drive');
const strategyParam = params.get('strategy');
if (strategyParam && Array.from(trailDrive.options).some(option => option.value === strategyParam)) trailDrive.value = strategyParam;
const forestTrail = () => exercise === 'mud' && terrainPreset.value === 'forest-trail';
const wallTrial = () => forestTrail() && wallStrategy(trailDrive.value);
const requestedDepth = params.get('depth');
const depthOption = Array.from(fordDepth.options).find(option => Number(option.value) === Number(requestedDepth));
if (depthOption) fordDepth.value = depthOption.value;
const crossRut = () => exercise === 'mud' && terrainPreset.value === 'clay-ruts';
const waterSelected = () => terrainPreset.value.startsWith('water-');
const inspection = element<HTMLSelectElement>('inspection'), resetSoil = element<HTMLButtonElement>('reset-soil');
const winchIn = element<HTMLButtonElement>('winch-in'), winchOff = element<HTMLButtonElement>('winch-off');
const soilReading = element('soil-reading'), axleReading = element('axle-reading');
const range = element<HTMLSelectElement>('range'), direction = element<HTMLSelectElement>('direction');
if (params.get('pedal') === 'gentle') mudThrottle.value = 'gentle';
const line = params.get('line');
if (line === 'edge' || line === 'fresh') mudLine.value = line;
const requestedCamera = params.get('camera');
if (requestedCamera === 'rear' || requestedCamera === 'front' || requestedCamera === 'soil') inspection.value = requestedCamera;
else if (params.get('exercise') === 'mud' && terrainPreset.value !== 'forest-trail' && !requestedCamera) inspection.value = 'soil';
const demo = element<HTMLButtonElement>('demo');
const audioButton = element<HTMLButtonElement>('niva-audio');
let audioPlayer: ReturnType<typeof createTrialVehicleAudio> | undefined;
let audioEnabled = false;
let audioWasRunning = false;
audioButton.onclick = async () => {
  audioButton.disabled = true;
  try {
    if (!audioEnabled) {
      audioPlayer ??= createTrialVehicleAudio();
      await audioPlayer.activate();
    } else audioPlayer?.stop();
    audioEnabled = !audioEnabled;
    audioButton.textContent = audioEnabled ? 'Выключить звук' : 'Включить звук';
    audioButton.setAttribute('aria-pressed', String(audioEnabled));
  } catch {
    audioButton.textContent = 'Повторить запуск звука';
  } finally {
    audioButton.disabled = false;
  }
};
const runHint = element('run-hint'), bodyReading = element('body-reading'), gripReading = element('grip-reading');
const models: Record<string, Passport> = { logan: LOGAN, viper: VIPER, coupe: TRAINER, niva: NIVA };
const requestedCar = params.get('car') ?? '';
let roadModel = Object.hasOwn(models, requestedCar) ? models[requestedCar] : LOGAN;
const requested = params.get('exercise');
let exercise: Exercise = requested && Object.hasOwn(guide, requested) ? requested as Exercise : params.has('car') && requestedCar !== 'niva' ? 'road' : 'mud';
courseSelect.value = exercise;
const slideAid = (): SlideAssist => aidSelect.value === 'hold' ? 'hold' : 'catch';
const roadAidAvailable = () => exercise === 'road' && mode === 'stock' && layout === 'cockpit' && model.привод === 'зад';
const poseScale = () => bodySelect.value === 'amplified' ? 2.5 : 1;
let showingDemo = false, demonstrationDone = false, displayedSteer = 0;
let rig: ReturnType<typeof createTowRig> | undefined;
let mudField: ReturnType<typeof createMudField> | undefined;
let winch: Winch | undefined;
const winchInputs = new Set<string>();
const samplesHz = 10;
const traceColors: Record<string, string> = { Серия: '#dafe63', A: '#75d9e3', B: '#ffad72', 'Поймать': '#75d9e3', 'Боком': '#ffad72' };

let mode: Mode = 'stock',
  letter: Letter = 'A',
  model: Passport = LOGAN;
let passport = model,
  car: Car,
  driver = createDriver(scene, undefined, layout);
let run: Run,
  history: Run[] = [];
let running = false,
  opened = false,
  elapsed = 0,
  residual = 0,
  ticks = 0;
let lapMeters = 0,
  previousProgress = 0,
  lastLine = 0,
  validLap = true;

let look = 0;
const lookKeys = new Set<string>();
const lookDirections = new Map([['KeyJ', -1], ['KeyL', 1]]);
addEventListener('keydown', (event) => {
  if (layout !== 'cockpit' || model !== NIVA || !lookDirections.has(event.code) ||
      event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) return;
  event.preventDefault();
  lookKeys.add(event.code);
});
addEventListener('keyup', (event) => { lookKeys.delete(event.code); });
addEventListener('blur', () => { lookKeys.clear(); });
const wheelAngle = () => displayedSteer * passport.steerLock * passport.рулевое;
const releaseRim = bindRim(rim, (held, angle) => {
  if (held) takeOver();
  if (held && !running) play();
  driver.gripRim(held);
  if (model === NIVA) insideView.nivaCabin.grips.hold(held ? angle ?? null : null, wheelAngle());
}, (radians) => driver.turnRim(radians / (passport.steerLock * passport.рулевое)), (event, holding) => {
  if (model !== NIVA) return undefined;
  const box = rim.getBoundingClientRect();
  return insideView.nivaCabin.pointerAngle(event.clientX - box.left, event.clientY - box.top, holding);
});

function underlying(): 'a' | 'b' {
  if (mode === 'stock') return 'a';
  return (letter === 'A') !== order[mode] ? 'a' : 'b';
}

function selections() {
  audioButton.hidden = model !== NIVA;
  for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-car]'))) {
    const candidate = models[b.dataset.car!];
    b.hidden = rough(exercise) ? candidate !== NIVA : exercise === 'slide' && (candidate === NIVA || candidate === LOGAN);
    b.setAttribute('aria-pressed', String(model === candidate));
  }
  for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-mode]')))
    b.setAttribute('aria-pressed', String(mode === b.dataset.mode));
  for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-letter]')))
    b.setAttribute('aria-pressed', String(letter === b.dataset.letter));
  experiments.hidden = mode === 'stock';
  const preferred = choices[model.ярлык + '/' + mode];
  choose.textContent = preferred === letter ? '✓ Выбран ' + letter : 'Мне ближе ' + letter;
  choose.setAttribute('aria-pressed', String(preferred === letter));
  const latest = underlying();
  const info =
    mode === 'balance'
      ? latest === 'a'
        ? 'У передних шин на 40% меньше поперечного сцепления. На пределе машина сильнее распрямляет поворот.'
        : 'У задних шин на 40% меньше поперечного сцепления. На пределе заднюю ось легче сорвать в скольжение.'
      : latest === 'a'
        ? 'Помощь выключена. Колёса следуют за заданным углом руля.'
        : 'Помощь включена. На скорости действуют ограничение угла и контрруль.';
  details.textContent = info;
  details.hidden = !opened || mode === 'stock';
  reveal.setAttribute('aria-expanded', String(!details.hidden));
  reveal.textContent = opened ? 'Скрыть настройки' : 'Раскрыть настройки';
  brief.textContent =
    mode === 'stock'
      ? 'У трёх конусов поверни вправо. Для первой попытки отпусти газ до выхода из поворота.'
      : mode === 'balance'
        ? 'Для сравнения шин выбери старт на 60 км/ч и повтори один поворот в A и B. Помощь рулю выключена в обоих заездах.'
        : 'Одна серийная машина и две настройки руля. В A и B попробуй быстро вернуть машину на дугу после коррекции.';
  const split = layout === 'cockpit';
  if (split && mode === 'stock') brief.textContent = 'Тронься с места и держись между пунктиром слева и сплошной справа. Следи за отклонением от середины полосы в салоне.';
  for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-layout]')))
    button.setAttribute('aria-pressed', String(button.dataset.layout === (driverOnly ? 'driver' : layout)));
  element('viewport').classList.toggle('split', split && !driverOnly);
  outside.hidden = driverOnly;
  const controlsPanel = driverOnly ? cab : outside;
  if (go.parentElement !== controlsPanel) controlsPanel.append(element('telemetry'), clockEl, go);
  scene.setAttribute('aria-label', split ? 'Вид сзади' : 'Вид сзади. Щелчок захватывает мышь для руля.');
  cab.hidden = element('drive-help').hidden = !split;
  cab.classList.toggle('niva-cab', model === NIVA);
  element('classic-help').hidden = split;
  for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>('.trim-touch'))) button.hidden = !split;
  const inspecting = rough(exercise) && inspection.value !== 'chase';
  element('view-title').textContent = inspecting ? inspection.selectedOptions[0].text
    : rough(exercise) || split ? 'Вид сзади' : 'Малое кольцо';
  for (const selector of [inspection, range, direction]) selector.hidden = selector.labels![0].hidden = !rough(exercise);
  axleReading.hidden = !rough(exercise);
  element('mud-tools').hidden = exercise !== 'mud';
  element('ford-depth-label').hidden = !waterSelected();
  mudThrottle.parentElement!.hidden = mudLine.parentElement!.hidden = crossRut() || forestTrail();
  element('trail-drive-label').hidden = !forestTrail();
  winchIn.parentElement!.hidden = terrainPreset.value !== 'clay';
  resetSoil.hidden = exercise !== 'mud' && !(exercise === 'offroad' && offroadStart.value === 'full');
  element('road-modes').hidden = exercise !== 'road';
  element('diff-control').hidden = !rough(exercise);
  aidSelect.hidden = aidSelect.labels![0].hidden = exercise !== 'slide' && !roadAidAvailable();
  offroadStart.hidden = offroadStart.labels![0].hidden = exercise !== 'offroad';
  speedSelect.disabled = exercise !== 'road' && exercise !== 'weight';
  speedSelect.hidden = speedSelect.labels![0].hidden = speedSelect.disabled;
  if (exercise !== 'road') {
    brief.textContent = {
      weight: 'Один манёвр в двух видах. Усиление ×2,5 меняет только показ движения кузова.',
      slide: 'Поймать машину — больше помощи при срыве задней оси. Удержать боком — больше свободы для скольжения. «Показать манёвр» повторяет одинаковый вход.',
      offroad: 'У 4×4 пониженная передача. Блокировка связывает переднюю и заднюю оси. Попробуй тот же подъём с ней и без неё.',
      mud: wallTrial() ? 'Держи W и руль прямо до нагрузки на мокрую стенку. Для одинакового входа перед каждым показом нажми «Восстановить участок».' : forestTrail() ? 'Удерживай W для разгона. У лужи возьми правее к светлому краю, затем выровняй руль. «На старт» сохраняет колею.' : '«На старт» сохраняет следы. «Восстановить участок» возвращает исходный профиль. На глине V тянет лебёдку, B отцепляет трос.',
      tow: '4×4 тянет Logan гибким тросом. За задней машиной можно следить справа, натяжение показано в салоне.',
    }[exercise];
  }
  element('offset-label').textContent = rig ? 'Трос' : rough(exercise) ? 'От старта'
    : exercise === 'slide' ? 'Скольжение' : 'От центра полосы';
  element('chart-title').textContent = exercise === 'mud' ? 'Срез под задними колёсами'
    : rough(exercise) || exercise === 'weight' ? 'Ход подвески' : 'Траектория';
  const letters = exercise === 'slide' ? ['Поймать', 'Боком'] : mode === 'stock' ? ['Серия'] : ['A', 'B'];
  legend.replaceChildren();
  legend.hidden = rough(exercise) || exercise === 'weight';
  for (const name of letters) {
    const tag = document.createElement('span'),
      line = document.createElement('i');
    line.style.background = traceColors[name];
    tag.append(line, name);
    legend.append(tag);
  }
}

function startRoadCar(startX: number, startKmh: number): Car {
  const c = createCar(passport, startX, layout === 'cockpit' ? -practiceLaneCenter : 0, 0);
  for (let i = 0; i < Math.round(1 / PHYSICS_STEP); i++)
    step(c, passport, passport.шина, trackSurface, neutral, PHYSICS_STEP);
  c.vx = startKmh / 3.6;
  for (const wheel of c.wheels) wheel.spin = c.vx / wheel.radius;
  const wheel = c.wheels.find((w) => w.driven)!;
  const rpm = (ratio: number) => (wheel.spin * ratio * passport.finalDrive * 60) / (2 * Math.PI);
  c.gear = passport.gears.findIndex((r) => rpm(r) < passport.переключение.вверх * 0.74);
  c.gear = Math.max(0, c.gear);
  c.rpm = Math.max(passport.idleRpm, rpm(passport.gears[c.gear]));
  return c;
}

function newCar(): Car {
  const balance: Balance = mode === 'balance' ? underlying() : 'standard';
  passport = trialPassport(model, balance);
  driver.assist = mode === 'stock' || (mode === 'assist' && underlying() === 'b');
  driver.keyboard = keyboardSelect.value === 'legacy' ? 'legacy' : 'responsive';
  const startX = layout === 'cockpit' || exercise === 'weight' ? 12 : 84;
  rig = exercise === 'tow' ? createTowRig(passport, LOGAN) : undefined;
  if (exercise === 'mud' || exercise === 'offroad') {
    const preset = exercise === 'mud' ? terrainPreset.value as TerrainPreset : 'clay';
    if (!mudField || mudField.preset !== preset || (showingDemo && (exercise !== 'mud' || !keepRuts.checked))) {
      mudField = createMudField(preset, Number(fordDepth.value));
    }
  }
  winch = undefined;
  winchInputs.clear();
  let c: Car;
  if (rig) c = rig.car;
  else if (exercise === 'mud') {
    c = createMudCar(passport, mudField, crossRut() ? MUD_START.z : mudLine.value === 'edge' ? MUD_EDGE_Z : mudLine.value === 'fresh' ? MUD_FRESH_Z : MUD_START.z);
    if (mudField?.preset === 'clay') winch = createWinch(mudField!.sample(MUD_ANCHOR.x, MUD_ANCHOR.z).height);
  }
  else if (exercise === 'offroad') {
    const start = offroadStart.value === 'lock' ? LOCK_START : offroadStart.value === 'articulation'
      ? { ...OFFROAD_START, x: 55 } : OFFROAD_START;
    c = createOffroadCar(passport, start, mudField?.sample);
  }
  else if (exercise === 'slide') c = slideExerciseStart(passport);
  else c = startRoadCar(startX, showingDemo && exercise === 'weight' ? 0 : Number(speedSelect.value));
  if (exercise === 'slide') driver.gasSetting = 0.8;
  if (rough(exercise)) driver.gasSetting = 0.28;
  if (exercise === 'mud') driver.gasSetting = wallTrial() ? WALL_ENTRY_THROTTLE : forestTrail() ? TRAIL_THROTTLE : crossRut() ? crossRutInput(0).throttle : MUD_GENTLE_GAS;
  run = {
    model: model.ярлык,
    mode,
    letter: mode === 'stock' ? 'Серия' : letter,
    balance,
    assist: driver.assist,
    keyboard: driver.keyboard,
    layout,
    start_m: c.x,
    start_z: c.z,
    ...((exercise === 'mud' || exercise === 'offroad') && mudField && { initialRutMaxCm: mudField.maxDepth * 100 }),
    ...(exercise === 'mud' && { mudPedal: forestTrail()
        ? (showingDemo ? (trailDrive.value === 'steady' ? '0.28' : trailDrive.value === 'wall-straight' ? '0.85' : 'variable') : String(driver.gasSetting))
        : crossRut() ? '0.42' : mudThrottle.value,
      trailStrategy: forestTrail() && showingDemo ? trailDrive.value : undefined,
      mudLine: forestTrail() ? 'trail-start' : crossRut() ? 'center' : mudLine.value,
      terrainPreset: mudField?.preset, fordDepthM: waterSelected() ? Number(fordDepth.value) : undefined }),
    start_kmh: exercise === 'slide' ? SLIDE_START_KMH : 3.6 * Math.hypot(c.vx, c.vz),
    exercise, demonstration: showingDemo,
    obstacleStart: exercise === 'offroad' ? offroadStart.value : undefined,
    slideAid: exercise === 'slide' || roadAidAvailable() ? slideAid() : undefined,
    samples: [],
    laps: [],
    clipped: false,
  };
  return c;
}

function timeText(t: number) {
  return Math.floor(t / 60) + ':' + (t % 60).toFixed(1).padStart(4, '0');
}
function drawMap() {
  if (exercise === 'mud' && mudField) { drawRutSection(map, car, passport, mudField); return; }
  if (rough(exercise) || exercise === 'weight') { drawSuspension(map, car, passport); return; }
  const { w, h, ctx } = resizeCanvas(map);
  if (w === 0 || h === 0) return;
  const pad = exercise === 'slide';
  const scale = Math.min((w - 24) / (pad ? 160 : 208), (h - 14) / (pad ? 165 : 90));
  const mx = (x: number) => w / 2 + (x - (pad ? 30 : 60)) * scale,
    mz = (z: number) => h / 2 + (z - (pad ? 68 : 38)) * scale;
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (!pad) {
    ctx.beginPath();
    for (let i = 0; i <= 140; i++) {
      const pos = pointAt((trackLength * i) / 140);
      if (i === 0) ctx.moveTo(mx(pos.x), mz(pos.z));
      else ctx.lineTo(mx(pos.x), mz(pos.z));
    }
    ctx.closePath();
    ctx.lineWidth = 2 * halfWidth * scale;
    ctx.strokeStyle = '#4c5953';
    ctx.stroke();
  }
  const recent = new Map<string, Run>();
  for (const record of [...history, run]) {
    if (record.model === model.ярлык && record.mode === mode && record.exercise === exercise && record.layout === layout && record.samples.length)
      recent.set(pad ? (record.slideAid === 'hold' ? 'Боком' : 'Поймать') : record.letter, record);
  }
  for (const [label, trace] of recent) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = traceColors[label];
    ctx.beginPath();
    trace.samples.forEach((s, i) => {
      if (i === 0) ctx.moveTo(mx(s.x), mz(s.z));
      else ctx.lineTo(mx(s.x), mz(s.z));
    });
    ctx.stroke();
  }
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(mx(car.x), mz(car.z), 3.5, 0, Math.PI * 2);
  ctx.fill();
}

function hud() {
  speedEl.textContent = Math.round(3.6 * Math.hypot(car.vx, car.vz)).toString();
  if (model === NIVA && layout === 'cockpit') cabRpm.textContent = String(Math.round(car.rpm));
  gearEl.textContent = car.reverse ? 'R' : String(car.gear + 1);
  clockEl.textContent = timeText(elapsed);
  lapEl.textContent = run.laps.length
    ? 'Последний ' + timeText(run.laps[run.laps.length - 1])
    : validLap
      ? 'Первый круг'
      : 'Вне трассы';
  if (exercise !== 'road') lapEl.textContent = exercise === 'slide' ? model.name : '4 колеса';
  if (exercise === 'mud') lapEl.textContent = 'Пунктир — исходный уровень слоя';
  const slip = sideslip(car);
  const loaded = car.wheels.filter(w => w.load > 1).length;
  if (layout === 'cockpit') {
    pedalEl.textContent = Math.round(100 * car.engineThrottle) + '%';
    settingEl.textContent = Math.round(100 * driver.gasSetting) + '%';
    settingEl.parentElement!.hidden = showingDemo;
    const offset = Math.round(100 * laneDeviation(car));
    offsetEl.textContent = rig ? (rig.tensionN / 1000).toFixed(1) + ' кН'
      : rough(exercise) ? (car.x - run.start_m).toFixed(1) + ' м'
      : exercise === 'slide' ? Math.abs(slip).toFixed(1) + '°'
      : Math.abs(offset) + ' см' + (offset === 0 ? '' : offset > 0 ? ' →' : ' ←');
  }
  bodyReading.textContent = 'Крен ' + degrees(car.roll).toFixed(1) + '° · кивок ' + degrees(car.pitch).toFixed(1) + '°';
  if (rough(exercise)) {
    const [fl, fr, rl, rr] = car.wheels;
    const axleRpm = Math.abs(fl.spin + fr.spin - rl.spin - rr.spin) * 15 / Math.PI;
    gripReading.textContent = 'Опора ' + loaded + '/4 · разница оборотов осей ' + Math.round(axleRpm) + ' об/мин';
    axleReading.textContent = 'Мост относительно кузова ' + degrees(rl.axleTilt).toFixed(1) + '°';
    if (inspection.value === 'rear' || inspection.value === 'front') axleReading.textContent += ' · пунктир показывает кузов, светлая линия — ось';
  } else if (exercise === 'weight') {
    const loads = car.wheels.map(w => w.load);
    const frontShare = (loads[0] + loads[1]) / Math.max(1, loads.reduce((a,b) => a+b, 0));
    gripReading.textContent = 'Нагрузка спереди ' + Math.round(100 * frontShare) + '%';
  } else {
    const spin = Math.max(0, car.wheels[2].slip, car.wheels[3].slip);
    gripReading.textContent = 'Скольжение кузова ' + Math.abs(slip).toFixed(1) + '°' +
      (exercise === 'slide' ? ' · пробуксовка сзади ' + Math.round(100 * spin) + '%' : '');
  }
  runHint.textContent = demonstrationDone ? 'Показ завершён. Повтори заезд или попробуй сам.'
    : showingDemo && exercise === 'offroad' && offroadStart.value === 'lock'
      ? 'Старт на скользком подъёме · 75% газа в течение 4 секунд'
      : showingDemo ? demoHint(exercise, elapsed) : guide[exercise];
  if (demonstrationDone && exercise === 'offroad' && offroadStart.value === 'lock')
    runHint.textContent = 'За 4 секунды от старта: ' + (car.x - run.start_m).toFixed(1) + ' м. Переключи блокировку и повтори показ.';
  if (exercise === 'mud' && mudField) {
    const treadSpeed = car.wheels.reduce((sum, w) => sum + Math.abs(w.spin) * w.radius, 0) * 3.6 / car.wheels.length;
    soilReading.textContent = 'Колея до ' + (100 * mudField.maxDepth).toFixed(1) + ' см · скорость протектора ' + treadSpeed.toFixed(1) + ' км/ч';
    if (crossRut()) {
      const wheel = car.wheels[1];
      const support = !wheel.down ? 'вывешено' : wheel.load <= 0 ? 'разгружено' : (wheel.load / 1000).toFixed(1) + ' кН';
      soilReading.textContent = 'Переднее правое · ' + support + ' · крен ' + degrees(car.roll).toFixed(1) + '°';
    }
    if (waterSelected()) {
      const field = mudField;
      const waterCm = Math.max(...car.wheels.map(w => Math.max(0, ...terrainContacts(field, w).map(p => 100 * p.waterM))));
      soilReading.textContent = 'Глубина у колёс до ' + waterCm.toFixed(1) + ' см';
    }
    winchOff.disabled = !winch?.attached;
    winchIn.setAttribute('aria-pressed', String(winchInputs.size > 0));
    if (winch?.attached) soilReading.textContent += ' · трос ' + (winch.tensionN / 1000).toFixed(1) + ' кН';
    if (showingDemo) runHint.textContent = 'Смотри, как быстро крутятся колёса и сколько метров прошла машина. Для сравнения смени газ или линию старта.';
    if (showingDemo && crossRut()) runHint.textContent = 'Две колеи под углом 38° · газ 42% · короткий поворот вправо и возврат руля.';
    if (demonstrationDone) runHint.textContent = 'За ' + elapsed.toFixed(0) + ' с машина прошла ' + (car.x - run.start_m).toFixed(1)
      + ' м. ' + (car.x >= MUD_EXIT_X ? 'Добралась до плотного грунта.' : winch ? 'Можно продолжить из этой колеи. Удерживай V для лебёдки.' : 'Можно повторить заезд.');
    if (forestTrail()) {
      runHint.textContent = demonstrationDone
        ? (car.x >= TRAIL_FINISH ? 'Вышла на твёрдый грунт' : 'Осталась в колее') + ' · ' + elapsed.toFixed(1) + ' с · от старта ' + (car.x - run.start_m).toFixed(1) + ' м.'
        : showingDemo ? (trailDrive.value === 'steady' ? 'Прямо, постоянный газ 28%.' : 'Разгон, правый край лужи, затем выезд из колеи.')
        : 'W — газ, A и D — руль. У лужи держись светлой правой кромки.';
      if (wallTrial() && !showingDemo && !demonstrationDone) {
        runHint.textContent = run.wallEntry ? 'Колесо нагружено на стенку. A — повернуть в колею, D — выровнять машину.' : 'Удерживай W. Руль прямо до касания мокрой стенки.';
      }
      if (showingDemo && wallStrategy(trailDrive.value)) {
        runHint.textContent = !run.wallEntry ? 'Прямо на 85% газа до нагрузки на мокрую стенку.'
          : trailDrive.value === 'wall-straight' ? 'Колесо нагружено на стенку. Руль прямо, газ 85%.'
          : 'Колесо нагружено на стенку. Поворот в колею, затем выравнивание на выходе.';
      }
    }
  }
  drawMap();
}
function showSteering() {
  if (layout === 'cockpit')
    rimFace.style.transform = 'rotate(' + displayedSteer * passport.steerLock * passport.рулевое + 'rad)';
  const degrees = car.steer * 180 / Math.PI;
  steeringEl.parentElement!.style.setProperty('--steer', String(car.steer / passport.steerLock));
  steeringEl.textContent = Math.abs(degrees) < 0.2 ? '0°' : `${Math.abs(degrees).toFixed(1)}° ${degrees < 0 ? '←' : '→'}`;
}
function refreshRun(asDemo = false) {
  showingDemo = asDemo;
  displayedSteer = 0;
  look = 0;
  lookKeys.clear();
  demonstrationDone = false;
  demo.textContent = asDemo ? 'Взять управление' : '▶ Показать манёвр';
  if (run && run.samples.length) {
    history.push(run);
    if (history.length > 60) history.shift();
  }
  releaseRim();
  driver.release();
  driver.detach();
  driver = createDriver(scene, undefined, layout);
  driver.anchor();
  running = false;
  elapsed = 0;
  residual = 0;
  ticks = 0;
  lapMeters = 0;
  lastLine = 0;
  validLap = true;
  direction.value = 'forward';
  if (asDemo) range.value = 'low';
  car = newCar();
  previousProgress = progressAt(car.x, car.z);
  selections();
  view.reset(car.yaw);
  go.hidden = false;
  go.textContent = 'Начать заезд';
  insideView.reset(car.yaw);
  state.textContent = 'ГОТОВ К СТАРТУ';
  exportButton.disabled = history.length === 0 && !Object.keys(choices).length;
  drawViews(1);
  showSteering();
  hud();
}

function play() {
  if (demonstrationDone && exercise === 'mud') {
    demonstrationDone = false;
    run.takeover_s = elapsed;
    demo.textContent = '▶ Показать манёвр';
  } else if (demonstrationDone) refreshRun();
  running = true;
  go.hidden = true;
  state.textContent = showingDemo ? 'ПОКАЗ МАНЁВРА' : 'НА ТРАССЕ';
  (driverOnly ? windshield : scene).focus({ preventScroll: true });
}
function pause() {
  if (!running) return;
  winchInputs.clear();
  running = false;
  residual = 0;
  const savedSetting = driver.gasSetting;
  releaseRim();
  driver.release();
  driver.detach();
  driver = createDriver(scene, undefined, layout);
  driver.gasSetting = savedSetting;
  driver.assist = run.assist;
  driver.keyboard = run.keyboard;
  driver.anchor();
  state.textContent = 'ПАУЗА';
  go.hidden = false;
  go.textContent = 'Продолжить';
}
function takeOver() {
  if (!showingDemo) return;
  showingDemo = false;
  run.takeover_s = elapsed;
  demo.textContent = '▶ Показать манёвр';
  state.textContent = 'НА ТРАССЕ';
}
function runControls(): Controls {
  if (wallTrial()) run.wallEntry ??= wetWallEntry(car, elapsed);
  if (!showingDemo) return driver.read(PHYSICS_STEP, Math.hypot(car.vx, car.vz));
  if (forestTrail()) {
    if (wallStrategy(trailDrive.value)) {
      return wallInput(car, trailDrive.value === 'wall-turn', run.wallEntry && elapsed - run.wallEntry.timeS);
    }
    return trailInput(car, trailDrive.value === 'steady');
  }
  if (crossRut()) return crossRutInput(elapsed);
  return demoInput(exercise, car, passport, elapsed, slideAid(), offroadStart.value, mudThrottle.value === 'full');
}
function simulate() {
  const control = runControls();
  const input: Controls = rough(exercise) ? { ...control, diffLock: lock.checked, lowRange: range.value === 'low',
    direction: direction.value === 'reverse' ? 'reverse' : 'forward' }
    : run.slideAid ? { ...control, slideAssist: run.slideAid } : control;
  displayedSteer = control.steer;
  if (rig) stepTowRig(rig, input, PHYSICS_STEP);
  else if ((exercise === 'mud' || exercise === 'offroad') && mudField) {
    stepMud(car, passport, mudField, input, PHYSICS_STEP);
    if (winch) stepWinch(winch, car, passport, winchInputs.size > 0, PHYSICS_STEP);
  }
  else {
    const ground = exercise === 'slide' ? padGround : trackSurface;
    step(car, passport, passport.шина, ground, input, PHYSICS_STEP);
  }
  ticks++;
  elapsed = ticks * PHYSICS_STEP;
  if (exercise === 'road') updateLap();
  const atFinish = showingDemo && demoFinished();
  if (ticks % Math.round(1 / PHYSICS_STEP / samplesHz) === 1 || atFinish) {
    if (run.samples.length < 6000) {
      run.samples.push({
        t: elapsed,
        x: car.x,
        z: car.z,
        kmh: 3.6 * Math.hypot(car.vx, car.vz),
        steer: input.steer,
        wheelAngle: car.steer,
        gas: input.throttle,
        brake: input.brake,
        rollDeg: degrees(car.roll), pitchDeg: degrees(car.pitch), slipDeg: sideslip(car),
        travelMm: car.wheels.map(w => w.travel * 1000), wheelLoadsN: car.wheels.map(w => w.load),
        wheelSlip: car.wheels.map(w => w.slip), poseScale: poseScale(), diffLock: rough(exercise) && lock.checked,
        ...(rough(exercise) && { lowRange: input.lowRange, direction: input.direction, steeringAssist: input.assist, rearAxleDeg: degrees(car.wheels[2].axleTilt),
          wheelCamberDeg: car.wheels.map(w => -Math.sign(w.right) * degrees(w.axleTilt)) }),
        ...((exercise === 'mud' || exercise === 'offroad') && mudField && {
          rutMaxCm: 100 * mudField.maxDepth, wheelDown: car.wheels.map(w => w.down), wheelTerrain: car.wheels.map(w => terrainContact(mudField!, car, w)),
          wheelTerrainPatches: car.wheels.map(w => terrainContacts(mudField!, w)),
          wheelRutCm: car.wheels.map(w => Math.max(0, ...(w.patches ?? []).map(p => 100 * mudField!.depthAt(p.point.x, p.point.z)))),
        }),
        ...(winch && { winchN: winch.tensionN, winchLengthM: winch.lengthM, winchAttached: winch.attached }),
        ...(rig && { tensionN: rig.tensionN, towedX: rig.trailer.x, towedZ: rig.trailer.z }),
      });
    } else run.clipped = true;
    exportButton.disabled = false;
  }
  return atFinish;
}

function updateLap() {
  if (Math.abs(laneOffset(car.x, car.z)) > halfWidth) validLap = false;
  const progress = progressAt(car.x, car.z);
  let d = progress - previousProgress;
  if (d > trackLength / 2) d -= trackLength;
  if (d < -trackLength / 2) d += trackLength;
  previousProgress = progress;
  lapMeters += d;
  if (lapMeters >= trackLength) {
    if (validLap) run.laps.push(elapsed - lastLine);
    lapMeters -= trackLength;
    lastLine = elapsed;
    validLap = true;
  }
}

function chooseExercise(next: Exercise, asDemo = false) {
  exercise = next;
  mode = 'stock'; letter = 'A'; opened = false;
  model = rough(next) ? NIVA : next === 'slide' ? TRAINER : roadModel;
  speedSelect.value = layout === 'cockpit' || next === 'weight' ? '0' : '45';
  bodySelect.value = next === 'weight' ? 'amplified' : 'natural';
  lock.checked = next === 'mud';
  range.value = 'low';
  refreshRun(asDemo);
}

courseSelect.onchange = () => chooseExercise(courseSelect.value as Exercise);
aidSelect.onchange = offroadStart.onchange = () => refreshRun();
trailDrive.onchange = mudThrottle.onchange = mudLine.onchange = () => refreshRun();
function resetTerrain() {
  mudField = undefined;
  refreshRun();
}
terrainPreset.onchange = fordDepth.onchange = resetTerrain;
resetSoil.onclick = resetTerrain;
function changeDirection(reverse: boolean) {
  if (Math.hypot(car.vx, car.vz) >= 2 / 3.6) {
    direction.value = car.reverse ? 'reverse' : 'forward';
    runHint.textContent = 'Для смены направления замедлись до 2 км/ч.';
    return;
  }
  if (showingDemo) takeOver();
  direction.value = reverse ? 'reverse' : 'forward';
  if (running) (driverOnly ? windshield : scene).focus({ preventScroll: true });
}
direction.onchange = () => changeDirection(direction.value === 'reverse');
range.onchange = () => {
  if (showingDemo) takeOver();
  if (running) (driverOnly ? windshield : scene).focus({ preventScroll: true });
};
inspection.onchange = () => {
  selections();
  drawViews(1);
  hud();
  if (running) (driverOnly ? windshield : scene).focus({ preventScroll: true });
};
bodySelect.onchange = lock.onchange = () => { if (running) (driverOnly ? windshield : scene).focus({ preventScroll: true }); };
demo.onclick = () => {
  if (showingDemo) takeOver();
  else refreshRun(true);
  play();
};

element('layouts').onclick = (event) => {
  const selected = (event.target as HTMLElement).closest('button')?.dataset.layout;
  if (selected !== 'classic' && selected !== 'cockpit' && selected !== 'driver') return;
  if (selected === (driverOnly ? 'driver' : layout)) return;
  driverOnly = selected === 'driver';
  layout = selected === 'classic' ? 'classic' : 'cockpit';
  speedSelect.value = layout === 'cockpit' ? '0' : '45';
  refreshRun();
};
go.onclick = play;
element('restart').onclick = () => refreshRun();
speedSelect.onchange = keyboardSelect.onchange = () => refreshRun();
reveal.onclick = () => {
  opened = !opened;
  selections();
};
choose.onclick = () => {
  const key = model.ярлык + '/' + mode;
  if (choices[key] === letter) delete choices[key];
  else choices[key] = letter;
  exportButton.disabled = false;
  selections();
};
element('cars').onclick = (event) => {
  const name = (event.target as HTMLElement).closest('button')?.dataset.car;
  if (!name) return;
  model = models[name];
  if (exercise === 'road' || exercise === 'weight') roadModel = model;
  refreshRun();
};
element('modes').onclick = (event) => {
  const selected = (event.target as HTMLElement).closest('button')?.dataset.mode as Mode | undefined;
  if (!selected) return;
  mode = selected;
  letter = 'A';
  opened = false;
  refreshRun();
};
experiments.onclick = (event) => {
  const selected = (event.target as HTMLElement).closest('button')?.dataset.letter as Letter | undefined;
  if (!selected) return;
  letter = selected;
  refreshRun();
};
exportButton.onclick = () => {
  const blob = new Blob(
    [
      JSON.stringify(
        {
          course: { length_m: trackLength, radius_m: 38, halfWidth_m: halfWidth, start_m: 84, practiceLaneCenter_m: practiceLaneCenter },
          step_s: PHYSICS_STEP,
          samples_hz: samplesHz,
          choices,
          blindOrder: {
            balanceA: order.balance ? 'rearReduced' : 'frontReduced',
            assistA: order.assist ? 'on' : 'off',
          },
          runs: [...history, ...(run.samples.length ? [run] : [])],
        },
        null,
        2,
      ),
    ],
    { type: 'application/json' },
  );
  const url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = 'lifeboon-trials.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
function pullWinch(source: string) {
  if (exercise !== 'mud' || !winch) return;
  if (!attachWinch(winch, frontHitch(car, passport))) {
    runHint.textContent = 'Подъедь к столбу. Рабочая длина троса от 2,4 до 22 м.';
    return;
  }
  takeOver();
  if (!running) play();
  winchInputs.add(source);
  hud();
}
winchIn.onpointerdown = (event) => {
  event.preventDefault();
  winchIn.setPointerCapture(event.pointerId);
  pullWinch('pointer');
};
winchIn.onpointerup = winchIn.onpointercancel = winchIn.onlostpointercapture = () => { winchInputs.delete('pointer'); };
winchIn.onkeydown = (event) => {
  if (event.code === 'Space' || event.code === 'Enter') {
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) pullWinch(event.code);
  }
};
winchOff.onclick = () => {
  if (winch) detachWinch(winch);
  winchInputs.clear();
  hud();
};
window.addEventListener('keyup', (event) => {
  winchInputs.delete(event.code);
});
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  if (exercise === 'mud' && e.code === 'KeyV') { pullWinch(e.code); return; }
  if (rough(exercise) && e.code === 'KeyQ') { changeDirection(direction.value !== 'reverse'); return; }
  if (exercise === 'mud' && e.code === 'KeyB') { winchOff.click(); return; }
  if (running && showingDemo && ['KeyW','KeyA','KeyS','KeyD','Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) takeOver();
  if (e.code === 'KeyP') {
    if (running) pause();
    else play();
  }
  if (e.code === 'KeyR') refreshRun();
});
window.addEventListener('blur', pause);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-key]'))) {
  const send = (type: string) => window.dispatchEvent(new KeyboardEvent(type, { code: b.dataset.key }));
  b.onpointerdown = (e) => {
    e.preventDefault();
    b.setPointerCapture(e.pointerId);
    if (!running) play();
    send('keydown');
  };
  b.onpointerup = () => {
    send('keyup');
  };
  b.onpointercancel = () => {
    send('keyup');
  };
  b.onlostpointercapture = () => {
    send('keyup');
  };
}
chooseExercise(exercise, params.get('demo') === '1');
if (showingDemo) play();
let previous = performance.now(),
  nextHud = 0;
function drawViews(dt: number) {
  const split = layout === 'cockpit';
  const camera = inspection.value;
  const options = {
    poseScale: poseScale(), offroad: rough(exercise), skidpad: exercise === 'slide',
    inspection: rough(exercise) && (camera === 'rear' || camera === 'front' || camera === 'soil') ? camera as 'rear' | 'front' | 'soil' : undefined,
    mud: exercise === 'mud' || exercise === 'offroad' ? mudField : undefined,
    winch: winch ? { ...winch, hitch: frontHitch(car, passport) } : undefined,
    tow: rig ? { car: rig.trailer, passport: rig.towedPassport, ...towEndpoints(rig), tensionN: rig.tensionN, ropeLength: rig.ropeLength } : undefined,
  };
  if (!driverOnly) view.draw(car, passport, dt, run.samples, split, options);
  if (split) {
    const target = 0.65 * (Number(lookKeys.has('KeyL')) - Number(lookKeys.has('KeyJ')));
    look += (target - look) * (1 - Math.exp(-12 * dt));
    insideView.draw(car, passport, dt, [], true, { ...options, nivaLook: look, wheelAngle: wheelAngle() });
  }
}
function demoFinished(): boolean {
  if (forestTrail()) return car.x >= TRAIL_FINISH || elapsed >= TRAIL_SECONDS;
  if (exercise === 'mud') return car.x >= MUD_EXIT_X || elapsed >= demoTime.mud;
  if (exercise === 'offroad') {
    if (offroadStart.value === 'lock') return elapsed >= 4;
    if (offroadStart.value === 'full') return car.x >= 92 || elapsed >= 75;
    return car.x >= 70 || elapsed >= demoTime.offroad;
  }
  return elapsed >= demoTime[exercise] || run.laps.length > 0;
}
function frame(now: number) {
  const dt = Math.max(0, Math.min(0.15, (now - previous) / 1000));
  previous = now;
  if (running) {
    residual += dt;
    const count = Math.floor((residual + 1e-12) / PHYSICS_STEP);
    for (let i = 0; i < count; i++) {
      if (simulate()) {
        pause();
        showingDemo = false;
        demonstrationDone = true;
        state.textContent = 'ПОКАЗ ЗАВЕРШЁН';
        go.textContent = 'Попробовать самому';
        demo.textContent = '↻ Повторить показ';
        break;
      }
    }
    residual = Math.max(0, residual - count * PHYSICS_STEP);
  }
  drawViews(dt);
  const audible = audioEnabled && running && model === NIVA;
  if (audible) {
    const field = mudField;
    const terrain = field && car.wheels.map(w => terrainContact(field, car, w));
    audioPlayer?.setState(vehicleSoundFrame(car, model, layout === 'cockpit', true, terrain));
  } else if (audioWasRunning) {
    audioPlayer?.setState({ cabin: false, staticLoad: 0, wheels: [] });
  }
  audioWasRunning = audible;
  if (now >= nextHud) {
    hud();
    nextHud = now + 75;
  }
  showSteering();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
