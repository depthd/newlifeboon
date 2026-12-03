// Pulses follow the four-stroke cycle. Formants (Hz), outlet balance, gains and
// pulse widths (crank degrees) are acoustic estimates. See docs/fleet-audio.md.
export const k7m = {
  // 1-3-4-2 into one silenced exhaust, slight runner-to-runner variation.
  spacing: [180, 180, 180, 180],
  cylinderGain: [1, 0.96, 1.025, 0.98],
  outlets: [[118, 340]],
  intakeHz: 780,
  cabinNotchHz: 224,
  softWidth: 70, hardWidth: 54,
  outputGain: 0.69, upperGain: 0.53, mechanical: 0.047,
};

export const viper = {
  // 1-10-9-4-3-6-5-8-7-2. Each side fires every 144 degrees,
  // but the second bank is offset 90 degrees from the first.
  spacing: [90, 54, 90, 54, 90, 54, 90, 54, 90, 54],
  cylinderGain: [1, 0.98, 1.035, 0.97, 0.98, 1.025, 1.015, 0.96, 0.98, 1.01],
  outlets: [[94, 430], [103, 475]],
  intakeHz: 630,
  softWidth: 94, hardWidth: 52,
  outputGain: 1.28, upperGain: 0.89, mechanical: 0.029,
};
