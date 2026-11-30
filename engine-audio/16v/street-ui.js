import { buildExhaust } from './profile.js';
import { streetBuild } from './street.js?hybrid=1';

const byId = (id) => document.getElementById(id);
const player = byId('streetPlayer');
const buttons = [...document.querySelectorAll('[data-build]')];
const sourceButtons = [...document.querySelectorAll('[data-source]')];
const urls = {
  stock: { model: 'clips/street-stock.wav', hybrid: 'clips/hybrid-stock.wav' },
  pipe: { model: 'clips/street-pipe.wav', hybrid: 'clips/hybrid-pipe.wav' },
};
const config = byId('json');
const message = byId('msg');
config.value = JSON.stringify(streetBuild(), null, 2);

let selection = 0,
  worker = null;
let buildName = 'stock',
  source = 'hybrid',
  pendingTime = null;
player.addEventListener('loadedmetadata', () => {
  if (pendingTime !== null && player.readyState >= 1) {
    player.currentTime = Math.min(pendingTime, Math.max(0, player.duration - 0.04));
    pendingTime = null;
  }
});
function select(name, mode) {
  const token = ++selection;
  buildName = name;
  source = mode;
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.build === name));
  for (const button of sourceButtons)
    button.setAttribute('aria-pressed', String(button.dataset.source === mode));
  const sourceLabel = sourceButtons.find((b) => b.dataset.source === mode).textContent;
  player.setAttribute(
    'aria-label',
    sourceLabel + ', ' + buttons.find((b) => b.dataset.build === name).textContent,
  );
  const url = urls[name][mode];
  if (player.getAttribute('src') !== url) {
    pendingTime = pendingTime ?? (player.ended ? 0 : player.currentTime);
    player.src = url;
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
for (const button of [...buttons, ...sourceButtons])
  button.onclick = () => {
    cancelRender();
    message.textContent = '';
    select(button.dataset.build ?? buildName, button.dataset.source ?? source);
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
  const job = new Worker(new URL('./street-worker.js?hybrid=1', import.meta.url), { type: 'module' });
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
    urls.custom = Object.fromEntries(
      ['model', 'hybrid'].map((mode) => [
        mode,
        URL.createObjectURL(new Blob([data[mode]], { type: 'audio/wav' })),
      ]),
    );
    buttons.find((b) => b.dataset.build === 'custom').hidden = false;
    message.textContent = 'Сборка готова.';
    select('custom', source);
    if (old) Object.values(old).forEach((url) => URL.revokeObjectURL(url));
  };
  job.onerror = () => {
    if (worker !== job) return;
    cancelRender();
    message.textContent = 'Браузер не смог рассчитать проезд. Готовые записи доступны в плеере.';
  };
  job.postMessage(build);
};
