export type ServedPawnSpeedRateField = "attackSpeedRate" | "moveMultiplier" | "castSpeedRate";

const fieldsServedAtZero: ReadonlySet<ServedPawnSpeedRateField> = new Set(["castSpeedRate"]);

export function requireServedPawnSpeedRate(field: ServedPawnSpeedRateField, served: unknown): number | null {
  if (served === undefined || served === null) return null;
  const servedAtZero = fieldsServedAtZero.has(field);
  if (typeof served !== "number" || !Number.isFinite(served) || served < 0 || (served === 0 && !servedAtZero)) {
    throw new RangeError(`The served ${field} must be a finite ${servedAtZero ? "non-negative" : "positive"} number, got ${String(served)}.`);
  }
  return Math.fround(served);
}
