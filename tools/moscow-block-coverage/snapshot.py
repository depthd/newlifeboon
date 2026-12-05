"""Freeze just the OSM geometry and classification tags used by the footprint survey."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import runpy
import urllib.request
import xml.etree.ElementTree as ET

BASE = Path(__file__).resolve().parents[2]
OUT = BASE / 'docs/moscow-block-coverage'
BBOX = runpy.run_path(str(BASE / 'tools/moscow-frontage-references.py'))['AREAS']['center'][0]
KEYS = set('type name highway area bridge tunnel layer access service leisure landuse building building:part '
           'building:min_level min_height location ruins construction man_made amenity'.split())


def tags(el):
    return {t.get('k'): t.get('v') for t in el.findall('tag') if t.get('k') in KEYS}


def green(t):
    return t.get('leisure') in ('park', 'garden') or t.get('landuse') == 'recreation_ground'


def relevant(t):
    return any(k in t for k in ('building', 'building:part', 'highway')) or green(t) or t.get('man_made') == 'canopy'


def fetch(path):
    req = urllib.request.Request('https://api.openstreetmap.org/api/0.6/' + path,
                                 headers={'User-Agent': 'LifeBoon footprint survey (github.com/depthd/newlifeboon)'})
    with urllib.request.urlopen(req, timeout=90) as response:
        return response.read()


def snapshot(raw, *, allow_wider=False):
    root = ET.fromstring(raw)
    bounds = root.find('bounds')
    wanted = list(map(float, BBOX.split(',')))
    actual = [float(bounds.get(k)) for k in ('minlon','minlat','maxlon','maxlat')]
    if allow_wider:
        assert actual[0] <= wanted[0] and actual[1] <= wanted[1] and actual[2] >= wanted[2] and actual[3] >= wanted[3]
    else:
        assert wanted == actual
    ways = {int(e.get('id')): e for e in root.findall('way')}
    rels = {int(e.get('id')): e for e in root.findall('relation')}
    nodes = {int(n.get('id')): n for n in root.findall('node')}
    used = {i for i, e in ways.items() if relevant(tags(e))}
    records = {}
    pending = []
    for i, e in rels.items():
        t = tags(e)
        if t.get('type') == 'building' or t.get('type') == 'multipolygon' and (relevant(t) or any(
            tags(ways[int(m.get('ref'))]).get('building') for m in e.findall('member')
            if m.get('role') == 'outer' and m.get('type') == 'way' and int(m.get('ref')) in ways)):
            pending.append(i)
    while pending:
        i = pending.pop()
        if i in records:
            continue
        if i not in rels:
            rels[i] = ET.fromstring(fetch(f'relation/{i}')).find('relation')
        e = rels[i]
        t = tags(e)
        roles = ('outline',) if t.get('type') == 'building' else ('outer', 'inner', '')
        members = [[m.get('type'), int(m.get('ref')), m.get('role')] for m in e.findall('member') if m.get('role') in roles]
        records[i] = [t, members]
        for kind, ref, role in members:
            if kind == 'way':
                used.add(ref)
            elif kind == 'relation':
                pending.append(ref)
            else:
                raise ValueError((i, kind, role))

    def complete(ids, dest, kind):
        missing = sorted(ids - dest.keys())
        for begin in range(0, len(missing), 150):
            query = ','.join(map(str, missing[begin:begin + 150]))
            for e in ET.fromstring(fetch(f'{kind}s?{kind}s={query}')).findall(kind):
                dest[int(e.get('id'))] = e
        assert ids <= dest.keys()
        return len(missing)

    missing_ways = complete(used, ways, 'way')
    data = {i: [tags(ways[i]), [int(n.get('ref')) for n in ways[i].findall('nd')]] for i in sorted(used)}
    refs = {ref for t, line in data.values() for ref in line}
    missing_nodes = complete(refs, nodes, 'node')
    return {'bbox': BBOX, 'sourceSha256': hashlib.sha256(raw).hexdigest(),
            'licence': '© OpenStreetMap contributors, ODbL 1.0', 'completedWays': missing_ways,
            'completedNodes': missing_nodes, 'relations': dict(sorted(records.items())), 'ways': data,
            'nodes': {i: [float(nodes[i].get('lon')), float(nodes[i].get('lat'))] for i in sorted(refs)}}


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--xml', type=Path, help='optional cached map response for the preset bbox')
    opt = args.parse_args()
    src = opt.xml.read_bytes() if opt.xml else fetch('map?bbox=' + BBOX)
    data = snapshot(src)
    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
    (OUT / 'pokrovka.osm.json.gz').write_bytes(gzip.compress(raw, mtime=0))
    print(len(data['ways']), 'ways;', len(data['relations']), 'relations;', data['completedWays'], 'fetched ways')
