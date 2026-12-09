/** Map symbols for inspecting sign faces from above. Relative coordinates keep the paper size constant on zoom. */
export function drawSign(ctx: CanvasRenderingContext2D, code: string, x: number, z: number, size: number) {
  ctx.save();
  ctx.translate(x, z);
  ctx.scale(size, size);
  const polygon = (xy: number[][], fill: string, stroke?: string, width = 0.08) => {
    ctx.beginPath();
    xy.forEach(([a, b], i) => {
      if (i) ctx.lineTo(a, b);
      else ctx.moveTo(a, b);
    });
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = width;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  };
  if (code === '2.1' || code === '2.2') {
    polygon(
      [
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
      ],
      '#fff',
      '#3a3835',
    );
    polygon(
      [
        [0, -0.75],
        [0.75, 0],
        [0, 0.75],
        [-0.75, 0],
      ],
      '#f6c837',
    );
    if (code === '2.2') {
      ctx.lineWidth = 0.11;
      ctx.strokeStyle = '#303333';
      for (const f of [-0.3, 0, 0.3]) {
        ctx.beginPath();
        ctx.moveTo(-0.52 + f, 0.52 + f);
        ctx.lineTo(0.52 + f, -0.52 + f);
        ctx.stroke();
      }
    }
  } else if (code === '2.4') {
    polygon(
      [
        [-0.95, -0.72],
        [0.95, -0.72],
        [0, 0.95],
      ],
      '#fff',
      '#cc443c',
      0.24,
    );
  } else if (code.startsWith('4.4.') || code.startsWith('4.5.')) {
    ctx.fillStyle = '#235b91';
    ctx.strokeStyle = '#fffef5';
    ctx.lineWidth = 0.085;
    ctx.beginPath();
    ctx.arc(0, 0, 0.92, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#faf9ed';
    ctx.lineWidth = 0.075;
    const bike = (x: number, y: number, k: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(k, k);
      for (const wheel of [-0.47, 0.47]) {
        ctx.beginPath();
        ctx.arc(wheel, 0.17, 0.22, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(-0.47, 0.17);
      ctx.lineTo(-0.2, -0.2);
      ctx.lineTo(0.11, 0.17);
      ctx.lineTo(-0.47, 0.17);
      ctx.moveTo(0.11, 0.17);
      ctx.lineTo(0.33, -0.18);
      ctx.lineTo(0.47, 0.17);
      ctx.moveTo(0.33, -0.18);
      ctx.lineTo(0.24, -0.34);
      ctx.lineTo(0.43, -0.34);
      ctx.stroke();
      ctx.restore();
    };
    const person = (x: number, y: number, k: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(k, k);
      ctx.beginPath();
      ctx.arc(0.07, -0.35, 0.105, 0, 7);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0.04, -0.2);
      ctx.lineTo(-0.04, 0.08);
      ctx.lineTo(-0.24, 0.32);
      ctx.moveTo(-0.04, 0.08);
      ctx.lineTo(0.18, 0.32);
      ctx.moveTo(0.04, -0.14);
      ctx.lineTo(0.19, -0.02);
      ctx.stroke();
      ctx.restore();
    };
    if (['4.5.2', '4.5.3'].includes(code)) {
      bike(0, 0.35, 0.64);
      person(0, -0.25, 0.78);
    } else if (code.startsWith('4.5.')) {
      const bx = ['4.5.4', '4.5.6'].includes(code) ? -0.41 : 0.41;
      bike(bx, 0.02, 0.51);
      person(-bx, 0.03, 0.87);
      ctx.beginPath();
      ctx.moveTo(0, -0.77);
      ctx.lineTo(0, 0.77);
      ctx.stroke();
    } else bike(0, 0, 1.0);
    if (['4.4.2', '4.5.3', '4.5.6', '4.5.7'].includes(code)) {
      ctx.strokeStyle = '#c13b34';
      ctx.lineWidth = 0.15;
      ctx.beginPath();
      ctx.moveTo(-0.61, 0.62);
      ctx.lineTo(0.61, -0.62);
      ctx.stroke();
    }
  } else if (code === '5.20') {
    ctx.fillStyle = '#fff';
    ctx.fillRect(-1, -1, 2, 2);
    ctx.fillStyle = '#28568c';
    ctx.fillRect(-0.91, -0.91, 1.82, 1.82);
    polygon([[0, -0.76], [0.83, 0.65], [-0.83, 0.65]], '#fff');
    ctx.fillStyle = '#222829';
    ctx.beginPath();
    ctx.moveTo(-0.58, 0.48);
    ctx.bezierCurveTo(-0.32, 0.47, -0.27, 0.06, 0, 0.06);
    ctx.bezierCurveTo(0.27, 0.06, 0.32, 0.47, 0.58, 0.48);
    ctx.fill();
  } else if (code === '3.24') {
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#c23d36';
    ctx.lineWidth = 0.19;
    ctx.beginPath();
    ctx.arc(0, 0, 0.88, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#222829';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 1.02px sans-serif';
    ctx.fillText('30', 0, 0.06);
  } else if (code === '5.21') {
    ctx.fillStyle = '#f6f7ec';
    ctx.fillRect(-.72,-1,1.44,2);
    ctx.fillStyle = '#22558b';
    ctx.fillRect(-.66,-.94,1.32,1.88);
    ctx.fillStyle = '#faf9eb';
    ctx.fillRect(-.48,-.73,.46,.54);
    ctx.fillRect(-.1,-.4,.15,.21);
    ctx.fillRect(.1,-.52,.37,.15);
    polygon([[.11,-.52],[.2,-.68],[.34,-.68],[.44,-.52]],'#fbf9ed');
    for(const x of [.16,.40]){ctx.beginPath();ctx.arc(x,-.34,.056,0,Math.PI*2);ctx.fill();}
    ctx.beginPath();ctx.arc(-.16,.02,.1,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle='#faf9eb';ctx.lineWidth=.09;ctx.lineCap='round';
    for(const line of [[-.17,.17,-.22,.47,-.42,.74],[-.22,.47,-.04,.73],[-.19,.21,-.37,.39],[-.16,.22,.02,.34]]) {
      ctx.beginPath();ctx.moveTo(line[0],line[1]);
      for(let k=2;k<line.length;k+=2)ctx.lineTo(line[k],line[k+1]);
      ctx.stroke();
    }
    ctx.beginPath();ctx.arc(.16,.71,.075,0,Math.PI*2);ctx.fill();
  } else if (code === '6.4' || code === '5.16') {
    ctx.fillStyle = '#fffcf0';
    ctx.fillRect(-1, -1, 2, 2);
    ctx.fillStyle = '#245c98';
    ctx.fillRect(-0.93, -0.93, 1.86, 1.86);
    if (code === '6.4') {
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 1.65px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('P', 0, 0.08);
    } else {
      ctx.fillStyle = '#fbfaf2';
      ctx.fillRect(-0.72, -0.75, 1.44, 1.15);
      ctx.fillStyle = '#212925';
      ctx.fillRect(-0.5, -0.4, 1, 0.48);
      for (const x of [-0.35, -0.1, 0.15]) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(x, -0.34, 0.19, 0.16);
      }
      ctx.fillStyle = '#212925';
      for (const x of [-0.32, 0.32]) {
        ctx.beginPath();
        ctx.arc(x, 0.08, 0.105, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (code === '5.19.1' || code === '5.19.2') {
    ctx.fillStyle = '#fffded';
    ctx.fillRect(-1, -1, 2, 2);
    ctx.fillStyle = '#28568c';
    ctx.fillRect(-0.9, -0.9, 1.8, 1.8);
    polygon(
      [
        [0, -0.75],
        [0.8, 0.66],
        [-0.8, 0.66],
      ],
      '#fff',
    );
    if (code === '5.19.2') ctx.scale(-1, 1);
    // The crossing bars remain visible at map and street-sign sizes.
    for (const centre of [-0.46, -0.15, 0.16, 0.47])
      polygon([[centre - 0.07, 0.49], [centre + 0.06, 0.49],
        [centre + 0.12, 0.61], [centre - 0.06, 0.61]], '#293538');
    ctx.fillStyle = '#293538';
    ctx.beginPath();
    ctx.arc(0.16, -0.33, 0.115, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#293538';
    ctx.lineWidth = 0.11;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(0.1, -0.16);
    ctx.lineTo(-0.04, 0.15);
    ctx.lineTo(-0.34, 0.42);
    ctx.moveTo(-0.04, 0.15);
    ctx.lineTo(0.18, 0.22);
    ctx.lineTo(0.29, 0.44);
    ctx.moveTo(0.05, -0.1);
    ctx.lineTo(-0.2, -0.03);
    ctx.lineTo(-0.27, 0.13);
    ctx.moveTo(0.07, -0.12);
    ctx.lineTo(0.22, 0.03);
    ctx.lineTo(0.36, 0.03);
    ctx.stroke();
  } else {
    ctx.fillStyle = '#fffef5';
    ctx.fillRect(-1, -0.72, 2, 1.44);
    ctx.strokeStyle = '#425357';
    ctx.lineWidth = 0.1;
    ctx.strokeRect(-1, -0.72, 2, 1.44);
    ctx.fillStyle = '#263a40';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold .50px sans-serif';
    ctx.fillText(code, 0, 0);
  }
  ctx.restore();
}

export function priorityPlate(
  ctx: CanvasRenderingContext2D,
  arms: { outward: { x: number; z: number }; main: boolean }[],
  travel: { x: number; z: number },
  x: number,
  z: number,
  size: number,
) {
  ctx.save();
  ctx.translate(x, z);
  ctx.scale(size, size);
  ctx.fillStyle = '#fffcf3';
  ctx.fillRect(-1, -0.77, 2, 1.54);
  ctx.lineWidth = 0.055;
  ctx.strokeStyle = '#343a38';
  ctx.strokeRect(-0.98, -0.75, 1.96, 1.5);
  for (const a of arms) {
    ctx.lineWidth = a.main ? 0.18 : 0.073;
    const dx = -travel.z * a.outward.x + travel.x * a.outward.z,
      dy = -(travel.x * a.outward.x + travel.z * a.outward.z);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(dx * 0.8, dy * 0.61);
    ctx.stroke();
  }
  ctx.restore();
}
