export function kirovTour(query: URLSearchParams, seed: number) {
  const panel = document.createElement('details');
  panel.className = 'kirov-tour';
  const summary = document.createElement('summary');
  summary.textContent = 'Дворы Москвы · точки обзора';
  panel.append(summary);
  const views = [
    ['gate', 'За рулём · въезд'],
    ['drive', 'За рулём · двор'],
    ['junction', 'За рулём · дальний конец проезда'],
    ['street', 'За рулём · улица'],
    ['walk', 'Пешком · подъезд'],
    ['play', 'Пешком · площадка'],
    ['court', 'Пешком · площадка напротив дома'],
    ['alley', 'Пешком · вдоль палисадников'],
    ['playGate', 'Пешком · вход на детскую площадку'],
    ['estateStreet', 'Современный ЖК · с улицы'],
    ['estateWalk', 'Современный ЖК · внутри двора'],
  ];
  const active = query.get('yardView') ?? 'gate';
  function link(label: string, view: string, nextSeed: number) {
    const a = document.createElement('a');
    const url = new URL(location.href);
    url.search = new URLSearchParams({ quarter: query.get('quarter') ?? (document.querySelector('meta[name=five-storey-demo]') ? 'five-storey' : 'kirov'), yardView: view, seed: String(nextSeed) }).toString();
    a.href = url.href;
    a.textContent = label;
    if (view === active && seed === nextSeed) a.setAttribute('aria-current', 'location');
    panel.append(a);
  }
  for (const [view, label] of views) link(label, view, seed);
  link('Другой вариант двора', active, crypto.getRandomValues(new Uint32Array(1))[0]);
  const help = document.createElement('small');
  help.textContent = 'W — газ, A/D — руль, пробел — тормоз. E — выйти или сесть. Пешком — WASD и мышь.';
  panel.append(help);
  const settings = document.createElement('button');
  settings.textContent = 'Панель игры';
  settings.onclick = () => {
    document.body.classList.toggle('kirov-controls');
    panel.open = false;
  };
  panel.append(settings);
  const style = document.createElement('style');
  style.textContent = `
    body.kirov-demo:not(.kirov-controls) .layer {display:none}
    .kirov-tour {position:fixed;right:14px;bottom:14px;z-index:90;max-width:min(275px,85vw);
      color:#fbfaf4;background:#1a2224eb;font:14px/1.45 system-ui,sans-serif;border-radius:6px;padding:8px 12px}
    .kirov-tour summary,.kirov-tour a,.kirov-tour button {cursor:pointer}
    .kirov-tour a,.kirov-tour small,.kirov-tour button {display:block;margin:7px 0}
    .kirov-tour a {color:#ebf1fa;text-decoration:none}
    .kirov-tour a[aria-current],.kirov-tour a:hover {color:#f3c980;text-decoration:underline}
    .kirov-tour small {color:#c4cbd0}
    .kirov-tour button {color:inherit;background:transparent;border:1px solid #718183;border-radius:3px;padding:3px 8px}`;
  document.head.append(style);
  document.body.classList.add('kirov-demo');
  document.body.append(panel);
}
