import type { District } from './district.ts';
import type { P } from './geometry.ts';

type Options = {
  plan: District;
  where: () => P | null;
  pause: (on: boolean) => void;
  walk: (params: URLSearchParams) => boolean;
};

/** A player can consult the plan without discarding the generated city or their car. */
export function installCityMap(anchor: HTMLAnchorElement, options: Options) {
  anchor.addEventListener('click', (event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const dialog = document.createElement('dialog'),
      frame = document.createElement('iframe'),
      close = document.createElement('button');
    dialog.style.cssText =
      'position:fixed;inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#eef0e7';
    dialog.setAttribute('aria-label', 'План города');
    frame.title = 'План Москвы';
    frame.style.cssText = 'width:100%;height:100%;border:0';
    close.textContent = 'Вернуться в игру · Esc';
    close.style.cssText = 'position:absolute;right:14px;bottom:14px;padding:8px 14px;z-index:2';
    dialog.append(frame, close);
    document.body.append(dialog);
    const url = new URL(anchor.href),
      outerOrigin = location.protocol === 'file:' ? '*' : location.origin;
    url.searchParams.set('embedded', '1');
    const controller = new AbortController(),
      signal = controller.signal;
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      controller.abort();
      dialog.close();
      dialog.remove();
      options.pause(false);
    };
    close.onclick = finish;
    dialog.addEventListener(
      'cancel',
      (e) => {
        e.preventDefault();
        finish();
      },
      { signal },
    );
    window.addEventListener(
      'message',
      (e) => {
        if (e.source !== frame.contentWindow || (outerOrigin !== '*' && e.origin !== location.origin)) return;
        if (e.data?.type === 'city-map-ready') {
          frame.contentWindow!.postMessage(
            { type: 'city-map-plan', plan: options.plan, position: options.where() },
            outerOrigin,
          );
        } else if (e.data?.type === 'city-map-close') finish();
        else if (e.data?.type === 'city-map-visit' && typeof e.data.search === 'string') {
          const target = new URLSearchParams(e.data.search);
          if (
            String(options.plan.seed) !== target.get('seed') ||
            options.plan.mode !== target.get('mode') ||
            (target.get('landscape') ?? 'auto') !== options.plan.landscape ||
            target.has('street')
          ) {
            const next = new URL('./index.html', location.href);
            next.search = target.toString();
            finish();
            location.assign(next.href);
            return;
          }
          finish();
          if ((target.has('place') || target.has('building')) && options.walk(target)) {
            const url = new URL(location.href);
            for (const key of ['place', 'building', 'door', 'look', 'street', 'along', 'direction']) {
              const value = target.get(key);
              if (value === null) url.searchParams.delete(key);
              else url.searchParams.set(key, value);
            }
            try { history.replaceState(null, '', url.href); } catch { /* Offline viewers may restrict history. */ }
          }
        }
      },
      { signal },
    );
    options.pause(true);
    dialog.showModal();
    frame.src = url.href;
  });
}
