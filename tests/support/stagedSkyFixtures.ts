import { readFileSync } from "node:fs";
import { blendFactorsForMaterial } from "../../src/materials/ue2/model/blendTable";
import { parseMaterialProgram, type MaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { decodeSkyLevelVisibility, type SkyLevelVisibilityModel } from "../../src/scene/world/bspVisibility/core/skyLevelVisibilityFrame";

const stagedFolder = new URL("../fixtures/environment/skylevel-visibility/", import.meta.url);
const listedPrograms = (JSON.parse(readFileSync(new URL("material-programs.json", stagedFolder), "utf8")) as { materials: { root: string; program: string }[] }).materials;

export function stagedSkyVisibilityModel(): SkyLevelVisibilityModel {
  return decodeSkyLevelVisibility(JSON.parse(readFileSync(new URL("visibility.json", stagedFolder), "utf8")),
    new Uint8Array(readFileSync(new URL("payload.bin", stagedFolder))));
}

export function stagedSkyProgram(root: string): { readonly materialId: string; readonly program: MaterialProgram } {
  const listed = listedPrograms.find(entry => entry.root.toLowerCase() === root.toLowerCase());
  if (listed === undefined) throw new Error(`the staged skylevel fixture holds no program for ${root}`);
  return { materialId: listed.program, program: parseMaterialProgram(JSON.parse(readFileSync(new URL(`material-programs/${listed.program}`, stagedFolder), "utf8"))) };
}

export function stagedPassTwoSided(root: string): boolean {
  const blend = blendFactorsForMaterial(stagedSkyProgram(root).program);
  if (blend.status !== "resolved") throw new Error(`the staged ${root} program blend is ${blend.reason}`);
  return blend.twoSided;
}

export function partPassTwoSidedOfDraws(model: SkyLevelVisibilityModel, draws: readonly { readonly material: string; readonly nodeIndices: readonly number[] }[]): boolean[] {
  const passTwoSided = Array<boolean>(model.partCount).fill(false);
  for (const draw of draws) for (const node of draw.nodeIndices) passTwoSided[model.rangePart[model.nodeRange[node]!]!] = stagedPassTwoSided(draw.material);
  return passTwoSided;
}
