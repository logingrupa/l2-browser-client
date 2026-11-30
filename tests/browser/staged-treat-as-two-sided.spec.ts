import { expect, test } from "@playwright/test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { blendFactorsForMaterial } from "../../src/materials/ue2/model/blendTable";
import { parseMaterialProgram, programField, programNode, type MaterialProgram, type MaterialProgramNode } from "../../src/materials/ue2/model/materialProgram";
import { colourModifierClass, finalBlendClass, walkModifierChain } from "../../src/materials/ue2/model/modifierChain";
import { resolveNativeStoreRoot } from "../../vite/nativeStoreRootPlugin";

interface ServedProgram {
  readonly directory: string;
  readonly program: MaterialProgram;
}

const laneName = process.env.NATIVE_STORE_ROOT ?? "";
const programsFolderName = "native-materials";
const programFileName = "program.json";

function programDirectoriesIn(storeRoot: string): string[] {
  const programsFolder = resolve(storeRoot, programsFolderName);
  if (!existsSync(programsFolder)) return [];
  return readdirSync(programsFolder).filter(directory => existsSync(resolve(programsFolder, directory, programFileName)));
}

function servedProgramFilesByDirectory(): Map<string, string> {
  const { storeRoot, sharedStoreRoot } = resolveNativeStoreRoot(process.cwd(), laneName);
  const servedProgramFiles = new Map<string, string>();
  for (const storeRootInServingOrder of [storeRoot, sharedStoreRoot]) {
    for (const directory of programDirectoriesIn(storeRootInServingOrder)) {
      if (!servedProgramFiles.has(directory)) servedProgramFiles.set(directory, resolve(storeRootInServingOrder, programsFolderName, directory, programFileName));
    }
  }
  return servedProgramFiles;
}

function servedPrograms(): ServedProgram[] {
  return [...servedProgramFilesByDirectory()].sort(([left], [right]) => left.localeCompare(right))
    .map(([directory, programFile]) => ({ directory, program: parseMaterialProgram(JSON.parse(readFileSync(programFile, "utf8"))) }));
}

function bareShaderTerminal(program: MaterialProgram): MaterialProgramNode | null {
  const { modifiers, end } = walkModifierChain(program, programNode(program, program.root));
  if (end.kind !== "terminal" || end.node.class !== "Engine.Shader") return null;
  return modifiers.some(node => node.class === colourModifierClass || node.class === finalBlendClass) ? null : end.node;
}

function authoredFlag(node: MaterialProgramNode, fieldName: string): boolean {
  return programField(node, fieldName)?.value === true;
}

test.skip(laneName === "", "run with NATIVE_STORE_ROOT=<lane> so the spec reads the program set that lane serves over public/l2");

test("keeps the pass value 0 on every staged program whose modifier chain ends in a bare Shader that authors TreatAsTwoSided (RM-33, RM-37)", () => {
  const authoredTerminals = servedPrograms().flatMap(({ directory, program }) => {
    const terminal = bareShaderTerminal(program);
    return terminal !== null && authoredFlag(terminal, "TreatAsTwoSided") ? [{ directory, program, terminal }] : [];
  });
  expect(authoredTerminals.length, "served programs whose chain ends in a bare Shader authoring TreatAsTwoSided").toBeGreaterThan(0);
  expect(authoredTerminals.filter(({ terminal }) => authoredFlag(terminal, "TwoSided")).length,
    "authored TreatAsTwoSided programs that also author TwoSided").toBeGreaterThan(0);
  const directoriesWithoutPassValueZero = authoredTerminals.filter(({ program }) => {
    const blend = blendFactorsForMaterial(program);
    return blend.status !== "resolved" || blend.twoSided;
  }).map(({ directory }) => directory);
  expect(directoriesWithoutPassValueZero).toEqual([]);
});
