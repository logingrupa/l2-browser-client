import { readFileSync } from "node:fs";

export const equipmentRw15CasesPath = "tests/fixtures/equipment-rw15/rw15-1-equip-cases.json";
export const equipmentRw15ManifestPath = "tests/fixtures/equipment-rw15/manifest.json";

export interface EquipmentRw15Row {
  readonly ms: number;
  readonly event: string;
  readonly value?: unknown;
  readonly va?: string;
  readonly caller?: string;
  readonly clip?: string;
  readonly frame?: number;
  readonly action62c?: number;
  readonly action62cBefore?: number;
  readonly returned?: number;
}

export interface EquipmentRw15Cases {
  readonly delivery: string;
  readonly claim: string;
  readonly manifestSha256: string;
  readonly eventsSha256: string;
  readonly q1Sha256: string;
  readonly cases: Readonly<Record<string, readonly EquipmentRw15Row[]>>;
}

export const equipmentRw15CasesBytes = readFileSync(equipmentRw15CasesPath);
export const equipmentRw15ManifestBytes = readFileSync(equipmentRw15ManifestPath);
export const equipmentRw15 = JSON.parse(equipmentRw15CasesBytes.toString("utf8")) as EquipmentRw15Cases;
export const equipmentRw15Manifest = JSON.parse(equipmentRw15ManifestBytes.toString("utf8")) as { readonly files: Readonly<Record<string, string>> };

export function equipmentRw15Case(name: string): readonly EquipmentRw15Row[] {
  const rows = equipmentRw15.cases[name];
  if (rows === undefined) throw new Error(`${equipmentRw15CasesPath} holds no case ${name}.`);
  return rows;
}
