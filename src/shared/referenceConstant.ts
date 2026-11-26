export type ReferenceConstantStatus = "ue2-data" | "unconfirmed" | "confirmed-interlude" | "corrected-interlude" | "unknown";

export interface ReferenceConstantRow<Value> {
  readonly id: string;
  readonly value: Value;
  readonly provenance: string;
  readonly status: ReferenceConstantStatus;
  readonly interludeEvidence: string | null;
  readonly runtimeDefault: Value;
}

export function confirmedInterludeConstantRow<Value>(id: string, value: Value, provenance: string): ReferenceConstantRow<Value> {
  return { id, value, provenance, status: "confirmed-interlude", interludeEvidence: provenance, runtimeDefault: value };
}

export function unresolvedRuntimeDefaultRow<Value>(id: string, runtimeDefault: Value, provenance: string): ReferenceConstantRow<Value> {
  return { id, value: runtimeDefault, provenance, status: "unknown", interludeEvidence: null, runtimeDefault };
}
