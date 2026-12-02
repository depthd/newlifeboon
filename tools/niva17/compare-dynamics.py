"""Re-render the exact former and current game voices using held-out telemetry."""
import argparse
import hashlib
import io
import json
import subprocess
import tarfile
import tempfile
from pathlib import Path

import numpy as np
from acoustics import ROOT, SR, cadence, decode
from review import encode, fade, loudness, normalized, spectrum

BASE = '265897e06907742a509e6563a6c1132d7025b198'
INPUTS = {
    'uk': '52936eb76fd73fb40f8821a768d7fbb016eaf76914696f53163f6137f803d6d5',
    'reserve': '4fabebc13ecb7a6fa873e582e905e72a2338344490b9509aba9aed17c4553c6d',
    'adrian': 'f91705cf3e3933a669272b6320ca2de6209f142cd22915adfa531707ee606ebb',
}
# The middle portion reuses the independent dial readings from stock-check.py.
# At the ends the marked pointer is read directly from the same uncut shot.
UK_DIAL = [(128.8, 900), (129.0, 900), (129.2, 1100), (129.7, 1550),
           (130.2, 1600), (130.7, 1950), (131.2, 2100), (131.7, 2350),
           (132.2, 2600), (132.7, 2650), (133.2, 2600), (133.7, 2700),
           (134.2, 2950), (134.7, 3150), (135.2, 3100), (135.5, 2650),
           (135.8, 2100), (136.1, 1650), (136.4, 1400), (136.7, 1100),
           (137.0, 1000), (137.5, 900), (137.6, 900)]


def old_tree(work):
    files = ['package.json', 'src/audio/niva17', 'src/audio/tyres',
             'src/car/tread-motion.ts', 'tools/niva17/render.mjs']
    data = subprocess.check_output(['git', 'archive', BASE, *files], cwd=ROOT)
    tree = work / 'old'
    tree.mkdir()
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        archive.extractall(tree, filter='data')
    return tree


def controls(t, rpm, duration, throttle, load, gear):
    return {'rate': SR, 'duration': duration, 'points': [
        dict(t=round(float(s), 4), rpm=round(float(r)), throttle=throttle,
             load=load, gear=gear) for s, r in zip(t, rpm)]}


def render_pair(doc, trees, work, mode):
    request = work / 'input.json'
    request.write_text(json.dumps(doc))
    rendered = {}
    for key, tree in trees.items():
        raw = work / (key + '.f32')
        subprocess.run(['node', tree / 'tools/niva17/render.mjs', request, raw, mode], check=True)
        rendered[key] = np.fromfile(raw, '<f4').astype(float)
    return rendered


