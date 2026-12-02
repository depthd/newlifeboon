"""Audit RMS normalization and estimate the independent idle-amplitude parameter."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy import ndimage
from acoustics import FIT, SR, cadence, decode, observation


def levels(x):
    blocks = x[:len(x) // 1600 * 1600].reshape(-1, 1600)
    return 10 * np.log10(np.maximum(1e-14, np.mean(blocks ** 2, axis=1)))


def estimate(field, idle_car):
    source = decode(field)
    segments = []
    errors = []
    for lo, hi in FIT:
        x = source[round(lo * SR):round(hi * SR)]
        t, hz = cadence(x)
        original = list(observation(x, t, hz))
        quieter = list(observation(.5 * x, t, hz))
        errors.extend(np.max(abs(a[j] - b[j])) for a, b in zip(original, quieter) for j in (1, 2, 3))
        segments.append({'seconds': [lo, hi], 'median_rpm': round(float(np.median(hz) * 30)),
                         'median_dbfs': round(float(np.median(levels(x))), 2),
                         'above_0.98_percent': round(100 * float(np.mean(abs(x) > .98)), 2)})
    idle = decode(idle_car)[5 * SR:15 * SR]
    db = levels(idle)
    # Remove slow changes from the microphone and the idle speed regulator.
    db -= ndimage.median_filter(db, size=11, mode='nearest')
    spread = np.percentile(db, 90) - np.percentile(db, 10)
    idle_rpm = float(np.median(cadence(idle)[1]) * 30)
    # Reproduce the smoothing of random crank-revolution pressure on a small
    # amplitude-only model. A separate seed avoids fitting the waveform's phase.
    rng = np.random.default_rng(21214)
    sr = 1000
    idx = np.floor(np.arange(120 * sr) * idle_rpm / (60 * sr)).astype(int)
    target = rng.uniform(-1, 1, idx[-1]+1)[idx]
    unit = np.zeros_like(target)
    alpha = -np.expm1(-1 / (.032 * sr))
    for k in range(1, len(unit)):
        unit[k] = unit[k - 1] + alpha * (target[k] - unit[k - 1])
    def span(depth):
        p = (1 + depth * unit[sr:]) ** 2
        env = 10 * np.log10(p.reshape(-1, 100).mean(axis=1))
        env -= ndimage.median_filter(env, size=11, mode='nearest')
        return float(np.percentile(env, 90) - np.percentile(env, 10))
    grid = np.arange(0, .401, .002)
    depth = min(grid, key=lambda a: abs(span(a) - spread))
    return {'field_segments': segments, 'minus6db_normalized_max_abs_error': float(max(errors)),
            'idle_rpm_estimate': round(idle_rpm), 'idle_residual_p90_p10_db': round(float(spread), 3),
            'idle_revolution_depth': round(float(depth), 3)}


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('field', type=Path)
    p.add_argument('idle_car', type=Path)
    print(json.dumps(estimate(**vars(p.parse_args())), indent=2))
