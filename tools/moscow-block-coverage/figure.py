"""Six actual block plans at a common scale. Positive game Z points down on its map."""
import math
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from shapely import orient_polygons
from shapely.affinity import scale, translate
from shapely.plotting import patch_from_polygon

from snapshot import OUT


def representatives(rows):
    ordered = sorted((r for r in rows if r['group']=='ordinary'), key=lambda r: (r['coverage'], r['id']))
    def nearest(q):
        n = q*(len(ordered)-1)
        lo, hi = math.floor(n), math.ceil(n)
        target = ordered[lo]['coverage']*(1-n+lo) + ordered[hi]['coverage']*(n-lo)
        return min(ordered, key=lambda r: (abs(r['coverage']-target), r['id']))
    return [nearest(q) for q in (.25, .5, .75)]


def draw(real, shapes, game, plans):
    selected = [representatives(real), representatives(game)]
    groups = [shapes, plans]
    span = 0
    for records, mapping in zip(selected, groups):
        for r in records:
            a,b,c,d = mapping[r['id']][0].bounds
            span = max(span, c-a, d-b)
    span = 1.12*span
    fig, grid = plt.subplots(2, 3, figsize=(11, 8))
    fig.patch.set_facecolor('#ffffff')
    fig.subplots_adjust(left=.055, right=.97, top=.84, bottom=.125, hspace=.45, wspace=.08)
    fig.text(.055,.949,'Площадь под корпусами',size=23,weight='bold',color='#1c3442')
    fig.text(.056,.906,'Кварталы у нижнего квартиля, медианы и верхнего квартиля каждой выборки.',
             size=12,color='#43535e')
    for row, (records, mapping) in enumerate(zip(selected, groups)):
        for ax, r in zip(grid[row], records):
            poly, built = mapping[r['id']]
            x0,y0,x1,y1=poly.bounds
            for geometry, fill, edge, lw in [(poly,'#f3eddf','#69665f',1.25),(built,'#36566b','#294658',.35)]:
                g = translate(geometry,-(x0+x1)/2,-(y0+y1)/2)
                if row:
                    g = scale(g, xfact=1, yfact=-1, origin=(0,0))
                ax.add_patch(patch_from_polygon(orient_polygons(g), facecolor=fill, edgecolor=edge, lw=lw))
            ax.set(xlim=(-span/2,span/2),ylim=(-span/2,span/2),aspect='equal')
            ax.axis('off')
            label = 'Москва · '+r['id'] if not row else 'Игра · '+r['id'].replace('/',' / ')
            pct = f"{r['coverage']:.1f}".replace('.',',')
            ha = f"{r['land']/10000:.2f}".replace('.',',')
            ax.set_title(f'{label}\n{pct}%   ·   {ha} га',fontsize=10,color='#203d50',pad=2)
    ax=grid[1,0]
    ax.plot([-span/2,-span/2+50],[-span*.56]*2,color='#213a49',lw=2.4,clip_on=False)
    ax.text(-span/2+25,-span*.61,'50 м',ha='center',va='top',fontsize=9)
    fig.text(.055,.055,'Один масштаб во всех шести планах. Светлый контур — граница по осям улиц, синий — пятно зданий.',
             fontsize=10,color='#354955')
    fig.text(.055,.027,'Москва © участники OpenStreetMap, ODbL 1.0. Игра — геометрия сборки 84f4c3b.',
             fontsize=9,color='#53636c')
    fig.savefig(OUT / 'plans.png',dpi=155,facecolor='white')
    plt.close(fig)
