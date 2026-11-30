import { engine, buildExhaust } from './profile.js';
import { decodeTexture } from './motor.js';
const $ = (id) => document.getElementById(id);
const labels = { a: 'А', b: 'Б', c: 'В' };
const player = $('player');
let mode = 'idle',
  voice = 'a',
  selection = 0;
let ctx = null,
  node = null,
  master = null,
  pending = null,
  revision = 0,
  desired = false;

function quietWorkshop() {
  desired = false;
  revision++;
  if (ctx && master) {
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
    const previous = ctx,
      token = revision;
    setTimeout(() => {
      if (!desired && token === revision && previous.state === 'running')
        previous.suspend().catch(() => {});
    }, 100);
  }
  $('stop').disabled = true;
}
player.addEventListener('play', () => {
  quietWorkshop();
  $('status').textContent = '';
});
function select(nextMode, nextVoice, play) {
  const keepTime = mode === nextMode && !player.ended ? player.currentTime : 0;
  const token = ++selection;
  mode = nextMode;
  voice = nextVoice;
  for (const b of document.querySelectorAll('[data-mode]'))
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  for (const b of document.querySelectorAll('[data-voice]'))
    b.setAttribute('aria-pressed', String(b.dataset.voice === voice));
  $('liveVoice').value = voice;
  $('timing').textContent =
    mode === 'idle'
      ? '6 секунд · около 840 об/мин'
      : '17,5 секунд · холостой ход, короткая перегазовка, подъём до 5050 об/мин и сброс';
  player.setAttribute('aria-label', 'Вариант ' + labels[voice]);
  const src = 'clips/' + mode + '-' + voice + '.mp3';
  if (player.getAttribute('src') !== src) {
    player.src = src;
    if (keepTime) {
      const seek = () => {
        if (token === selection && !Number.isNaN(player.duration))
          player.currentTime = Math.min(keepTime, Math.max(0, player.duration - 0.02));
      };
      if (player.readyState >= 1) seek();
      else player.addEventListener('loadedmetadata', seek, { once: true });
    }
  } else if (player.ended) player.currentTime = 0;
  if (play) {
    quietWorkshop();
    player.play().catch((e) => {
      if (token === selection && e.name !== 'AbortError')
        $('timing').textContent = 'Нажми ▶ в плеере для воспроизведения.';
    });
  }
}
for (const b of document.querySelectorAll('[data-mode]'))
  b.onclick = () => select(b.dataset.mode, voice, true);
for (const b of document.querySelectorAll('[data-voice]'))
  b.onclick = () => select(mode, b.dataset.voice, true);

function controlsToText(event) {
  const field = event?.target?.id;
  const lengthM = $('length').valueAsNumber,
    diameterMm = $('diameter').valueAsNumber,
    damping = $('damping').valueAsNumber;
  let build;
  try {
    build = $('config').value ? JSON.parse($('config').value) : { engine };
    if (!field || field === 'layout') {
      build.exhaust = buildExhaust($('layout').value, lengthM, diameterMm, damping);
    } else {
      if (!event.target.checkValidity()) {
        event.target.reportValidity();
        return;
      }
      for (const pipe of build.exhaust.pipes) {
        if (field === 'length' && pipe.role === 'main') pipe.lengthM = lengthM;
        if (field === 'diameter' && ['main', 'tail'].includes(pipe.role)) pipe.diameterMm = diameterMm;
        if (pipe.role === 'silencer') {
          if (field === 'damping') pipe.absorption = damping;
          if (field === 'diameter') pipe.diameterMm = diameterMm * (1.2 + 1.5 * pipe.absorption);
        }
      }
    }
    $('config').value = JSON.stringify(build, null, 2);
  } catch {
    $('status').textContent = 'Проверь JSON перед изменением параметров.';
  }
}
for (const id of ['layout', 'length', 'diameter', 'damping']) $(id).onchange = controlsToText;
controlsToText();
function point() {
  const load = Number($('load').value) / 100;
  // Bench fixture; a vehicle adapter supplies its own throttle and load independently.
  return { rpm: Number($('rpm').value), load, throttle: load, combustion: true };
}
for (const id of ['rpm', 'load'])
  $(id).oninput = () => {
    $('rpmVal').value = $('rpm').value;
    $('loadVal').value = $('load').value + '%';
    node?.port.postMessage({ type: 'point', point: point() });
  };
async function initialize() {
  if (node) return;
  if (!pending)
    pending = (async () => {
      await ctx.audioWorklet.addModule('./worklet.js');
      const response = await fetch('./mechanical.pcm');
      if (!response.ok) throw new Error('Не загрузился слой механики');
      const texture = decodeTexture(await response.arrayBuffer());
      node = new AudioWorkletNode(ctx, 'configurable-engine-audition', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { texture },
      });
      master = ctx.createGain();
      master.gain.value = 0;
      node.connect(master).connect(ctx.destination);
      node.port.onmessage = ({ data }) => {
        if (data.id !== revision) return;
        if (data.type === 'error') {
          quietWorkshop();
          $('status').textContent = data.message;
          return;
        }
        master.gain.setTargetAtTime(0.76, ctx.currentTime, 0.012);
        $('status').textContent = 'Сборка звучит';
        $('stop').disabled = false;
      };
      node.onprocessorerror = () => {
        quietWorkshop();
        $('status').textContent = 'Ошибка синтеза. Обнови страницу для повторного запуска.';
      };
    })().finally(() => {
      pending = null;
    });
  return pending;
}
$('apply').onclick = async () => {
  let build;
  try {
    build = JSON.parse($('config').value);
  } catch {
    $('status').textContent = 'Проверь синтаксис JSON.';
    return;
  }
  const token = ++revision;
  desired = true;
  player.pause();
  $('stop').disabled = false;
  try {
    ctx ??= new AudioContext({ latencyHint: 'interactive' });
    await ctx.resume();
    await initialize();
    if (token !== revision || !desired) {
      if (!desired) quietWorkshop();
      return;
    }
    $('status').textContent = 'Применяю сборку…';
    node.port.postMessage({
      ...build,
      type: 'build',
      id: token,
      voice: $('liveVoice').value,
      point: point(),
    });
  } catch (e) {
    if (token === revision) {
      quietWorkshop();
      $('status').textContent = e.message;
    }
  }
};
$('stop').onclick = () => {
  quietWorkshop();
  $('status').textContent = 'Остановлено';
};
$('workshop').addEventListener('toggle', () => {
  if (!$('workshop').open) {
    quietWorkshop();
    $('status').textContent = '';
  }
});
