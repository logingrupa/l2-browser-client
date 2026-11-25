import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { blendFactorsForMaterial, shaderTreatAsTwoSidedPassValueUntracedReason } from "../../src/materials/ue2/model/blendTable";
import { parseMaterialProgram, programField, programNode, type MaterialProgram, type MaterialProgramNode } from "../../src/materials/ue2/model/materialProgram";
import { colourModifierClass, finalBlendClass, walkModifierChain } from "../../src/materials/ue2/model/modifierChain";

interface PinnedProgramSet {
  readonly lane: string;
  readonly programs: number;
  readonly authored: number;
  readonly authoredTwoSided: number;
}

const pinnedProgramSetsBySha256 = new Map<string, PinnedProgramSet>([
  ["00d406532cdf7ac4f09518c77bd95d91df73d9dbcf1e45e44fbb341a9fcd4815", { lane: "world", programs: 30812, authored: 467, authoredTwoSided: 32 }],
  ["5706345efb8b602a98fa7b2d3209d1bbe78c467d8c6fd966f2b1ddb196363f3f", { lane: "integration", programs: 34282, authored: 467, authoredTwoSided: 32 }],
]);

const laneName = process.env.NATIVE_STORE_ROOT ?? "";
const programsFolder = resolve("artifacts/lane-store", laneName, "l2/native-materials");

function stagedProgramDirectories(): string[] {
  return readdirSync(programsFolder).filter(directory => existsSync(resolve(programsFolder, directory, "program.json"))).sort();
}

function stagedProgram(directory: string): MaterialProgram {
  return parseMaterialProgram(JSON.parse(readFileSync(resolve(programsFolder, directory, "program.json"), "utf8")));
}

function programSetSha256(directories: readonly string[]): string {
  return createHash("sha256").update(directories.join("\n"), "utf8").digest("hex");
}

function bareShaderTerminal(program: MaterialProgram): MaterialProgramNode | null {
  const { modifiers, end } = walkModifierChain(program, programNode(program, program.root));
  if (end.kind !== "terminal" || end.node.class !== "Engine.Shader") return null;
  return modifiers.some(node => node.class === colourModifierClass || node.class === finalBlendClass) ? null : end.node;
}

function authoredFlag(node: MaterialProgramNode, fieldName: string): boolean {
  return programField(node, fieldName)?.value === true;
}

test.skip(laneName === "" || !existsSync(programsFolder), "run with NATIVE_STORE_ROOT=<lane> on a lane store that holds native-materials");

test("names the untraced TreatAsTwoSided pass value on exactly the staged programs whose modifier chain ends in a bare Shader that authors TreatAsTwoSided (RM-33)", () => {
  const directories = stagedProgramDirectories();
  const pinned = pinnedProgramSetsBySha256.get(programSetSha256(directories));
  expect(pinned, `program set ${programSetSha256(directories)} of ${directories.length} programs has no pinned TreatAsTwoSided count`).toBeDefined();
  const programs = directories.map(stagedProgram);
  const authoredTerminals = programs.flatMap(program => {
    const terminal = bareShaderTerminal(program);
    return terminal !== null && authoredFlag(terminal, "TreatAsTwoSided") ? [{ program, terminal }] : [];
  });
  const authored = authoredTerminals.map(({ program }) => program);
  const authoredTwoSided = authoredTerminals.filter(({ terminal }) => authoredFlag(terminal, "TwoSided")).map(({ program }) => program);
  const named = programs.filter(program => {
    const blend = blendFactorsForMaterial(program);
    return blend.status === "resolved" && blend.twoSidedGap === shaderTreatAsTwoSidedPassValueUntracedReason;
  });
  expect({ lane: laneName, programs: programs.length, authored: authored.length, authoredTwoSided: authoredTwoSided.length }).toEqual(pinned);
  expect(authored.length).toBeGreaterThan(0);
  expect(named.map(program => program.root).sort()).toEqual(authored.map(program => program.root).sort());
  expect(authoredTwoSided.map(blendFactorsForMaterial).every(blend => blend.status === "resolved" && !blend.twoSided)).toBe(true);
});
