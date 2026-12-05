"""Compare two outputs of moscow-court-volume-survey.mjs --blocks."""
import argparse
import csv
import json
from pathlib import Path
from statistics import median, quantiles

import matplotlib.pyplot as plt
from matplotlib.lines import Line2D
from matplotlib.patches import Patch, Polygon


def load(directory):
    rows = {}
    for filename in sorted(directory.glob('*-blocks.json')):
        city = json.loads(filename.read_text())
        for row in city['rows']:
            rows[city['seed'], row['id']] = row
    if not rows:
        raise ValueError(f'No block survey in {directory}')
    return rows


def percent(n):
    return f'{n:.1f}'.replace('.', ',')


def coverage(row):
    return 100 * row['built'] / row['land']


def wall(row):
    return 100 * row['front'] / row['eligible']


def points(poly):
    return [(v['x'], v['z']) for v in poly]


def draw(ax, row, scale):
    def polygon(poly, colour, **kwargs):
        ax.add_patch(Polygon(points(poly), closed=True, facecolor=colour, **kwargs))

    polygon(row['outline'], '#f4efe4', edgecolor='#a59c8d', linestyle=(0, (4, 3)), linewidth=1)
    for yard in row['yards']:
        polygon(yard, '#bac79f', linewidth=0)
    for a, b in row['drives']:
        ax.plot([a['x'], b['x']], [a['z'], b['z']], color='#acb5b8', linewidth=2.2, solid_capstyle='round')
    for h in row['houses']:
        polygon(h['poly'], '#a55a40' if len(h['poly']) > 4 else '#5b6065',
                edgecolor='#fffaf1', linewidth=0.5)
    for bay in row['parking']:
        polygon(bay, '#6d99ad', linewidth=0)
    xs, zs = zip(*points(row['outline']))
    x, z = (min(xs) + max(xs)) / 2, (min(zs) + max(zs)) / 2
    ax.set_xlim(x - scale, x + scale)
    ax.set_ylim(z + scale * .73, z - scale * .73)
    ax.set_aspect('equal')
    ax.axis('off')
    ax.set_title(f"{percent(coverage(row))}% под корпусами   ·   {percent(wall(row))}% фронта",
                 size=11, loc='left', color='#403e3a', pad=2)


def main(before_path, after_path, output):
    before, after = load(before_path), load(after_path)
    if before.keys() != after.keys() or any(v['outline'] != before[k]['outline'] for k, v in after.items()):
        raise ValueError('Different blocks or street axes')
    output.mkdir(parents=True, exist_ok=True)
    with (output / 'blocks.csv').open('w', newline='') as f:
        writer = csv.writer(f, lineterminator='\n')
        writer.writerow(['seed', 'block', 'land_m2', 'eligible_front_m', 'built_before_m2', 'built_after_m2',
                         'cover_before_pct', 'cover_after_pct', 'wall_before_m', 'wall_after_m',
                         'wall_before_pct', 'wall_after_pct', 'bays_before', 'bays_after'])
        for key in sorted(after):
            a, b = before[key], after[key]
            writer.writerow([*key, round(b['land'], 2), round(b['eligible'], 2),
                             round(a['built'], 2), round(b['built'], 2), round(coverage(a), 4),
                             round(coverage(b), 4), round(a['front'], 2), round(b['front'], 2),
                             round(wall(a), 4), round(wall(b), 4), len(a['parking']), len(b['parking'])])

    order = sorted(after, key=lambda k: coverage(after[k]))
    chosen = [order[0], order[len(order)//2], order[-1]]
    fig = plt.figure(figsize=(14, 8), facecolor='#fffaf1')
    gs = fig.add_gridspec(2, 3, left=.08, right=.985, bottom=.105, top=.79, wspace=.10, hspace=.24)
    fig.text(.035, .943, 'Исторический центр в границах осей улиц', fontsize=26, weight='bold', color='#302e2a')
    fig.text(.035, .892, 'Три из 53 кварталов, выбранные по доле застройки после калибровки. Масштаб одинаков.',
             fontsize=13, color='#625c53')
    extents = []
    for key in chosen:
        xs, zs = zip(*points(after[key]['outline']))
        extents.append(max(max(xs)-min(xs), (max(zs)-min(zs))/.73))
    scale = max(extents)*.535
    for j, (key, title) in enumerate(zip(chosen, ['Минимум', 'Медиана', 'Максимум'])):
        for i, data in enumerate([before, after]):
            ax = fig.add_subplot(gs[i, j])
            draw(ax, data[key], scale)
            if not i:
                fig.text(ax.get_position().x0, .824, f'{title}  ·  квартал {key[1]}',
                         fontsize=15, color='#302e2a', weight='bold')
            if i == 1 and j == 2:
                left, right = ax.get_xlim()
                bottom, top = ax.get_ylim()
                x, z = right - 58, bottom - 4
                ax.plot([x, x + 50], [z, z], color='#34332f', linewidth=2)
                ax.text(x + 25, z-4, '50 м', ha='center', size=9)
    for label, y in [('До', .628), ('После', .243)]:
        fig.text(.02, y, label, fontsize=15, color='#5c5650', weight='bold', rotation=90)
    handles = [Patch(color='#a55a40', label='Угловой дом с крыльями'),
               Patch(color='#5b6065', label='Другие корпуса'), Patch(color='#bac79f', label='Сад'),
               Line2D([], [], color='#acb5b8', linewidth=3, label='Дворовый проезд'),
               Patch(color='#6d99ad', label='Машино-место')]
    fig.legend(handles=handles, loc='lower center', bbox_to_anchor=(.5, .012), ncol=5, frameon=False, fontsize=10)
    fig.savefig(output / 'comparison.png', dpi=140, facecolor=fig.get_facecolor())
    plt.close(fig)
    for label, sample in [('До', before), ('После', after)]:
        rows = list(sample.values())
        pct = [coverage(r) for r in rows]
        q1, _, q3 = quantiles(pct, n=4, method='inclusive')
        print(label, 'площадь, м²', round(sum(r['built'] for r in rows)), 'доля',
              percent(100*sum(r['built'] for r in rows)/sum(r['land'] for r in rows)),
              'min/Q1/med/Q3/max', [round(v, 2) for v in (min(pct), q1, median(pct), q3, max(pct))],
              'у тротуара, м', round(sum(r['front'] for r in rows)), 'мест', sum(len(r['parking']) for r in rows))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ['before', 'after', 'output']:
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    main(args.before, args.after, args.output)
