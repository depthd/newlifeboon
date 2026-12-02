const baseGrips = [-2.77, -0.37];
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class WheelGripPose {
  private grip: { angle: number; wheelAngle: number } | null = null;
  private lastAngle = 0;
  private wheelDriven = false;
  angles = [...baseGrips];
  lift = [0, 0];
  active = -1;

  reset() {
    this.grip = null;
    this.lastAngle = 0;
    this.wheelDriven = false;
    this.lift = [0, 0];
    this.active = -1;
    this.angles = [...baseGrips];
  }

  hold(angle: number | null, wheelAngle: number) {
    this.active = angle === null ? -1 : Number(Math.cos(angle) >= 0);
    this.lastAngle = wheelAngle;
    this.wheelDriven = false;
    this.grip = angle === null ? null : { angle, wheelAngle };
  }

  step(angle: number, dt: number) {
    const travel = angle - this.lastAngle;
    // A keyboard/demo turn also moves the grips. On mouse release the hands
    // slide home while the rim self-centres.
    if (!this.grip && (Math.abs(angle) > Math.abs(this.lastAngle) + 1e-5 || angle * this.lastAngle < 0))
      this.wheelDriven = true;
    if (Math.abs(angle) < 0.001) this.wheelDriven = false;
    const steps = Math.max(1, Math.ceil(Math.abs(travel) / 0.14));
    const follow = 1 - Math.exp((-18 * dt) / steps);
    for (let step = 1; step <= steps; step++) {
      const current = this.lastAngle + (travel * step) / steps;
      const contact = this.grip
        ? wrap(this.grip.angle + current - this.grip.wheelAngle)
        : this.wheelDriven
          ? wrap(baseGrips[current >= 0 ? 0 : 1] + current)
          : null;
      if (contact === null) this.active = -1;
      else {
        const lateral = Math.cos(contact);
        // Hysteresis at twelve and six. Enforce the reach limit even if the
        // receiver was still moving when the next pointer sample arrived.
        if (this.active < 0 || Math.abs(lateral) > 0.12) this.active = Number(lateral >= 0);
      }
      for (let i = 0; i < 2; i++) {
        if (i === this.active && contact !== null) {
          this.angles[i] = contact;
          this.lift[i] = 0;
          continue;
        }
        let target = baseGrips[i];
        if (contact !== null && travel !== 0) {
          const ahead = contact + Math.sign(travel) * 0.75;
          const side = i === 0 ? -1 : 1;
          if (side * Math.cos(ahead) > 0) target = ahead;
        }
        const delta = wrap(target - this.angles[i]);
        this.angles[i] = wrap(this.angles[i] + delta * follow);
        // When their angular positions meet, the unloaded, open hand passes
        // on the driver's side of the loaded grip.
        const clearance = contact === null ? 0 : Math.max(0, 1 - Math.abs(wrap(this.angles[i] - contact)) / 0.48);
        this.lift[i] = Math.min(0.035, Math.max(Math.abs(delta) * 0.037, clearance * 0.035));
      }
    }
    this.lastAngle = angle;
  }
}

// Original painted materials, in wheel-plane millimetres. Rasterise once so
// steering only changes the projection of the two grips and the horn pad.
function stamp(size: number, mm: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.translate(size / 2, size / 2);
  ctx.scale(size / mm, size / mm);
  ctx.lineCap = ctx.lineJoin = 'round';
  paint(ctx);
  return canvas;
}

function shape(
  ctx: CanvasRenderingContext2D,
  path: string,
  fill: string | CanvasGradient,
  edge?: string,
  width = 1,
) {
  const outline = new Path2D(path);
  ctx.fillStyle = fill;
  ctx.fill(outline);
  if (!edge) return;
  ctx.strokeStyle = edge;
  ctx.lineWidth = width;
  ctx.stroke(outline);
}

function line(ctx: CanvasRenderingContext2D, path: string, color: string, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(new Path2D(path));
}

