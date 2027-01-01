// Shared by the demo dashboard and scripts/demo-seed.mjs, which Node runs directly: import nothing here.

/**
 * Deterministic jitter. The demo build feeds stackvitals.app and the committed screenshots, so
 * this must never use Math.random() — the same day must always render the same chart.
 */
export function jitter(index: number, seed: number): number {
  const value = Math.sin(index * 12.9898 + seed * 78.233) * 43758.5453;

  return value - Math.floor(value);
}

/** Splits a whole number in proportion to the weights, so the parts add up to it exactly. */
export function splitWhole(total: number, weights: number[]): number[] {
  const sum = weights.reduce((running, weight) => running + weight, 0);
  let seen = 0;
  let assigned = 0;

  return weights.map((weight) => {
    seen += weight;
    const part = Math.round((total * seen) / sum) - assigned;
    assigned += part;

    return part;
  });
}
