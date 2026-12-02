"""Measure the unchanged 1.7 voice against a second, documented vehicle."""
import argparse
import json
import tempfile
from pathlib import Path

import numpy as np
from acoustics import ROOT, SR, decode
from review import encode, fade, normalized, render

# RPM read from the left-hand dial in the UK dealer's film, rounded to ~100 rpm.
# Each value after rev start is 0.5 s apart. No audio amplitude enters the controls.
SCENES = [
    ('idle', 76.6, 77.8, [850], .03, .04),
    ('rev', 129.2, 135.2, [1100, 1550, 1600, 1950, 2100, 2350, 2600,
                           2650, 2600, 2700, 2950, 3150, 3100], .28, .18),
]


def metrics(pcm):
    # Fixed disjoint 100 ms blocks, no fades, gating or envelope gain.
    windows = pcm[:len(pcm) // (SR // 10) * (SR // 10)].reshape(-1, SR // 10)
    db = 10 * np.log10(np.mean(windows ** 2, axis=1))
    peak_rms = 20 * np.log10(np.max(np.abs(pcm)) / np.sqrt(np.mean(pcm ** 2)))
    return {'crest_db': round(float(peak_rms), 2),
            'rms100_p90_minus_p10_db': round(float(np.percentile(db, 90) - np.percentile(db, 10)), 2),
            'windows': len(db)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Full UK walkaround audio or video, Vimeo 563330194')
    parser.add_argument('out', type=Path)
    parser.add_argument('--pairs', action='store_true', help='also render reference/synthesis pairs locally')
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    full = decode(args.source)
    if not 138 <= len(full) / SR <= 139.5:
        raise ValueError('Expected the full UK walkaround, approximately 138.6 seconds.')
    report = {'reference': 'https://vimeo.com/563330194', 'sample_rate': SR, 'scenes': {}}
    with tempfile.TemporaryDirectory() as work:
        for name, start, end, rpms, throttle, load in SCENES:
            original = full[round(start * SR):round(end * SR)]
            doc = {'rate': SR, 'duration': len(original) / SR, 'points': [
                {'t': i / 2, 'rpm': rpm, 'gear': 0, 'throttle': throttle, 'load': load}
                for i, rpm in enumerate(rpms)]}
            dry = render(doc, Path(work))
            cabin = render(doc, Path(work), 'cabin')
            sounds = {'recording': original, 'dry_engine': dry, 'cabin_engine': cabin}
            scores = {key: metrics(sound) for key, sound in sounds.items()}
            if name == 'rev':
                inner = slice(round(1.2 * SR), round(4.2 * SR))
                scores['middle_130.4_to_133.4'] = {key: metrics(sound[inner]) for key, sound in sounds.items()}
            report['scenes'][name] = {'seconds': [start, end], **scores}
            reference, synthetic = normalized([fade(original, SR), fade(cabin, SR)], SR)
            encode(args.out / f'uk-{name}-cabin.mp3', synthetic, SR)
            if args.pairs:
                encode(args.out / f'uk-{name}-ab.mp3', np.r_[reference, np.zeros(round(.45 * SR)), synthetic], SR)
    # Anchor both metrics to the same historical listening files the independent reviewer had.
    older = ROOT / 'review/niva17/audio'
    report['published_reserve_mp3'] = {name: {
        label: metrics(decode(older / f'reserve-{name}-{label}.mp3')) for label in ('original', 'synth')}
        for name in ('steady', 'depart')}
    (args.out / 'measurements.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
