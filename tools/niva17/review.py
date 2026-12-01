"""Build the listening package and evaluate the frozen runtime voice at the same cadence."""
import argparse
import hashlib
import json
import subprocess
import tempfile
from pathlib import Path
from urllib.request import urlopen

import numpy as np
from scipy import signal

from acoustics import ROOT, SR, cadence, decode

SOURCES = {
    'field': ('https://zvukipro.com/uploads/files/2022-07/1656786083_zvuk-vyhlopa-nivy.mp3',
              '624045b6d324b648ddd0253106492c98b0cdb4be68ba37b2d2c1ab2b85fdbf3b'),
    'reserve': ('https://cdn.freesound.org/previews/187/187029_3469234-hq.mp3',
                '4fabebc13ecb7a6fa873e582e905e72a2338344490b9509aba9aed17c4553c6d'),
}
# Throttle/load below are explicit modelling assumptions. Only the frequency contour
# comes from the source; no reference amplitude, phase or noise is fed into playback.
CLIPS = [
    ('steady', 'field', 14.00, 15.20, .12, .12, 0),
    ('pullaway', 'field', 1.45, 3.40, .52, .55, 1),
    ('same-session', 'field', 17.12, 19.65, .52, .55, 1),
    ('reserve-steady', 'reserve', 1.0, 4.0, .12, .12, 0),
    ('reserve-depart', 'reserve', 6.4, 9.3, .52, .55, 1),
]


def ff(x, rate, args):
    return subprocess.run(['ffmpeg', '-hide_banner','-nostats','-y','-f','f32le',
                           '-ar', str(rate), '-ac', '1','-i','-', *args],
                          input=np.asarray(x, dtype='<f4').tobytes(),
                          stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, check=True)


def loudness(x, rate):
    out = ff(x, rate, ['-af', 'loudnorm=print_format=json', '-f','null','-']).stderr.decode()
    stats = json.loads(out[out.rindex('{'):out.rindex('}')+1])
    return float(stats['input_i']), float(stats['input_tp'])


def normalized(tracks, rate):
    stats = [loudness(x, rate) for x in tracks]
    target = min(-20, *(i-p-2.0 for i,p in stats))
    return [x * 10**((target-i)/20) for x,(i,p) in zip(tracks,stats)]


def fade(x, rate):
    n = min(round(rate * .015), len(x)//2)
    x = x.copy()
    x[:n] *= np.linspace(0, 1, n)
    x[-n:] *= np.linspace(1, 0, n)
    return x


def encode(path, x, rate):
    ff(x, rate, ['-c:a', 'libmp3lame','-b:a','112k',str(path)])


def render(doc, temp, mode='profile'):
    req, raw = temp/'input.json', temp/'output.f32'
    req.write_text(json.dumps(doc))
    subprocess.run(['node', str(ROOT/'tools/niva17/render.mjs'), req, raw, mode], check=True)
    return np.fromfile(raw, dtype='<f4').astype(float)


def spectrum(x):
    hz,p=signal.welch(x, SR, nperseg=1536, noverlap=1152, nfft=4096)
    edges = 50 * 2 ** (np.arange(23)/3)
    bands = np.array([p[(hz >= a)&(hz < b)].sum() for a,b in zip(edges, edges[1:])])
    relative = 10*np.log10(np.maximum(bands/bands.sum(), 1e-5))
    return np.maximum(relative, -45)


def prepare(args):
    dest = args.out
    dest.mkdir(parents=True, exist_ok=True)
    signals = {}
    for key, (url, digest) in SOURCES.items():
        path = args.inputs / (key+'.mp3')
        if args.fetch and not path.exists():
            args.inputs.mkdir(parents=True, exist_ok=True)
            data = urlopen(url, timeout=30).read()
            if hashlib.sha256(data).hexdigest()!=digest:
                raise ValueError(f'Unexpected file for {key} at {url}')
            path.write_bytes(data)
        if hashlib.sha256(path.read_bytes()).hexdigest()!=digest:
            raise ValueError(f'Incorrect reference: {path}')
        signals[key] = decode(path)
    report = {}
    with tempfile.TemporaryDirectory() as work:
        temp = Path(work)
        for label, src, start, end, pedal, load, gear in CLIPS:
            a = signals[src][round(start*SR):round(end*SR)]
            t,hz = cadence(a)
            points = [dict(t=round(float(s),4), rpm=int(f*30), throttle=pedal,
                           load=load, gear=gear) for s,f in zip(t,hz)]
            control = dict(rate=SR, duration=len(a)/SR, points=points)
            (dest/(label+'.json')).write_text(json.dumps(control, indent=2)+'\n')
            b = render(control, temp)
            baseline = render(control, temp, 'baseline')
            reference = spectrum(a)
            def error(x):
                return round(float(np.abs(reference-spectrum(x)).mean()),2)
            report[label] = {'range_rpm_p05_p95': np.percentile(hz*30,[5,95]).round().astype(int).tolist(),
                             'baseline_shape_error_db':error(baseline), 'profile_shape_error_db':error(b)}
            a,b,baseline = normalized([fade(x,SR) for x in (a,b,baseline)], SR)
            for suffix,x in [('original',a),('synth',b),('baseline',baseline)]:
                encode(dest/(label+'-'+suffix+'.mp3'), x, SR)
            encode(dest/(label+'-ab.mp3'),np.r_[a, np.zeros(round(.45*SR)), b],SR)
        test = json.loads((ROOT/'review/niva17/scenario.json').read_text())
        rate = test['rate']
        stream = render(test,temp)
        encode(dest/'drive.mp3',fade(stream,rate),rate)
        cases = [('idle',850,0,0,0,False), ('light',2400,.24,.22,2,False),
                 ('pull',2400,.82,.9,2,False), ('lift',2400,0,-.6,2,True)]
        pair = []
        for label,rpm,throttle,load,gear,cut in cases:
            state=dict(t=0,rpm=rpm,throttle=throttle,load=load,gear=gear,fuelCut=cut)
            audio=fade(render(dict(rate=rate, duration=2.5, points=[state]), temp),rate)
            encode(dest/('mode-'+label+'.mp3'),audio,rate)
            if label!='idle': pair.append(audio)
        tracks=normalized(pair,rate)
        gap=np.zeros(round(.28*rate))
        encode(dest/'equal-rpm.mp3',np.r_[tracks[0],gap,tracks[1],gap,tracks[2]],rate)
    (dest/'scores.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))


if __name__ == '__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--inputs',type=Path,required=True,help='directory with field.mp3 and reserve.mp3')
    p.add_argument('--out',type=Path,required=True)
    p.add_argument('--fetch',action='store_true',help='fetch missing inputs and verify SHA-256')
    prepare(p.parse_args())
