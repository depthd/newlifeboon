// Angle increments let the driver pick up any part of the rim without a steering jump.
export function bindRim(
  rim: HTMLElement, grip: (held: boolean) => void, rotate: (radians: number) => void,
): () => void {
  let pointer: number | null = null;
  let lastAngle: number | null = null;
  function angle(e: PointerEvent) {
    const box = rim.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2;
    const y = e.clientY - box.top - box.height / 2;
    return Math.hypot(x, y) > box.width * 0.17 ? Math.atan2(y, x) : null;
  }
  function release() {
    if (pointer === null) return;
    const id = pointer;
    pointer = null;
    lastAngle = null;
    if (rim.hasPointerCapture(id)) rim.releasePointerCapture(id);
    grip(false);
  }
  rim.onpointerdown = (e) => {
    if (pointer !== null || e.button !== 0) return;
    e.preventDefault();
    pointer = e.pointerId;
    lastAngle = angle(e);
    rim.setPointerCapture(pointer);
    grip(true);
  };
  rim.onpointermove = (e) => {
    if (e.pointerId !== pointer) return;
    const next = angle(e);
    if (next !== null && lastAngle !== null) {
      const delta = next - lastAngle;
      rotate(Math.atan2(Math.sin(delta), Math.cos(delta)));
    }
    lastAngle = next;
  };
  rim.onpointerup = rim.onpointercancel = rim.onlostpointercapture = (e) => {
    if (e.pointerId === pointer) release();
  };
  return release;
}
