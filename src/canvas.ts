export function resizeCanvas(canvas: HTMLCanvasElement) {
  const w = Math.round(canvas.clientWidth);
  const h = Math.round(canvas.clientHeight);
  const scale = Math.min(1.65, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  return { w, h, ctx };
}
