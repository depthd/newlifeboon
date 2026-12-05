import type { District } from './district.ts';
import { center } from './geometry.ts';
import { lookupYards } from './yard-link-lookup.ts';
import { isNumericYardAddress } from './places.ts';

/** Old URLs contain no release. Offer the actual surviving destinations when the
 * same ordinal meant different yards. Never silently land at an unrelated one. */
export async function selectYardAddress(plan: District, query: URLSearchParams, map: URL) {
  const address = query.get('place');
  if (!address?.startsWith('yard/')) return;
  const choices = isNumericYardAddress(address)
    ? lookupYards(plan, address, await import('./archive/yard-layouts.js'))
    : [{ place: plan.places.find(p => p.id === address), revisions: [] }];
  let selected = choices.length === 1 ? choices[0].place?.id : undefined;
  if (!selected) {
    const panel = document.getElementById('загрузка')!;
    const title = document.createElement('p');
    title.textContent = choices.length > 1 && choices.some(c => c.place)
      ? 'Этот адрес в разных сборках вёл к разным площадкам. Выберите двор.'
      : 'Площадка по этому адресу отсутствует в этом городе.';
    panel.replaceChildren(title);
    selected = await new Promise<string>(resolve => {
      for (const { place, revisions } of choices) {
        if (!place || place.yardIndex === undefined) continue;
        const at = center(plan.yards[place.yardIndex].poly);
        const link = document.createElement('a'), url = new URL(location.href);
        url.searchParams.set('place', place.id);
        link.href = url.href;
        link.textContent = `${place.label} · ${at.x.toFixed(1)}, ${at.z.toFixed(1)} м · ${revisions.join(', ')}`;
        link.onclick = e => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          resolve(place.id);
        };
        panel.append(link);
      }
      const back = document.createElement('a');
      back.href = map.href;
      back.textContent = 'Открыть карту города';
      panel.append(back);
    });
    title.textContent = 'Город загружается…';
    panel.replaceChildren(title);
  }
  if (selected !== address) {
    query.set('place', selected);
    const url = new URL(location.href);
    url.searchParams.set('place', selected);
    try { history.replaceState(null, '', url.href); } catch { /* Offline viewers may restrict history. */ }
  }
}
