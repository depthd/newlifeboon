// Seconds, crank RPM, effective load, throttle position. Lift-off includes a fuel-cut window.
const keys = [
  [0, 840, 0.1, 0.035],
  [3.0, 840, 0.1, 0.035],
  [3.12, 880, 0.46, 0.54],
  [3.95, 2200, 0.43, 0.55],
  [4.9, 2480, 0.27, 0.26],
  [5.0, 2460, 0.035, 0.01],
  [6.35, 1480, 0.05, 0.015],
  [7.45, 865, 0.1, 0.035],
  [8.15, 850, 0.1, 0.035],
  [8.3, 960, 0.85, 0.92],
  [10.2, 3800, 0.71, 0.85],
  [11.6, 5050, 0.48, 0.57],
  [11.78, 5000, 0.02, 0.005],
  [13.0, 3150, 0.04, 0.01],
  [14.6, 1400, 0.06, 0.016],
  [15.7, 820, 0.12, 0.04],
  [17.5, 840, 0.1, 0.035],
];
export const durations = { idle: 6, run: 17.5 };
export function point(t, mode) {
  if (mode === 'idle' || t <= 0) return { rpm: 840, load: 0.1, throttle: 0.035, combustion: true };
  let right = keys.findIndex((row) => row[0] >= t);
  if (right < 1) right = keys.length - 1;
  const a = keys[right - 1],
    b = keys[right];
  const x = Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0])));
  const w = x * x * (3 - 2 * x);
  return {
    rpm: a[1] + w * (b[1] - a[1]),
    load: a[2] + w * (b[2] - a[2]),
    throttle: a[3] + w * (b[3] - a[3]),
    combustion: !(t > 11.85 && t < 14.0),
  };
}
