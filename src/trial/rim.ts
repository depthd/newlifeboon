// Angle increments let the driver pick up any part of the rim without a steering jump.
export function bindRim(
  rim: HTMLElement, grip: (held: boolean, angle?: number) => void, rotate: (radians: number) => void,
  mappedAngle?: (event: PointerEvent, holding: boolean) => number | null | undefined,
): () => void {
  let pointer: number | null = null;
  let previous: PointerEvent | null = null;
  function angle(e: PointerEvent) {
    const mapped = mappedAngle?.(e, pointer !== null);
    if (mapped !== undefined) return mapped;
    const box = rim.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2;
    const y = e.clientY - box.top - box.height / 2;
    return Math.hypot(x, y) > box.width * 0.17 ? Math.atan2(y, x) : null;
  }
  function release() {
    if (pointer === null) return;
    const id = pointer;
    pointer = null;
    previous = null;
    if (rim.hasPointerCapture(id)) rim.releasePointerCapture(id);
    grip(false);
  }
  rim.onpointerdown = (e) => {
    if (pointer !== null || e.button !== 0) return;
    const start = angle(e);
    if (start === null && mappedAngle?.(e, false) === null) return;
    e.preventDefault();
    pointer = e.pointerId;
    previous = e;
    rim.setPointerCapture(pointer);
    grip(true, start ?? undefined);
  };
  rim.onpointermove = (e) => {
    if (e.pointerId !== pointer) return;
    const next = angle(e);
    // Reproject both screen positions through the current camera. Looking
    // around or resizing the pane contributes no steering of its own.
    const lastAngle = previous && angle(previous);
    if (next !== null && lastAngle !== null) {
      const delta = next - lastAngle;
      rotate(Math.atan2(Math.sin(delta), Math.cos(delta)));
    }
    previous = e;
  };
  rim.onpointerup = rim.onpointercancel = rim.onlostpointercapture = (e) => {
    if (e.pointerId === pointer) release();
  };
  return release;
}
