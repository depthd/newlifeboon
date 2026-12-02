/** Slip speed that shears the soil after allowing for recoverable tread flex. */
export function mudSliding(spin: number, radius: number, along: number, across: number): number {
  return Math.max(0, Math.hypot(spin * radius - along, across) - 0.15 * Math.abs(along) - 0.14);
}
