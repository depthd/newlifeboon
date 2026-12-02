"""Estimate firing cadence and aggregate a few orders and octave-band energies.
All thresholds are in acoustic units. No waveform or time sequence enters the profile.
"""
import json
import subprocess
from pathlib import Path

import numpy as np
from scipy import ndimage, signal

SR = 16000
HOP = 0.02
KNOTS = np.array([45, 54, 64, 75, 86])
ORDERS = np.arange(1, 49) / 2
EDGES = np.geomspace(40, 7400, 15)
# These are the only observations used to fit the harmonic and noise profile.
FIT = [(0.48, 1.28), (1.60, 2.25), (4.72, 5.57), (11.24, 12.26), (14.0, 15.18)]
ROOT = Path(__file__).resolve().parents[2]


def decode(path):
    data = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1',
                                    '-ar', str(SR), '-f', 'f32le', '-'])
    return np.frombuffer(data, '<f4').astype(float)


def cadence(x):
    """Continuous maximum-score harmonic comb path. The factor of 30 is a vehicle assumption."""
    win = 2048
    hop = round(SR * HOP)
    f, t, z = signal.stft(x, SR, nperseg=win, noverlap=win-hop, nfft=8192)
    log = 20 * np.log10(abs(z) + 1e-8)
    contrast = log - ndimage.percentile_filter(log, percentile=30, size=(31, 1))
    candidates = np.arange(22., 158., 0.5)
    score = np.zeros((len(candidates), len(t)))
    for k in range(1, 8):
        rows = np.round(k * candidates / f[1]).astype(int)
        score += np.minimum(36, contrast[rows]) / np.sqrt(k)
    steps = np.abs(np.log(candidates[:, None] / candidates[None, :]))
    change = 105 * steps + 1400 * np.maximum(0, steps - .11)
    back = np.zeros(score.shape, dtype=np.int16)
    total = score[:, 0].copy()
    for i in range(1, len(t)):
        options = total[:, None] - change
        back[:, i] = options.argmax(axis=0)
        total = options.max(axis=0) + score[:, i]
    best = [total.argmax()]
    for i in range(len(t)-1, 0, -1):
        best.append(back[best[-1], i])
    return t, candidates[best[::-1]]


def observation(x, t, hz):
    # Re-sample six firing periods on a shaft-angle grid. Half-orders capture
    # differences between successive firing pulses without assigning cylinders.
    sample_t = np.arange(len(x)) / SR
    frequency = np.interp(sample_t, t, hz)
    turns = np.cumsum(frequency) / SR
    width, cycles = 1536, 6
    pos = np.arange(width) * cycles / width
    window = signal.windows.hann(width, sym=False)
    for center, speed in zip(t, hz):
        if center < .075 or center + .075 > len(x) / SR:
            continue
        angle = np.interp(center, sample_t, turns) + pos - cycles / 2
        y = np.interp(angle, turns, x)
        fft = np.fft.rfft((y - np.average(y, weights=window)) * window)
        bins = (ORDERS * cycles).astype(int)
        coeff = fft[bins] * 2 / window.sum()
        # Align the fundamental so phase summaries from different windows can be compared.
        aligned = coeff * np.exp(-1j * ORDERS * np.angle(coeff[1]))
        mask = np.ones(fft.size, dtype=bool)
        for k in bins:
            mask[k-1:k+2] = False
        freq = np.fft.rfftfreq(width, cycles / (width * speed))
        power = 2 * abs(fft)**2 / (width * (window @ window))
        # Robust floor estimate avoids retaining whistles or discrete brake noises.
        noise = []
        for lo, hi in zip(EDGES[:-1], EDGES[1:]):
            band = (freq >= lo) & (freq < hi)
            valid = power[band & mask]
            noise.append(np.sqrt(np.median(valid) * band.sum() / np.log(2)) if len(valid) else 0)
        scale = np.sqrt(np.mean(y*y)) + 1e-8
        yield speed, np.abs(coeff)/scale, aligned/scale, np.array(noise)/scale


def fit(source):
    x = decode(source)
    rows = []
    for a, b in FIT:
        clip = x[round(a*SR):round(b*SR)]
        rows.extend(observation(clip, *cadence(clip)))
    speeds, amps, aligned, noise = map(np.array, zip(*rows))
    profile = {'firingHz': KNOTS.tolist(), 'bandEdges': EDGES.round(2).tolist(), 'knots': []}
    for center in KNOTS:
        weights = np.exp(-.5 * ((speeds-center)/4.2)**2)
        magnitude = np.average(amps, axis=0, weights=weights)
        residual = np.average(noise, axis=0, weights=weights)
        profile['knots'].append({'orders': magnitude.round(5).tolist(), 'noise': residual.round(5).tolist()})
    phase = np.angle(np.mean(aligned, axis=0))
    coherence = abs(np.mean(aligned, axis=0)) / (amps.mean(axis=0) + 1e-9)
    profile['phase'] = [round(float(p), 4) if c>.35 else None for p,c in zip(phase,coherence)]
    return profile


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    args.destination.write_text('export default ' + json.dumps(fit(args.source), indent=2) + ';\n')
