import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const retainedPowerStrikeManifestSha256 = "82e36ae7305abade2520dba335839c7422d878e6c07caa95323b47f7626f0afd";
export const retainedPowerStrikeStageDirectory = resolve(`artifacts/native-parity/research/native-power-strike-components-20261107/staging/output/${retainedPowerStrikeManifestSha256}`);
export const retainedPowerStrikeManifestPath = resolve(retainedPowerStrikeStageDirectory, "manifest.json");
export const retainedPowerStrikeManifestPresent = existsSync(retainedPowerStrikeManifestPath);
export const retainedPowerStrikeAbsentReason = `needs the gitignored retained Power Strike research output at ${retainedPowerStrikeManifestPath}`;
