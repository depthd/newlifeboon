import canopyUrl from './assets/forest-canopy.webp?inline';
import { вырастить, type Вид } from '../растения/дерево.ts';

import { plantKinds, seeded, VARIANTS } from './forest-setting.ts';

const W = 384,
  H = 512;

function deciduous(c: CanvasRenderingContext2D, species: Вид, variant: number) {
  const tree = вырастить(species, 24 + 19 * variant);
  const maxY = Math.max(...tree.ветки.map((b) => b.точки.at(-1)!.y), ...tree.листья.map((l) => l.y));
  const scale = Math.min((H - 10) / (maxY + 0.24), (W - 12) / (2 * tree.размах + 0.8));
  const px = (x: number) => W / 2 + x * scale;
  const py = (y: number) => H - 3 - y * scale;
  const rng = seeded(41 + variant);
  // Painter's order is baked once per crown. Branches weave between leaf sprays.
  const strokes: { depth: number; paint: () => void }[] = [];
  for (const branch of tree.ветки) {
    for (let k = 1; k < branch.точки.length; k++) {
      const a = branch.точки[k - 1],
        b = branch.точки[k];
      const width = Math.max(0.52, (a.радиус + b.радиус) * scale);
      strokes.push({
        depth: (a.z + b.z) / 2,
        paint: () => {
          c.lineCap = 'round';
          c.lineWidth = width;
          c.strokeStyle = species === 'берёза' && branch.уровень < 2 ? '#a7ab98' : '#504c39';
          c.beginPath();
          c.moveTo(px(a.x), py(a.y));
          c.lineTo(px(b.x), py(b.y));
          c.stroke();
          if (width > 3.5) {
            c.lineWidth = width * 0.32;
            c.strokeStyle = '#66695c';
            c.beginPath();
            c.moveTo(px(a.x) + width * 0.25, py(a.y));
            c.lineTo(px(b.x) + width * 0.25, py(b.y));
            c.stroke();
            if (species === 'берёза')
              for (let j = 0; j < 4; j++) {
                const t = rng();
                c.fillStyle = '#484a3f';
                c.fillRect(
                  px(a.x + (b.x - a.x) * t) - width * 0.38,
                  py(a.y + (b.y - a.y) * t),
                  width * (0.19 + 0.45 * rng()),
                  0.7 + rng(),
                );
              }
          }
        },
      });
    }
  }
  for (const l of tree.листья) {
    const radius = scale * l.длина * (species === 'рябина' ? 0.74 : 0.8);
    const lit = 0.3 + (0.35 * l.y) / maxY - (0.17 * l.x) / tree.размах + 0.18 * l.nz + 0.25 * rng();
    const hue = species === 'берёза' ? 42 + 28 * rng() : 60 + 24 * rng();
    const color = 'hsl(' + hue + ', ' + (24 + 15 * rng()) + '%, ' + (13 + 33 * lit) + '%)';
    strokes.push({
      depth: l.z,
      paint: () => {
        c.fillStyle = color;
        c.beginPath();
        c.ellipse(
          px(l.x),
          py(l.y),
          radius * (0.54 + 0.25 * Math.abs(l.nx)),
          radius * (0.8 + 0.22 * Math.abs(l.ny)),
          l.nx * 1.1,
          0,
          Math.PI * 2,
        );
        c.fill();
      },
    });
  }
  strokes.sort((a, b) => a.depth - b.depth);
  for (const s of strokes) s.paint();
}

function herbs(c: CanvasRenderingContext2D, fern: boolean, v: number) {
  const r = seeded(337 + v),
    ground = H - 3;
  const fronds = fern ? 20 : 95;
  for (let i = 0; i < fronds; i++) {
    const a = 2 * Math.PI * r(),
      reach = Math.cos(a) * (38 + r() * 140);
    const height = fern ? 88 + 165 * r() : 105 + 230 * r(),
      base = W / 2 + (r() - 0.5) * (fern ? 17 : 63);
    const color =
      'hsl(' + (fern ? 79 + r() * 18 : 49 + r() * 30) + ',' + (22 + r() * 20) + '%,' + (21 + r() * 24) + '%)';
    c.strokeStyle = color;
    c.fillStyle = color;
    c.lineWidth = fern ? 2.8 : 1.9 + r() * 2;
    c.beginPath();
    c.moveTo(base, ground);
    c.quadraticCurveTo(base + reach * 0.22, ground - height * 1.4, base + reach, ground - height * 0.72);
    c.stroke();
    if (fern)
      for (let j = 2; j < 19; j++) {
        const t = j / 19,
          x = base + reach * (0.44 * t + 0.56 * t * t),
          y = ground - height * (2.8 * t - 2.08 * t * t),
          l = (3 + 11 * Math.sin(t * Math.PI)) * (0.7 + r() * 0.43);
        for (const sign of [-1, 1]) {
          c.beginPath();
          c.moveTo(x, y);
          c.quadraticCurveTo(x + sign * l * 0.7, y - 1, x + sign * l, y - l * 0.66);
          c.lineTo(x, y - 2.5);
          c.fill();
        }
      }
  }
}

/** The shrubs in the rear rows use the project's branching skeletons. The
 * taller foreground trees use photographic-style cutouts in the same atlas. */
export function forestAtlas(upload: () => void) {
  const atlas = document.createElement('canvas');
  atlas.width = W * plantKinds.length;
  atlas.height = H * VARIANTS;
  const c = atlas.getContext('2d')!;
  const image = new Image();
  image.onload = () => {
    for (const [index, kind] of plantKinds.entries()) {
      const cell = ['pine', 'birch', 'spruce', 'rowan'].indexOf(kind);
      if (cell < 0) continue;
      for (let v = 0; v < VARIANTS; v++) {
        if (v === 2 && (kind === 'birch' || kind === 'rowan')) continue;
        c.save();
        c.translate(W * index, H * v);
        c.clearRect(0, 0, W, H);
        if (v === 1) {
          c.translate(W, 0);
          c.scale(-1, 1);
        }
        c.drawImage(image, cell * W, 0, W, H, 0, 0, W, H);
        c.restore();
      }
    }
    upload();
  };
  image.src = canopyUrl;
  for (const [index, kind] of plantKinds.entries())
    for (let v = 0; v < VARIANTS; v++) {
      c.save();
      c.translate(W * index, H * v);
      c.beginPath();
      c.rect(1, 1, W - 2, H - 2);
      c.clip();
      if (v === 2 && (kind === 'birch' || kind === 'rowan'))
        deciduous(c, kind === 'birch' ? 'берёза' : 'рябина', v);
      else if (kind === 'fern' || kind === 'sedge') herbs(c, kind === 'fern', v);
      c.restore();
    }
  return atlas;
}
