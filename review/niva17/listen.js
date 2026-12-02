const rpm = document.querySelector('#rpm'),
  power = document.querySelector('#on');
const state = document.querySelector('#state'),
  buttons = [...document.querySelectorAll('[data-mode]')];
const clips = [...document.querySelectorAll('audio')];
const modes = {
  light: { throttle: 0.24, load: 0.22 },
  pull: { throttle: 0.82, load: 0.9 },
  lift: { throttle: 0, load: -0.6, fuelCut: true },
};
const throttle = document.querySelector('#throttle'),
  torque = document.querySelector('#torque'),
  cut = document.querySelector('#cut');
let session,
  node,
  ticket = 0,
  playing = false;
function point() {
  return {
    rpm: Number(rpm.value),
    throttle: Number(throttle.value) / 100,
    load: Number(torque.value) / 100,
    fuelCut: cut.checked,
    gear: 2,
    running: playing,
  };
}
function stop() {
  ticket++;
  playing = false;
  power.textContent = 'Запустить';
  state.textContent = 'Остановлен';
  const previous = session;
  if (node) node.disconnect();
  session = node = undefined;
  if (previous) previous.close().catch(() => {});
}
function update() {
  document.querySelector('#reading').value = rpm.value;
  document.querySelector('#pedal-value').value = throttle.value + '%';
  document.querySelector('#load-value').value = torque.value + '%';
  const state = point();
  for (const button of buttons) {
    const preset = modes[button.dataset.mode];
    const selected =
      preset.throttle === state.throttle &&
      preset.load === state.load &&
      Boolean(preset.fuelCut) === state.fuelCut;
    button.setAttribute('aria-pressed', String(selected));
  }
  node?.port.postMessage(state);
}
async function start() {
  const turn = ++ticket;
  for (const clip of clips) clip.pause();
  playing = true;
  power.textContent = 'Остановить';
  state.textContent = 'Запуск…';
  try {
    const current = new AudioContext();
    session = current;
    await Promise.all([
      current.resume(),
      current.audioWorklet.addModule('../../src/audio/niva17/worklet.js'),
    ]);
    if (turn !== ticket) return;
    node = new AudioWorkletNode(current, 'niva-legend-17', {
      numberOfInputs: 0,
      outputChannelCount: [1],
      processorOptions: { state: point() },
    });
    node.connect(current.destination);
    state.textContent = 'Звучит';
    node.onprocessorerror = () => {
      stop();
      state.textContent = 'Можно послушать готовые фрагменты';
    };
  } catch {
    if (turn === ticket) {
      stop();
      state.textContent = 'Живой синтез недоступен. Используй записи ниже.';
    }
  }
}
power.onclick = () => (playing ? stop() : start());
for (const input of [rpm, throttle, torque, cut]) input.oninput = update;
for (const b of buttons)
  b.onclick = () => {
    const preset = modes[b.dataset.mode];
    throttle.value = String(Math.round(100 * preset.throttle));
    torque.value = String(Math.round(100 * preset.load));
    cut.checked = Boolean(preset.fuelCut);
    update();
    if (!playing) start();
  };
for (const clip of clips)
  clip.onplay = () => {
    if (playing) stop();
    for (const other of clips) if (other !== clip) other.pause();
  };
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stop();
    for (const clip of clips) clip.pause();
  }
});
