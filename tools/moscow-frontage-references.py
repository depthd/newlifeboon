"""Estimate street enclosure from three public OSM extracts. Python 3, standard library.

Usage: python3 tools/moscow-frontage-references.py /tmp/lifeboon-osm
OSM ways belonging to a multipolygon may be open. Cast against their real
edges, never an invented segment from the last node back to the first.
"""
import collections
import json
import math
from pathlib import Path
import sys
import urllib.request
import xml.etree.ElementTree as ET

AREAS = {
    'center': ('37.6278,55.7566,37.6520,55.7685', {
        'Мясницкая улица', 'Кривоколенный переулок', 'Архангельский переулок', 'Потаповский переулок',
        'улица Покровка', 'улица Маросейка', 'улица Чаплыгина', 'Девяткин переулок', 'Сверчков переулок',
        'Банковский переулок', 'Костянский переулок', 'Бобров переулок', 'Милютинский переулок', 'Фуркасовский переулок',
    }),
    'micro': ('37.5945,55.6215,37.6115,55.6305', {
        'Чертановская улица', 'Сумской проезд', 'Сумская улица', 'Кировоградская улица', 'Днепропетровская улица',
    }),
    'estate': ('37.6250,55.6975,37.6460,55.7085', {
        'улица Архитектора Гинзбурга', 'улица Архитектора Голосова', 'улица Архитектора Леонидова',
        'улица Архитектора Мельникова', 'улица Архитектора Щусева', 'улица Родченко', 'Зиловский бульвар',
    }),
}
LIMIT = 60
HIGHWAYS = {'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street'}


def tags(element):
    return {t.get('k'): t.get('v') for t in element.findall('tag')}


def boxes(a, b):
    for x in range(math.floor(min(a[0], b[0]) / 32), math.floor(max(a[0], b[0]) / 32) + 1):
        for y in range(math.floor(min(a[1], b[1]) / 32), math.floor(max(a[1], b[1]) / 32) + 1):
            yield x, y


def measure(source, names):
    root = ET.parse(source).getroot()
    bounds = root.find('bounds')
    lon = float(bounds.get('minlon'))
    lat = float(bounds.get('minlat'))
    xscale = 111320 * math.cos(math.radians(lat + 0.004))

    def metres(lng, latitude):
        return xscale * (float(lng) - lon), 111132 * (float(latitude) - lat)

    width, height = metres(bounds.get('maxlon'), bounds.get('maxlat'))
    nodes = {n.get('id'): metres(n.get('lon'), n.get('lat')) for n in root.findall('node')}
    outlines = set()
    for relation in root.findall('relation'):
        t = tags(relation)
        if t.get('building', 'no') != 'no' or t.get('type') == 'building':
            outlines.update(m.get('ref') for m in relation.findall('member')
                            if m.get('role') in ('outer', 'outline') and m.get('type') == 'way')
    streets = []
    walls = collections.defaultdict(list)
    for way in root.findall('way'):
        t = tags(way)
        points = [nodes[n.get('ref')] for n in way.findall('nd')]
        if t.get('highway') in HIGHWAYS and t.get('name') in names:
            streets.extend(zip(points, points[1:]))
        if t.get('building', 'no') not in ('no', 'roof', 'construction') or way.get('id') in outlines:
            for a, b in zip(points, points[1:]):
                for cell in boxes(a, b):
                    walls[cell].append((a, b))
    results = []
    for a, b in streets:
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dy)
        parts = math.ceil(length / 10)
        for j in range(parts):
            fraction = (j + 0.5) / parts
            px, py = a[0] + fraction * dx, a[1] + fraction * dy
            for side in (-1, 1):
                nx, ny = -dy * side / length, dx * side / length
                tip = (px + LIMIT * nx, py + LIMIT * ny)
                if any(not (0 <= x <= width and 0 <= y <= height) for x, y in ((px, py), tip)):
                    continue
                edges = {edge for k in boxes((px, py), tip) for edge in walls.get(k, [])}
                nearest = math.inf
                for c, d in edges:
                    vx, vy = d[0] - c[0], d[1] - c[1]
                    den = nx * vy - ny * vx
                    if abs(den) < 1e-8:
                        continue
                    x, y = c[0] - px, c[1] - py
                    distance = (x * vy - y * vx) / den
                    along = (x * ny - y * nx) / den
                    if 0 < distance <= LIMIT and 0 <= along <= 1:
                        nearest = min(nearest, distance)
                results.append((nearest, length / parts))
    total = sum(weight for _, weight in results)
    cumulative = 0
    for distance, weight in sorted(results):
        cumulative += weight
        if cumulative >= total / 2:
            median = round(distance, 1) if math.isfinite(distance) else None
            break
    return {'samples': len(results), 'sideLengthKm': round(total / 1000, 2), 'medianFromStreetAxisM': median,
            'wallWithin15mPct': round(100 * sum(w for d, w in results if d <= 15) / total, 1),
            'openAt60mPct': round(100 * sum(w for d, w in results if d > LIMIT) / total, 1)}


if __name__ == '__main__':
    cache = Path(sys.argv[1])
    cache.mkdir(parents=True, exist_ok=True)
    for name, (bbox, names) in AREAS.items():
        source = cache / (bbox + '.osm')
        if not source.exists():
            url = 'https://api.openstreetmap.org/api/0.6/map?bbox=' + bbox
            req = urllib.request.Request(url, headers={'User-Agent': 'LifeBoon street survey (github.com/depthd/newlifeboon)'})
            with urllib.request.urlopen(req, timeout=60) as response:
                content = response.read()
            ET.fromstring(content)
            source.write_bytes(content)
        print(name, json.dumps(measure(source, names)))
