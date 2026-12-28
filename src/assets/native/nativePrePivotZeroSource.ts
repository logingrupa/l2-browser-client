export const prePivotZeroAnswer = "RW-2 q5";

const sha256Pattern = /^[a-f0-9]{64}$/;
const hexAddressPattern = /^0x[0-9a-f]+$/;
const zeroSourceFields = ["answer", "answerSha256", "unportedWriters"];

export interface NativePrePivotUnportedWriter {
  readonly writer: string;
  readonly address: string;
}

export interface NativePrePivotZeroSource {
  readonly answer: typeof prePivotZeroAnswer;
  readonly answerSha256: string;
  readonly unportedWriters: readonly NativePrePivotUnportedWriter[];
}

export type NativePrePivot = readonly [number, number, number];

function refuse(owner: string, message: string): never {
  throw new Error(`${owner} PrePivot ${message}.`);
}

export function isZeroPrePivot(prePivot: NativePrePivot): boolean {
  return prePivot.every(axis => axis === 0);
}

export function parseNativePrePivotZeroSource(source: Readonly<Record<string, unknown>>, owner: string): NativePrePivotZeroSource {
  const { answer, answerSha256, unportedWriters } = source;
  if (answer !== prePivotZeroAnswer || typeof answerSha256 !== "string" || !sha256Pattern.test(answerSha256)) {
    refuse(owner, `zero source must cite ${prePivotZeroAnswer} with its sha256`);
  }
  if (!Array.isArray(unportedWriters) || !unportedWriters.length || unportedWriters.length > 16) refuse(owner, "zero source must name its unported writers");
  return { answer: prePivotZeroAnswer, answerSha256, unportedWriters: (unportedWriters as unknown[]).map(entry => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || Object.keys(entry).length !== 2) refuse(owner, "unported writer is invalid");
    const { writer, address } = entry as Record<string, unknown>;
    if (typeof writer !== "string" || !writer || typeof address !== "string" || !hexAddressPattern.test(address)) refuse(owner, "unported writer is invalid");
    return { writer, address };
  }) };
}

export function parseExactNativePrePivotZeroSource(value: unknown, owner: string): NativePrePivotZeroSource {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== zeroSourceFields.length ||
    zeroSourceFields.some(field => !Object.hasOwn(value, field))) refuse(owner, `zero source must hold exactly ${zeroSourceFields.join(", ")}`);
  return parseNativePrePivotZeroSource(value as Record<string, unknown>, owner);
}

export function prePivotOfAxisRecord(value: unknown, owner: string): NativePrePivot {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 3) refuse(owner, "value must be an X, Y, Z record");
  const { X, Y, Z } = value as Record<string, unknown>;
  if (![X, Y, Z].every(axis => typeof axis === "number" && Number.isFinite(axis))) refuse(owner, "value must hold finite X, Y and Z");
  return [X as number, Y as number, Z as number];
}
