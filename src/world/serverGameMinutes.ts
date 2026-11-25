const signedInt32Minimum = -0x80000000;
const signedInt32Maximum = 0x7fffffff;

export function isServerGameMinutes(gameMinutes: number): boolean {
  return Number.isInteger(gameMinutes) && gameMinutes >= signedInt32Minimum && gameMinutes <= signedInt32Maximum;
}

export function requireServerGameMinutes(gameMinutes: number): number {
  if (!isServerGameMinutes(gameMinutes)) throw new RangeError(`Server time ${gameMinutes} must be a signed 32-bit integer of game minutes.`);
  return gameMinutes;
}