def envelope(pcm):
    n = SR // 10
    return 10 * np.log10(np.maximum(1e-14, np.mean(pcm[:len(pcm)//n*n].reshape(-1, n)**2, axis=1)))


def scores(ref, rendered):
    tracks = {'recording': ref, **rendered}
    env = envelope(ref)
    shape = spectrum(ref)
    out = {}
    for key, x in tracks.items():
        db = envelope(x)
        err = (db - np.median(db)) - (env - np.median(env))
        out[key] = {'envelope_mae_db': np.abs(err).mean(),
                    'p90_p10_db': np.percentile(db, 90)-np.percentile(db, 10),
                    'end_minus_start_db': db[-3:].mean()-db[:3].mean(),
                    'crest_db': 20*np.log10(abs(x).max()/np.sqrt(np.mean(x*x))),
                    'spectrum_mae_db': np.abs(shape - spectrum(x)).mean()}
        out[key] = {name: round(float(value), 3) for name, value in out[key].items()}
    return out


def cut(pcm, lo, hi):
    return pcm[round(lo*SR):round(hi*SR)]


def audition(path, tracks, rate):
    matched = normalized([fade(x, rate) for x in tracks], rate)
    gap = np.zeros(round(.45 * rate))
    pieces = [piece for track in matched for piece in (track, gap)]
    encode(path, np.concatenate(pieces[:-1]), rate)
    pcm = np.frombuffer(subprocess.check_output([
        'ffmpeg', '-v', 'error', '-i', path, '-ar', str(rate), '-ac', '1', '-f', 'f32le', '-']), '<f4')
    start = 0
    decoded_lufs = []
    for track in matched:
        decoded_lufs.append(loudness(pcm[start:start+len(track)], rate)[0])
        start += len(track) + len(gap)
    return decoded_lufs


def main(args):
    inputs = {}
    hashes = {}
    for key, digest in INPUTS.items():
        path = getattr(args, key)
        hashes[key] = hashlib.sha256(path.read_bytes()).hexdigest()
        if hashes[key] != digest and not (key == 'uk' and args.uk_alternate_encoding):
            raise ValueError(f'Unexpected file for {key} (SHA-256)')
        inputs[key] = decode(path)
    if not 138 <= len(inputs['uk']) / SR <= 139.5:
        raise ValueError('Expected the full UK dealer film, about 138.6 seconds')
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    rep = {'before_sha': BASE, 'scenes': {}, 'adrian_groups': {}, 'adrian_blocks': [],
           'source_sha256': hashes, 'decoded_pair_lufs': {}}
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        trees = {'before': old_tree(work), 'after': ROOT}
        rep['fixed_controls'] = {key: json.loads(subprocess.check_output(
            ['node', ROOT / 'tools/niva17/transition-check.mjs', tree])) for key, tree in trees.items()}

        def compare(name, ref, doc, mode):
            pair = render_pair(doc, trees, work, mode)
            rep['scenes'][name] = scores(ref, pair)
            return pair

        idle = cut(inputs['uk'], 76.6, 77.8)
        compare('uk-idle', idle, controls([0], [850], len(idle)/SR, .03, .04, 0), 'cabin')
        t, rpm = np.array(UK_DIAL).T
        doc = controls(t-t[0], rpm, t[-1]-t[0], .28, .18, 0)
        ref = cut(inputs['uk'], t[0], t[-1])
        pair = render_pair(doc, trees, work, 'cabin')
        for name, lo, hi in [('pickup', 128.8, 131.2), ('rise', 129.2, 135.2), ('lift', 135.2, 137.6)]:
            sub = {k: cut(v, lo-t[0], hi-t[0]) for k, v in pair.items()}
            rep['scenes']['uk-'+name] = scores(cut(inputs['uk'], lo, hi), sub)
        rep['decoded_pair_lufs']['uk'] = audition(out/'uk-before-after.mp3', list(pair.values()), SR)
        if args.references:
            audition(out/'uk-reference-before-after.mp3', [ref, *pair.values()], SR)

        for name, lo, hi, pedal, load, gear in [('steady', 1., 4., .12, .12, 0),
                                                ('depart', 6.4, 9.3, .52, .55, 1)]:
            x = cut(inputs['reserve'], lo, hi)
            t, h = cadence(x)
            compare('reserve-'+name, x, controls(t, h*30, hi-lo, pedal, load, gear), 'profile')

        x = cut(inputs['adrian'], 2, 46)
        t, h = cadence(x)
        pair = render_pair(controls(t, h*30, len(x)/SR, .28, .18, 0), trees, work, 'profile')
        for lo in range(0, int(len(x)/SR), 2):
            def rpm_at(a, b):
                return np.median(h[(t>=a)&(t<b)]) * 30
            delta = rpm_at(lo+1.7, lo+2) - rpm_at(lo, lo+.3)
            group = 'rise' if delta >= 300 else 'fall' if delta <= -300 else 'other'
            sub = {k: cut(v, lo, lo+2) for k, v in pair.items()}
            m = scores(cut(x, lo, lo+2), sub)
            rep['adrian_blocks'].append({'start': lo+2, 'rpm_delta': round(float(delta)), 'group':group, **m})
        for group in ('rise', 'fall', 'other'):
            rows = [r for r in rep['adrian_blocks'] if r['group']==group]
            rep['adrian_groups'][group] = {'blocks':len(rows)}
            if rows:
                for key in pair:
                    rep['adrian_groups'][group][key+'_mae_db'] = round(float(np.mean(
                        [r[key]['envelope_mae_db'] for r in rows])), 3)

        pedal = json.loads((ROOT/'review/niva17/transitions/pedal.json').read_text())
        pair = render_pair(pedal, trees, work, 'profile')
        rep['decoded_pair_lufs']['pedal'] = audition(out/'pedal-before-after.mp3', list(pair.values()), pedal['rate'])
    (out/'comparison.json').write_text(json.dumps(rep, indent=2)+'\n')
    print(json.dumps({k:v for k,v in rep.items() if k != 'adrian_blocks'}, indent=2))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    for key in INPUTS:
        p.add_argument('--'+key, type=Path, required=True)
    p.add_argument('--out', type=Path, required=True)
    p.add_argument('--uk-alternate-encoding', action='store_true',
                   help='accept a remux/transcode of the same full UK film and log its actual hash')
    p.add_argument('--references', action='store_true', help='also make the local UK recording/before/after')
    main(p.parse_args())