export const wheelStamp = () =>
  stamp(640, 430, (ctx) => {
    const ring = ctx.createRadialGradient(0, 0, 175, 0, 0, 211);
    for (const [stop, color] of [
      [0, '#11171a'],
      [0.18, '#24292c'],
      [0.4, '#454a4a'],
      [0.55, '#555959'],
      [0.7, '#33393b'],
      [0.94, '#161b1e'],
      [1, '#101417'],
    ] as const)
      ring.addColorStop(stop, color);
    ctx.strokeStyle = ring;
    ctx.lineWidth = 31;
    ctx.beginPath();
    ctx.arc(0, 0, 193, 0, 2 * Math.PI);
    ctx.stroke();
    const pad = ctx.createLinearGradient(0, -55, 0, 140);
    pad.addColorStop(0, '#4b5051');
    pad.addColorStop(0.38, '#373d40');
    pad.addColorStop(1, '#22272a');
    const outline =
      'M-182 -27 Q-175 -52 -158 -43 Q-96 -30 -55 -48 Q0 -66 55 -48 Q96 -30 158 -43 Q175 -52 182 -27 L180 -3 Q117 -1 91 23 Q64 48 78 78 Q86 98 133 123 L113 146 Q76 117 44 106 Q0 94 -44 106 Q-76 117 -113 146 L-133 123 Q-86 98 -78 78 Q-64 48 -91 23 Q-117 -1 -180 -3 Z';
    shape(ctx, outline, pad, '#14191b', 4);
    line(ctx, 'M-163 -38 Q-101 -23 -54 -43 Q0 -60 54 -43 Q98 -25 151 -37', '#636868', 2);
    ctx.fillStyle = '#282d30';
    ctx.beginPath();
    ctx.ellipse(0, -1, 39, 19, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = '#5b6060';
    ctx.lineWidth = 2;
    ctx.stroke();
    // Subtle moulded stipple on rubber and pad.
    ctx.save();
    const material = new Path2D(outline);
    material.moveTo(208, 0);
    material.arc(0, 0, 208, 0, 2 * Math.PI);
    material.moveTo(177, 0);
    material.arc(0, 0, 177, 0, 2 * Math.PI, true);
    ctx.clip(material);
    let seed = 43;
    const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
    ctx.fillStyle = 'rgba(255,255,255,.09)';
    for (let i = 0; i < 6800; i++) ctx.fillRect(random() * 416 - 208, random() * 416 - 208, 0.8, 0.8);
    ctx.restore();
  });

export const gripStamp = (opening: number) =>
  stamp(240, 150, (ctx) => {
    // Left hand, viewed across the back of the hand. The rim runs vertically
    // through (0,0). The thumb hooks under the inner lip, distinct from the
    // four fingers curling around the outer lip. Mirror for the right hand.
    const skin = ctx.createLinearGradient(-34, -26, 19, 28);
    skin.addColorStop(0, '#93674e');
    skin.addColorStop(0.36, '#c79471');
    skin.addColorStop(0.64, '#d7ac8c');
    skin.addColorStop(1, '#97694e');
    shape(
      ctx,
      'M-34 46 Q-41 27 -36 9 L-30 -17 Q-25 -33 -11 -34 Q-2 -37 6 -29 Q13 -20 11 -7 L8 11 Q2 27 -11 36 L-14 50 Z',
      skin,
      '#755440',
      1.4,
    );
    // Individual phalanges and the creases where they disappear behind the rim.
    for (const [x, y, length] of [
      [-13, -30, 25],
      [-23, -18, 28],
      [-29, -5, 25],
      [-32, 8, 19],
    ]) {
      ctx.save();
      ctx.translate(x, y);
      // The released knuckles open in sequence and lift clear of the rubber.
      ctx.rotate(opening * (y - 14) * 0.016);
      ctx.scale(1 + opening * 0.61, 1 - opening * 0.1);
      shape(
        ctx,
        `M0 5 Q-4 -1 0 -7 Q3 -12 10 -11 L${length} -5 Q${length + 4} -1 ${length - 1} 3 Q${length - 4} 5 ${length - 9} 2 L8 0 Q4 5 0 5Z`,
        skin,
        '#966d55',
        1,
      );
      line(ctx, 'M4 -7 Q7 -9 11 -7', '#edc4a4', 1.5);
      ctx.restore();
    }
    ctx.save();
    ctx.translate(-14, 23);
    ctx.rotate(opening * 0.36);
    ctx.translate(14, -23);
    shape(
      ctx,
      'M-23 27 Q-20 12 -8 3 Q-1 -3 3 -12 L11 -26 Q16 -34 22 -32 Q30 -30 26 -23 L16 -5 Q14 1 11 8 Q5 21 -7 28 Q-15 33 -23 27Z',
      skin,
      '#8e644e',
      1.5,
    );
    shape(ctx, 'M16 -26 Q19 -31 23 -28 Q26 -25 23 -22 L19 -17 Q15 -17 13 -20 Z', '#dabb9f');
    ctx.restore();
    line(ctx, 'M-17 32 Q-11 34 -7 31', '#ae7c5e', 1);
    line(ctx, 'M-25 16 Q-23 7 -17 2', '#b98869', 1.4);
  });
