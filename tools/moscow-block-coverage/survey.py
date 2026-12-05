"""Measure physical footprint inside every complete street face; dependencies in the adjacent report."""
from collections import defaultdict
import argparse
import csv
import gzip
import json
import math
from pathlib import Path

from pyproj import Transformer
from shapely import get_parts, make_valid, polygonize_full, segmentize, union_all
from shapely.geometry import LineString, Polygon, box
from shapely.ops import transform
from shapely.strtree import STRtree

from snapshot import OUT, green, snapshot

ROADS = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary'}
ROADS |= {k + '_link' for k in ROADS} | {'residential', 'living_street', 'unclassified'}
PROJECT = Transformer.from_crs(4326, 32637, always_xy=True)
INVERSE = Transformer.from_crs(32637, 4326, always_xy=True)


def category(t):
    b = t.get('building')
    if b and b != 'no':
        if b == 'construction' or t.get('construction') not in (None, 'no'):
            return 'construction'
        if b in ('roof', 'canopy', 'carport'):
            return 'roof'
        if (b in ('ruins', 'bridge', 'underground') or t.get('ruins') == 'yes' or
                t.get('location') in ('underground', 'indoor', 'overground') or
                any(float(t.get(k, 0)) > 0 for k in ('building:min_level', 'min_height'))):
            return 'other'
        return 'built'
    if t.get('man_made') == 'canopy':
        return 'roof'
    if t.get('building:part') not in ('no', None):
        return 'parts'
    return 'park' if green(t) else None


def polygons(g):
    if g.geom_type == 'Polygon':
        yield g
    elif g.geom_type in ('MultiPolygon', 'GeometryCollection'):
        for part in g.geoms:
            yield from polygons(part)


def osm_geometry(source):
    nodes = {int(i): PROJECT.transform(*pair) for i, pair in source['nodes'].items()}
    ways = {int(i): (t, LineString([nodes[j] for j in refs])) for i, (t, refs) in source['ways'].items()}
    rels = {int(i): rec for i, rec in source['relations'].items()}
    layers = defaultdict(list)
    repaired = []
    suppressed = set()
    for i, (t, members) in rels.items():
        direct = [ref for kind, ref, role in members if kind == 'way' and role != 'inner']
        if t['type'] == 'building':
            # Outlines with their own tags are handled by the individual way or multipolygon.
            # A relation can also describe its outline solely by several open, untagged ways.
            if not direct or all(category(ways[ref][0]) for ref in direct):
                continue
            group = 'built'
        else:
            group = category(t)
            if group is None:
                groups = {category(ways[ref][0]) for ref in direct} - {None}
                if len(groups) != 1:
                    continue
                group = groups.pop()
        rings = defaultdict(list)
        for kind, ref, role in members:
            if kind != 'way':
                raise ValueError(f'Unsupported nested ring in r{i}')
            rings['inner' if role == 'inner' else 'outer'].append(ways[ref][1])
            if role != 'inner':
                suppressed.add((ref, group))
        shell, holes = [], []
        for role, lines in rings.items():
            faces, cuts, dangles, invalid = polygonize_full(lines)
            if any(not x.is_empty for x in (cuts, dangles, invalid)):
                raise ValueError(f'Unclosed {role} in r{i}')
            (holes if role == 'inner' else shell).extend(Polygon(p.exterior) for p in faces.geoms)
        subtract = defaultdict(list)
        for hole in holes:
            parent = min((n for n, s in enumerate(shell) if s.covers(hole)), key=lambda n: shell[n].area)
            subtract[parent].append(hole)
        shape = union_all([s.difference(union_all(subtract[n])) for n, s in enumerate(shell)])
        layers[group].append((f'r{i}', shape))
    for i, (t, line) in ways.items():
        group = category(t)
        if group is None or (i, group) in suppressed:
            continue
        if not line.is_closed:
            raise ValueError(f'Unclosed footprint w{i}')
        shape = Polygon(line.coords)
        if not shape.is_valid:
            repaired.append(f'w{i}')
            shape = union_all(list(polygons(make_valid(shape))))
        layers[group].append((f'w{i}', shape))
    return ways, layers, repaired


