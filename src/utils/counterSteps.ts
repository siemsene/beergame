// The values an animated counter shows on its way from one number to another.
// Small changes tick one unit at a time; large changes take bigger steps so the
// counter always finishes within `maxSteps` ticks (it used to take one tick
// per unit, so 12 -> 100 ran for over ten seconds).

/** Every value after `from`, ending exactly at `to`; empty if they are equal. */
export function counterSteps(from: number, to: number, maxSteps = 7): number[] {
  const distance = Math.abs(to - from);
  if (distance === 0) return [];
  const steps = Math.min(distance, Math.max(1, maxSteps));
  const dir = to > from ? 1 : -1;
  const values: number[] = [];
  for (let i = 1; i <= steps; i++) {
    values.push(from + dir * Math.round((distance * i) / steps));
  }
  return values;
}
