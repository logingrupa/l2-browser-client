import { describe, expect, expectTypeOf, it } from "vitest";
import type { WorldEvent } from "../../src/world/worldTypes";
import { listTypeScriptModules, readSourceImports, readSourceTextImports, type SourceImport } from "../support/sourceImportSpecifiers";

const displayCopySpecifierFragments = ["scripts/", "native_catalog", "weapongrp", "armorgrp", "skillgrp"];
const presentationModules = [...listTypeScriptModules("src/ui"), ...listTypeScriptModules("src/runtime")];
const servedSkillCastTablesModule = "src/assets/native/servedSkillCastTables.ts";
const servedSkillCastTablesImport = { modulePath: "src/runtime/createNativeSliceRuntime.ts", specifier: "../assets/native/servedSkillCastTables" };

interface ReachedImport extends SourceImport { readonly modulePath: string }

function reachedValueImports(rootModules: readonly string[], importsOf: (modulePath: string) => readonly SourceImport[]): ReachedImport[] {
  const visited = new Set<string>(), reached: ReachedImport[] = [];
  const visit = (modulePath: string) => {
    if (visited.has(modulePath) || modulePath === servedSkillCastTablesModule) return;
    visited.add(modulePath);
    for (const sourceImport of importsOf(modulePath)) {
      if (sourceImport.typeOnly) continue;
      reached.push({ modulePath, ...sourceImport });
      if (sourceImport.resolvedModulePath?.endsWith(".ts")) visit(sourceImport.resolvedModulePath);
    }
  };
  rootModules.forEach(visit);
  return reached;
}

function forbiddenTableImports(imports: readonly ReachedImport[]): string[] {
  return imports
    .filter(sourceImport => sourceImport.resolvedModulePath === servedSkillCastTablesModule
      || displayCopySpecifierFragments.some(fragment => sourceImport.specifier.includes(fragment)))
    .filter(sourceImport => !(sourceImport.modulePath === servedSkillCastTablesImport.modulePath && sourceImport.specifier === servedSkillCastTablesImport.specifier))
    .map(sourceImport => `${sourceImport.modulePath} -> ${sourceImport.specifier}`);
}

function syntheticImports(sourceTextByModule: Readonly<Record<string, string>>) {
  return (modulePath: string) => readSourceTextImports(modulePath, sourceTextByModule[modulePath] ?? "");
}

type SkillCastEvent = Extract<WorldEvent, { type: "skill-cast" }>;
type SkillCastCanceledEvent = Extract<WorldEvent, { type: "skill-cast-canceled" }>;

describe("server boundary invariants", () => {
  it("scans the ui and runtime modules", () => {
    expect(presentationModules).toContain("src/ui/nativeLocomotionControls.ts");
    expect(presentationModules).toContain("src/runtime/createNativeSliceRuntime.ts");
  });

  it("reaches no decoded table or pipeline script from ui or runtime code, directly or through any module, except the served skill cast tables owner", () => {
    const reached = reachedValueImports(presentationModules, readSourceImports);
    expect(reached).toContainEqual(expect.objectContaining(servedSkillCastTablesImport));
    expect(forbiddenTableImports(reached)).toEqual([]);
  });

  it("refuses a second importer of the served skill cast tables owner and a table reader reached through another module", () => {
    const importsOf = syntheticImports({
      "src/runtime/createNativeSliceRuntime.ts": 'import { createServedSkillCastTables } from "../assets/native/servedSkillCastTables";\n'
        + 'import { wireSkillCastAnimation } from "../animation/skillCastAnimationWiring";',
      "src/ui/devSheet/castPicker.ts": 'import { createServedSkillCastTables } from "../../assets/native/servedSkillCastTables";',
      "src/animation/skillCastAnimationWiring.ts": 'import { createWeapongrpHandnessOfItem } from "../assets/native/weapongrpHandness";\n'
        + 'import type { SkillAnimationTokenOfSkill } from "../assets/native/skillgrpCastColumns";',
    });
    expect(forbiddenTableImports(reachedValueImports(["src/runtime/createNativeSliceRuntime.ts", "src/ui/devSheet/castPicker.ts"], importsOf))).toEqual([
      "src/animation/skillCastAnimationWiring.ts -> ../assets/native/weapongrpHandness",
      "src/ui/devSheet/castPicker.ts -> ../../assets/native/servedSkillCastTables",
    ]);
  });

  it("treats only a whole-statement type import as type-only", () => {
    expect(readSourceTextImports("src/runtime/example.ts", 'import type { A } from "./skillgrpA";\nimport { type B, c } from "./skillgrpB";')
      .map(sourceImport => sourceImport.typeOnly)).toEqual([true, false]);
  });

  it("carries only the cast identity, the server hit time and the MagicSkillUse first short list as served on a skill-cast event, no client-computed outcome", () => {
    expectTypeOf<keyof SkillCastEvent>().toEqualTypeOf<"type" | "casterId" | "skillId" | "level" | "hitTimeMilliseconds" | "magicSkillUseFirstShortList" | "targetId">();
    expectTypeOf<SkillCastEvent>().toEqualTypeOf<{
      readonly type: "skill-cast";
      readonly casterId: string;
      readonly skillId: number;
      readonly level: number;
      readonly hitTimeMilliseconds: number;
      readonly magicSkillUseFirstShortList: readonly number[];
      readonly targetId?: string;
    }>();
  });

  it("carries only the caster on a skill-cast-canceled event, no client-computed cast state or outcome", () => {
    expectTypeOf<keyof SkillCastCanceledEvent>().toEqualTypeOf<"type" | "casterId">();
  });
});