def street_faces(ways, frame, service=False):
    roads, names = [], []
    for i, (t, line) in ways.items():
        h = t.get('highway')
        extra = (service and h == 'service' and t.get('name') and not t.get('service')
                 and t.get('access') not in ('private', 'no'))
        if h not in ROADS and not (h == 'pedestrian' and t.get('name')) and not extra:
            continue
        if (t.get('area') == 'yes' or t.get('layer', '0') != '0' or
                any(t.get(k) not in (None, 'no') for k in ('bridge', 'tunnel'))):
            continue
        clipped = line.intersection(frame)
        if clipped.length:
            roads.append(clipped)
            names.append((i, t.get('name', '')))
    faces, *_ = polygonize_full(list(get_parts(union_all([frame.boundary, *roads]))))
    tree = STRtree(roads)
    internal, edge = [], []
    for p in faces.geoms:
        if p.boundary.distance(frame.boundary) < 0.02:
            edge.append(p)
            continue
        share = defaultdict(float)
        for idx in tree.query(p.boundary):
            length = p.boundary.intersection(roads[idx]).length
            if length > 0.01:
                i, name = names[idx]
                share[name or f'way/{i}'] += length
        internal.append((p, sorted(share, key=lambda n: (-share[n], n))))
    assert abs(sum(p.area for p in edge) + sum(p.area for p, _ in internal) - frame.area) < 0.02
    return sorted(internal, key=lambda pair: (-pair[0].centroid.y, pair[0].centroid.x)), edge, len(roads)


def narrow(poly):
    coords = list(poly.minimum_rotated_rectangle.exterior.coords)
    width = min(math.dist(a, b) for a, b in zip(coords, coords[1:]))
    return poly.area < 2500 or width < 20


def moscow(data, service=False):
    ways, layers, repaired = osm_geometry(data)
    frame = transform(PROJECT.transform, segmentize(box(*map(float, data['bbox'].split(','))), 0.001))
    faces, edge, roads = street_faces(ways, frame, service)
    merged = {k: union_all([g for _, g in layers[k]]) for k in ('built','park','construction','roof','other','parts')}
    sealed = union_all([Polygon(p.exterior) for p in polygons(merged['built'])]).difference(merged['built'])
    rows, outlines = [], {}
    for n, (poly, names) in enumerate(faces, 1):
        key = f'M{n:02}'
        shapes = {k: geom.intersection(poly) for k, geom in merged.items()}
        built = shapes['built']
        group = 'park' if shapes['park'].area >= 0.5 * poly.area else 'small' if narrow(poly) else 'ordinary'
        lon, lat = INVERSE.transform(poly.representative_point().x, poly.representative_point().y)
        rows.append(dict(id=key, group=group, land=poly.area, built=built.area, coverage=100*built.area/poly.area,
                         park=shapes['park'].area, enclosedOpen=sealed.intersection(poly).area, lon=lon, lat=lat, streets=' | '.join(names),
                         **{k: shapes[k].difference(built).area for k in ('roof','construction','other','parts')},
                         roofConstruction=union_all([shapes['roof'], shapes['construction']]).difference(built).area))
        outlines[key] = (poly, built)
    inventory = {k: len(v) for k,v in layers.items()}
    for k in ('built', 'park'):
        union_faces = union_all([p for p, _ in faces])
        geom = merged[k]
        holes = [Polygon(r).intersection(union_faces) for p in polygons(geom) for r in p.interiors]
        inventory[k+'InteriorRingsInFaces'] = sum(h.area > 0.01 for h in holes)
    return rows, outlines, {'roads':roads,'edgeFaces':len(edge),'edgeM2':sum(p.area for p in edge),
                             'frameM2':frame.area,'inventory':inventory,'repaired':repaired}


