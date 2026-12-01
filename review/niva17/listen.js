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
let mode = 'light',
  session,
  node,
  ticket = 0,
  playing = false;
function point() {
  return { rpm: Number(rpm.value), gear: 2, ...modes[mode], running: playing };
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
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  node?.port.postMessage(point());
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
rpm.oninput = update;
for (const b of buttons)
  b.onclick = () => {
    mode = b.dataset.mode;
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
