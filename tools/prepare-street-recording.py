"""Prepare the held-rev section of Freesound 865228 for crank-synchronous replay.

Usage: python tools/prepare-street-recording.py downloaded-preview.mp3
Requires FFmpeg, NumPy and SciPy. microman502 dedicated the source to CC0.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfiltfilt


def prepare(path):
    rate = 24000
    pcm = subprocess.check_output([
        "ffmpeg", "-loglevel", "error", "-i", path, "-ac", "1", "-ar", str(rate),
        "-f", "f32le", "-",
    ])
    recording = np.frombuffer(pcm, dtype="<f4")
    tone = sosfiltfilt(butter(3, [73, 90], fs=rate, btype="bandpass", output="sos"), recording)
    crossings = np.where((tone[:-1] < 0) & (tone[1:] >= 0))[0]
    crossings = crossings[(crossings >= 21.55 * rate) & (crossings <= 26.5 * rate)]
    positions = crossings - tone[crossings] / (tone[crossings + 1] - tone[crossings])
    count = (len(positions) - 1) // 4 * 4
    periods = np.diff(positions[:count + 1])
    if count < 360 or np.any((periods < rate / 90) | (periods > rate / 74)):
        raise ValueError("Expected the original held-rev passage (roughly 81 Hz)")
    # Broadband recording, including its harmonic structure. The model supplies sub-bass.
    signal = sosfiltfilt(butter(3, [112, 5400], fs=rate, btype="bandpass", output="sos"), recording)
    width = 256
    indices = positions[:count, None] + periods[:, None] * (np.arange(width) / width)
    cycles = np.interp(indices.ravel(), np.arange(len(signal)), signal)
    # Overlap whole four-cylinder cycles, preserving the phase and order of the recording.
    overlap = 12 * width
    w = np.sin(np.linspace(0, np.pi / 2, overlap)) ** 2
    cycles[:overlap] = w * cycles[:overlap] + (1 - w) * cycles[-overlap:]
    cycles = cycles[:-overlap]
    cycles *= min(.24 / np.std(cycles), .93 / np.max(np.abs(cycles)))
    return np.rint(cycles * 32767).astype("<i2")


if __name__ == "__main__":
    asset = Path(__file__).resolve().parents[1] / "audio-16v" / "elantra-cruise.pcm"
    prepare(sys.argv[1]).tofile(asset)
