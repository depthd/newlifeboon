import type { Driver } from '../car/controls.ts';
import type { Passport } from '../car/passport.ts';
import type { NivaCabin } from './niva-cabin.ts';

export const wheelLock = (p: Passport) => p.steerLock * p.рулевое;

/** Both driving modes use the same projected rim, hand placement and ratio. */
export function bindCabinRim(
  rim: HTMLElement,
  active: () => { cabin: Pick<NivaCabin, 'pointerAngle'> & Partial<Pick<NivaCabin, 'grips'>>; driver: Driver; passport: Passport } | undefined,
  wheelAngle: () => number,
  onGrab?: () => void,
  panel: HTMLElement = rim,
): () => void {
  return bindRim(rim, (held, angle) => {
    if (held) onGrab?.();
    const state = active();
    if (!state) return;
    state.driver.gripRim(held);
    state.cabin.grips?.hold(held ? angle ?? null : null, wheelAngle());
  }, radians => {
    const state = active();
    if (state) state.driver.turnRim(radians / wheelLock(state.passport));
  }, (event, holding) => {
    const box = panel.getBoundingClientRect();
    if (!holding && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) return null;
    return active()?.cabin.pointerAngle(event.clientX - box.left, event.clientY - box.top, holding) ?? null;
  });
}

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
