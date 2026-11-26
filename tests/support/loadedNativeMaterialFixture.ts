import type { LoadedNativeMaterial } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import type { FixtureProgram, FixtureTextureImage } from "./materialProgramFixture";

const swatchPixels = { width: 4, height: 4, rgba: new Uint8Array(64).fill(255) };

export function loadedNativeMaterialOf(materialId: string, program: FixtureProgram, image: FixtureTextureImage): LoadedNativeMaterial {
  const parsedProgram = parseMaterialProgram(JSON.parse(JSON.stringify(program)));
  return { materialId, program: parsedProgram, plan: compileMaterialStagePlan(parsedProgram), texturePixels: new Map([[image.sha256, swatchPixels]]),
    textureMipChains: new Map() };
}