def game(cities):
    rows, outlines = [], {}
    checks = []
    for city in cities:
        axes = union_all([LineString(pair) for pair in city['axes']]).buffer(0.01)
        raw_m2 = outside = overlap = land = 0
        for b in city['blocks']:
            key = f"{city['seed']}/{b['id']}"
            block = Polygon(b['outline'])
            assert block.boundary.difference(axes).is_empty, key
            houses = [Polygon(r) for r in b['houses']]
            merged = union_all(houses)
            raw = sum(h.area for h in houses)
            raw_m2 += raw
            land += block.area
            overlap += raw - merged.area
            outside += merged.difference(block).area
            built = merged.intersection(block)
            rows.append(dict(id=key,group='small' if narrow(block) else 'ordinary',land=block.area,
                             built=built.area,coverage=100*built.area/block.area))
            outlines[key] = (block, built)
        orig = city['reported']
        assert len(city['blocks']) == orig['blocks']
        assert round(land) == orig['landM2'] and round(raw_m2) == orig['footprintM2'], city['seed']
        checks.append(dict(seed=city['seed'], rawM2=raw_m2, landM2=land, overlapM2=overlap, outsideM2=outside))
    return rows, outlines, checks


def summary(rows):
    if not rows:
        return {'n': 0}
    pct = sorted(r['coverage'] for r in rows)
    def quantile(q):
        at = (len(pct)-1)*q
        lo = math.floor(at)
        return pct[lo] + (pct[math.ceil(at)]-pct[lo])*(at-lo)
    sums = {k:sum(r[k] for r in rows) for k in ('land','built','park','enclosedOpen','roof','construction','roofConstruction','other','parts') if k in rows[0]}
    return dict(n=len(rows), **sums, weighted=100*sums['built']/sums['land'], min=pct[0], q1=quantile(.25),
                median=quantile(.5), q3=quantile(.75), max=pct[-1])


def groups(rows):
    return {'all':summary(rows), **{g:summary([r for r in rows if r['group']==g]) for g in ('ordinary','park','small')}}


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('game_json', type=Path)
    args.add_argument('--check-wider', type=Path, help='optional enclosing OSM XML for an edge completeness check')
    options = args.parse_args()
    data = json.loads(gzip.decompress((OUT / 'pokrovka.osm.json.gz').read_bytes()))
    real, outlines, info = moscow(data)
    simulated, plans, checks = game(json.loads(options.game_json.read_text()))
    # Repeat topology only when service roads qualify; the primary measurements are independent of this check.
    svc = [t['name'] for t, refs in data['ways'].values() if t.get('highway')=='service' and t.get('name')
           and not t.get('service') and t.get('access') not in ('no','private')]
    alt = groups(moscow(data, True)[0]) if svc else groups(real)
    ordinary = [r for r in real if r['group'] == 'ordinary']
    extra = {'withExistingFootprint': summary([r for r in ordinary if r['built'] > 0]),
             'excludingM05M10M15': summary([r for r in ordinary if r['id'] not in ('M05','M10','M15')]),
             'includingSmall': summary([r for r in real if r['group'] != 'park']),
             'noNamedBoulevardOnBoundary': summary([r for r in ordinary if 'бульвар' not in r['streets'].lower()])}
    report = dict(osm=groups(real), sensitivity=extra, game=groups(simulated), source=info, gameChecks=checks,
                  namedService={'names':svc,'ordinary':alt['ordinary']})
    (OUT / 'summary.json').write_text(json.dumps(report, indent=2, ensure_ascii=False)+'\n')
    for name, rows in [('moscow', real), ('game', simulated)]:
        with (OUT / (name+'.csv')).open('w', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=rows[0].keys(), lineterminator='\n')
            writer.writeheader()
            writer.writerows({k:round(v, 7) if isinstance(v,float) else v for k,v in r.items()} for r in rows)
    if options.check_wider:
        wide, _, _ = moscow(snapshot(options.check_wider.read_bytes(), allow_wider=True))
        assert len(wide) == len(real)
        for a,b in zip(real, wide):
            assert (a['id'],a['group']) == (b['id'],b['group'])
            assert all(abs(a[k]-b[k]) < 0.01 for k in ('land','built','park','roof','construction')), a['id']
        print('Wider extract agrees on', len(real), 'interior faces within 0.01 m².')
    from figure import draw
    draw(real, outlines, simulated, plans)
