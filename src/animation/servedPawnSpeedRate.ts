export type ServedPawnSpeedRateField = "attackSpeedRate" | "moveMultiplier" | "castSpeedRate";

export function requireServedPawnSpeedRate(field: ServedPawnSpeedRateField, served: unknown): number | null {
  if (served === undefined || served === null) return null;
  if (typeof served !== "number" || !Number.isFinite(served) || served <= 0) {
    throw new RangeError(`The served ${field} must be a finite positive number, got ${String(served)}.`);
  }
  return Math.fround(served);
}
