import { buildExhaust } from './profile.js';
import { streetBuild } from './street.js';

const byId = (id) => document.getElementById(id);
const player = byId('streetPlayer');
const buttons = [...document.querySelectorAll('[data-build]')];
const urls = { stock: 'clips/street-stock.wav', pipe: 'clips/street-pipe.wav' };
const config = byId('json');
const message = byId('msg');
config.value = JSON.stringify(streetBuild(), null, 2);

let selection = 0,
  worker = null;
function select(name) {
  const token = ++selection;
  const time = player.ended ? 0 : player.currentTime;
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.build === name));
  player.setAttribute('aria-label', buttons.find((b) => b.dataset.build === name).textContent);
  if (player.getAttribute('src') !== urls[name]) {
    player.src = urls[name];
    player.addEventListener(
      'loadedmetadata',
      () => {
        if (selection === token) player.currentTime = Math.min(time, Math.max(0, player.duration - 0.04));
      },
      { once: true },
    );
  } else if (player.ended) player.currentTime = 0;
  player.play().catch((error) => {
    if (selection === token && error.name !== 'AbortError') message.textContent = 'Нажми ▶ в плеере.';
  });
}
function cancelRender() {
  if (worker) worker.terminate();
  worker = null;
  byId('render').disabled = false;
}
for (const button of buttons)
  button.onclick = () => {
    cancelRender();
    message.textContent = '';
    select(button.dataset.build);
  };
const edits = [byId('length'), byId('dia'), byId('loss')];
function updateConfig(field) {
  if (edits.some((input) => !input.reportValidity())) return false;
  try {
    const build = JSON.parse(config.value);
    const [length, dia, loss] = edits.map((input) => input.valueAsNumber);
    if (field === 'layout') build.exhaust = buildExhaust(byId('layout').value, length, dia, loss);
    else
      for (const pipe of build.exhaust.pipes) {
        if (field === 'length' && pipe.role === 'main') pipe.lengthM = length;
        if (field === 'dia' && ['main', 'tail'].includes(pipe.role)) pipe.diameterMm = dia;
        if (field === 'dia' && pipe.role === 'silencer')
          pipe.diameterMm = dia * (1.2 + 1.5 * pipe.absorption);
        if (field === 'loss' && pipe.role === 'silencer') pipe.absorption = loss;
      }
    config.value = JSON.stringify(build, null, 2);
    message.textContent = '';
    return true;
  } catch {
    message.textContent = 'Проверь JSON двигателя и выпуска.';
    return false;
  }
}
for (const input of [byId('layout'), ...edits])
  input.onchange = () => {
    cancelRender();
    updateConfig(input.id);
  };
config.oninput = () => {
  cancelRender();
  message.textContent = '';
};
byId('render').onclick = () => {
  if (edits.some((input) => !input.reportValidity())) return;
  cancelRender();
  let build;
  try {
    build = JSON.parse(config.value);
  } catch {
    message.textContent = 'Проверь JSON двигателя и выпуска.';
    return;
  }
  const job = new Worker(new URL('./street-worker.js', import.meta.url), { type: 'module' });
  worker = job;
  byId('render').disabled = true;
  message.textContent = 'Рассчитываю проезд…';
  job.onmessage = ({ data }) => {
    if (worker !== job) return;
    cancelRender();
    if (data.error) {
      message.textContent = data.error;
      return;
    }
    const old = urls.custom;
    urls.custom = URL.createObjectURL(new Blob([data.bytes], { type: 'audio/wav' }));
    buttons.find((b) => b.dataset.build === 'custom').hidden = false;
    message.textContent = 'Сборка готова.';
    select('custom');
    if (old) URL.revokeObjectURL(old);
  };
  job.onerror = () => {
    if (worker !== job) return;
    cancelRender();
    message.textContent = 'Браузер не смог рассчитать проезд. Готовые записи доступны в плеере.';
  };
  job.postMessage(build);
};
