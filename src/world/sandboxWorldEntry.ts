import { isServerGameMinutes } from "../environment/model/nativeTimeClock";
import type { WorldEntry } from "./worldTypes";

export const serverGameMinutesParameter = "serverGameMinutes";

const signedDecimalIntegerPattern = /^-?\d+$/;

export function readSandboxWorldEntry(search: string): WorldEntry {
  const parameters = new URLSearchParams(search);
  if (!parameters.has(serverGameMinutesParameter)) return { serverGameMinutes: null };
  const values = parameters.getAll(serverGameMinutesParameter), text = values[0]!;
  const serverGameMinutes = Number(text);
  if (values.length !== 1 || !signedDecimalIntegerPattern.test(text) || !isServerGameMinutes(serverGameMinutes)) {
    throw new RangeError(`The ${serverGameMinutesParameter} parameter must be one signed 32-bit integer of game minutes, not "${values.join(", ")}".`);
  }
  return { serverGameMinutes };
}
