const el = (id) => document.getElementById(id);
const loads = [...document.querySelectorAll('[data-load]')];
const clips = [...document.querySelectorAll('audio')];
let ctx, setup, processor, gain;
let rpm = 3000,
  load = 1,
  playing = false,
  auto = false,
  ticket = 0;

function showPoint(value, regime) {
  el('readout').value = Math.round(value);
  el('rpm').value = value;
  for (const b of loads)
    b.setAttribute('aria-pressed', String(Number(b.dataset.load) === Math.round(regime)));
}
function status(text) {
  el('state').textContent = text;
  el('power').textContent = playing ? 'Остановить' : 'Запустить';
}

function stop() {
  const turn = ++ticket;
  playing = false;
  auto = false;
  showPoint(rpm, load);
  status('Остановлен');
  if (gain && ctx.state === 'running') {
    gain.gain.setTargetAtTime(0, ctx.currentTime, 0.009);
    setTimeout(() => {
      if (turn === ticket && !playing) ctx.suspend().catch(() => {});
    }, 85);
  }
}
function init() {
  if (!setup) {
    if (!window.AudioContext || !window.AudioWorkletNode) throw Error('audio worklet unavailable');
    ctx = new AudioContext();
    setup = Promise.all([
      ctx.audioWorklet.addModule('./worklet.js'),
      fetch('./timbre.json').then((r) => {
        if (!r.ok) throw Error('profile');
        return r.json();
      }),
    ])
      .then(([, profile]) => {
        processor = new AudioWorkletNode(ctx, 'granta-synth', {
          numberOfInputs: 0,
          outputChannelCount: [1],
          processorOptions: { profile, rpm, load },
        });
        gain = ctx.createGain();
        gain.gain.value = 0;
        processor.connect(gain).connect(ctx.destination);
        processor.port.onmessage = ({ data }) => {
          if (!playing || !auto) return;
          if (data.type === 'end') stop();
          else if (data.type === 'rpm') showPoint(data.rpm, data.load);
        };
        processor.onprocessorerror = () => {
          stop();
          const failed = ctx;
          setup = null;
          processor = gain = null;
          failed.close().catch(() => {});
          status('Доступны фрагменты ниже');
        };
      })
      .catch((error) => {
        const failed = ctx;
        setup = null;
        processor = gain = null;
        failed.close().catch(() => {});
        throw error;
      });
  }
  return setup;
}
async function start(sequence = false) {
  const turn = ++ticket;
  for (const clip of clips) clip.pause();
  playing = true;
  auto = sequence;
  status('Запуск…');
  try {
    const ready = init();
    await Promise.all([ready, ctx.resume()]);
    if (turn !== ticket) {
      if (!playing && ctx.state === 'running') ctx.suspend().catch(() => {});
      return;
    }
    gain.gain.setTargetAtTime(0.9, ctx.currentTime, 0.015);
    processor.port.postMessage(auto ? { type: 'run' } : { type: 'point', rpm, load });
    status(auto ? 'Разгон и переключение' : 'Звучит');
    if (!auto) showPoint(rpm, load);
  } catch {
    if (turn !== ticket) return;
    stop();
    status('Доступны фрагменты ниже');
    el('details').textContent =
      'Браузер не смог запустить синтез. Ниже можно послушать те же три нагрузки.';
  }
}
function manualPoint() {
  showPoint(rpm, load);
  if (playing) {
    auto = false;
    if (processor) {
      processor.port.postMessage({ type: 'point', rpm, load });
      status('Звучит');
    }
  }
}
for (const b of loads)
  b.onclick = () => {
    // Capture the current speed if a manual selection interrupts the scripted drive.
    if (auto) rpm = Number(el('rpm').value);
    load = Number(b.dataset.load);
    showPoint(rpm, load);
    if (playing) manualPoint();
    else start();
  };
el('power').onclick = () => (playing ? stop() : start());
el('run').onclick = () => start(true);
el('rpm').oninput = () => {
  rpm = Number(el('rpm').value);
  manualPoint();
};
el('reset').onclick = () => {
  rpm = 3000;
  manualPoint();
};
for (const clip of clips)
  clip.addEventListener('play', () => {
    stop();
    for (const other of clips) if (other !== clip) other.pause();
  });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (playing) stop();
    for (const clip of clips) clip.pause();
  }
});
