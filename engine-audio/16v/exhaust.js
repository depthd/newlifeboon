// One-dimensional pressure scattering. A pipe carries two travelling waves.
// Connected ends share pressure; their cross-sectional areas set the flow split.
export function inRange(value, lo, hi, label) {
  if (!Number.isFinite(value) || value < lo || value > hi) {
    throw new Error(`${label}: допустимо от ${lo} до ${hi}`);
  }
  return value;
}

export class Exhaust {
  constructor(config, ports, rate) {
    const { nodes, pipes } = config;
    if (
      !Array.isArray(nodes) ||
      !Array.isArray(pipes) ||
      !pipes.length ||
      pipes.length > 80 ||
      nodes.length > 100
    )
      throw new Error('Проверьте список узлов и труб');
    const byId = new Map();
    this.nodes = nodes.map(({ id, type }) => {
      if (
        typeof id !== 'string' ||
        !id ||
        byId.has(id) ||
        !['port', 'junction', 'outlet', 'cap'].includes(type)
      )
        throw new Error('Неизвестный или повторный узел');
      const node = { id, type, ends: [], area: 0, incoming: 0, pressure: 0, drive: 0, neighbours: [] };
      byId.set(id, node);
      return node;
    });
    this.pipes = pipes.map(({ from, to, lengthM, diameterMm, absorption, gasC }) => {
      const a = byId.get(from),
        b = byId.get(to);
      if (!a || !b || a === b) throw new Error('Проверьте соединения трубы');
      const speed = 331.3 * Math.sqrt((273.15 + inRange(gasC, 0, 1000, '°C')) / 273.15);
      const delay = Math.max(1, (inRange(lengthM, 0.03, 6, 'Длина, м') * rate) / speed);
      const samples = Math.floor(delay),
        frac = delay - samples;
      const area = inRange(diameterMm, 8, 350, 'Диаметр, мм') ** 2;
      const loss = inRange(absorption, 0, 1, 'Поглощение');
      const alpha = 1 - Math.exp((-2 * Math.PI * (360 + 11200 * (1 - loss) ** 2)) / rate);
      const attenuation = Math.exp(-lengthM * (0.018 + 1.1 * loss));
      a.area += area;
      b.area += area;
      a.neighbours.push(b);
      b.neighbours.push(a);
      const makeEnd = (node) => ({
        node,
        wave: new Float32Array(samples + 2),
        arriving: 0,
        filtered: 0,
      });
      const left = makeEnd(a),
        right = makeEnd(b);
      a.ends.push(left);
      b.ends.push(right);
      return { left, right, ends: [left, right], area, samples, frac, alpha, attenuation, index: 0 };
    });
    this.inputs = ports.map((id) => byId.get(id));
    if (
      this.inputs.some((n) => n?.type !== 'port') ||
      new Set(this.inputs).size !== ports.length ||
      this.nodes.filter((n) => n.type === 'port').length !== ports.length
    )
      throw new Error('Каждому цилиндру нужен свой вход выпуска');
    this.outlets = this.nodes.filter((n) => n.type === 'outlet');
    if (
      !this.outlets.length ||
      this.nodes.some((n) => (n.type === 'junction' ? n.ends.length < 2 : n.ends.length !== 1))
    )
      throw new Error('Проверьте окончания труб, стыки и выходы');
    const visited = new Set(this.outlets),
      pending = [...this.outlets];
    while (pending.length) {
      for (const n of pending.pop().neighbours)
        if (!visited.has(n)) {
          visited.add(n);
          pending.push(n);
        }
    }
    if (visited.size !== this.nodes.length) throw new Error('Ветвь выпуска не соединена с выходом');
  }

  sample() {
    for (const n of this.nodes) n.incoming = 0;
    for (const p of this.pipes) {
      const l = p.left,
        r = p.right,
        size = l.wave.length;
      let i = p.index - p.samples;
      if (i < 0) i += size;
      const j = i ? i - 1 : size - 1;
      l.arriving = r.wave[i] + p.frac * (r.wave[j] - r.wave[i]);
      r.arriving = l.wave[i] + p.frac * (l.wave[j] - l.wave[i]);
      l.node.incoming += p.area * l.arriving;
      r.node.incoming += p.area * r.arriving;
    }
    let sound = 0;
    for (const n of this.nodes) {
      const a = n.incoming / n.area;
      if (n.type === 'junction') n.pressure = 2 * a;
      if (n.type === 'port') n.pressure = 1.48 * a + n.drive;
      if (n.type === 'cap') n.pressure = 1.93 * a;
      if (n.type === 'outlet') {
        n.pressure = 0.23 * a;
        sound += (a * Math.sqrt(n.area)) / 48;
      }
    }
    for (const p of this.pipes) {
      for (const end of p.ends) {
        end.filtered += p.alpha * (end.node.pressure - end.arriving - end.filtered);
        end.wave[p.index] = end.filtered * p.attenuation;
      }
      if (++p.index === p.left.wave.length) p.index = 0;
    }
    return sound;
  }
}
