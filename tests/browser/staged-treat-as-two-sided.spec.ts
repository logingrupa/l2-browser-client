import { expect, test } from "@playwright/test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { blendFactorsForMaterial, shaderTreatAsTwoSidedPassValueUntracedReason } from "../../src/materials/ue2/model/blendTable";
import { parseMaterialProgram, programField, programNode, type MaterialProgram } from "../../src/materials/ue2/model/materialProgram";

const laneName = process.env.NATIVE_STORE_ROOT ?? "";
const programsFolder = resolve("artifacts/lane-store", laneName, "l2/native-materials");

function stagedPrograms(): MaterialProgram[] {
  return readdirSync(programsFolder).map(directory => resolve(programsFolder, directory, "program.json")).filter(existsSync)
    .map(path => parseMaterialProgram(JSON.parse(readFileSync(path, "utf8"))));
}

function rootAuthorsTreatAsTwoSided(program: MaterialProgram): boolean {
  const root = programNode(program, program.root);
  return root.class === "Engine.Shader" && programField(root, "TreatAsTwoSided")?.value === true;
}

test.skip(laneName === "" || !existsSync(programsFolder), "run with NATIVE_STORE_ROOT=<lane> on a lane store that holds native-materials");

test("names the untraced TreatAsTwoSided pass value on exactly the staged programs whose bare Shader root authors TreatAsTwoSided (RM-33)", () => {
  const programs = stagedPrograms();
  const authored = programs.filter(rootAuthorsTreatAsTwoSided).map(program => program.root).sort();
  const named = programs.filter(program => {
    const blend = blendFactorsForMaterial(program);
    return blend.status === "resolved" && blend.twoSidedGap === shaderTreatAsTwoSidedPassValueUntracedReason;
  }).map(program => program.root).sort();
  writeFileSync(`test-results/staged-treat-as-two-sided-${laneName}.json`, JSON.stringify({ programs: programs.length, authored: authored.length, named: named.length }, null, 2));
  expect(named).toEqual(authored);
});
