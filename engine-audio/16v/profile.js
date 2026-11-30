// Port names and firing angles describe a four-stroke build, independent of the sound voicing.
// Acoustic dimensions and valve events are starting estimates for auditions.
export const engine = {
  boreMm: 82,
  strokeMm: 75.6,
  compression: 11,
  valvesPerCylinder: 4,
  exhaustOpenDeg: 134,
  intakeOpenDeg: 344,
  banks: [{ id: 'inline', angleDeg: 0 }],
  crankPins: [
    { id: 'p0', tdcDeg: 0 },
    { id: 'p180', tdcDeg: 180 },
  ],
  cylinders: [
    { port: 'c1', bank: 'inline', pin: 'p0', compressionTurn: 0, strength: 1.018 },
    { port: 'c2', bank: 'inline', pin: 'p180', compressionTurn: 1, strength: 0.976 },
    { port: 'c3', bank: 'inline', pin: 'p180', compressionTurn: 0, strength: 1.011 },
    { port: 'c4', bank: 'inline', pin: 'p0', compressionTurn: 1, strength: 0.991 },
  ],
};

export function buildExhaust(layout = '4-1', lengthM = 1.05, diameterMm = 46, damping = 0.58) {
  const nodes = [],
    pipes = [];
  const node = (id, type = 'junction') => nodes.push({ id, type });
  const pipe = (from, to, lengthM, diameterMm, absorption, gasC, role = 'pipe') =>
    pipes.push({ from, to, lengthM, diameterMm, absorption, gasC, role });
  for (const c of engine.cylinders) node(c.port, 'port');
  const paired = layout === '4-2-1',
    twin = layout === 'H' || layout === 'X';
  if (paired || twin) {
    node('left');
    node('right');
  }
  if (!twin) node('collector');
  const lengths = [0.34, 0.28, 0.31, 0.37];
  for (const [i, c] of engine.cylinders.entries())
    pipe(
      c.port,
      paired || twin ? ([0, 3].includes(i) ? 'left' : 'right') : 'collector',
      paired || twin ? lengths[i] + 0.16 : lengths[i],
      35,
      0.08,
      500,
    );
  if (paired) {
    pipe('left', 'collector', 0.43, 43, 0.11, 410);
    pipe('right', 'collector', 0.49, 43, 0.11, 410);
  }
  function tail(start, suffix) {
    node('silencer' + suffix);
    node('end' + suffix);
    node('out' + suffix, 'outlet');
    pipe(start, 'silencer' + suffix, lengthM, diameterMm, 0.11, 340, 'main');
    pipe(
      'silencer' + suffix,
      'end' + suffix,
      0.46,
      diameterMm * (1.2 + 1.5 * damping),
      damping,
      220,
      'silencer',
    );
    pipe('end' + suffix, 'out' + suffix, 0.38, diameterMm, 0.12, 160, 'tail');
  }
  if (twin) {
    node('a');
    node('b');
    pipe('left', 'a', 0.51, diameterMm, 0.12, 385);
    pipe('right', 'b', 0.53, diameterMm, 0.12, 385);
    if (layout === 'H') {
      pipe('a', 'b', 0.26, diameterMm * 0.68, 0.09, 340);
      tail('a', 'L');
      tail('b', 'R');
    } else {
      node('cross');
      pipe('a', 'cross', 0.15, diameterMm, 0.08, 380);
      pipe('b', 'cross', 0.15, diameterMm, 0.08, 380);
      tail('cross', 'L');
      tail('cross', 'R');
    }
  } else tail('collector', '');
  return { nodes, pipes };
}

export const voices = {
  a: {
    pulseMs: 3.6,
    riseMs: 0.5,
    exhaust: 0.55,
    induction: 0.27,
    mechanism: 0.4,
    scatter: 0.11,
    air: 0.18,
    recording: 0,
  },
  b: {
    pulseMs: 5.4,
    riseMs: 0.3,
    exhaust: 0.96,
    induction: 0.12,
    mechanism: 0.17,
    scatter: 0.19,
    air: 0.28,
    recording: 0,
  },
  c: {
    pulseMs: 3.1,
    riseMs: 0.59,
    exhaust: 0.5,
    induction: 0.2,
    mechanism: 0.12,
    scatter: 0.13,
    air: 0.13,
    recording: 0.29,
  },
};
