import { describe, expect, expectTypeOf, it } from "vitest";
import type { WorldEvent } from "../../src/world/worldTypes";
import { listTypeScriptModules, readSourceImports } from "../support/sourceImportSpecifiers";

const displayCopySpecifierFragments = ["scripts/", "native_catalog", "weapongrp", "armorgrp", "skillgrp"];
const presentationModules = [...listTypeScriptModules("src/ui"), ...listTypeScriptModules("src/runtime")];
const sandboxHitTimeStandInImport = { modulePath: "src/runtime/createNativeSliceRuntime.ts", specifier: "../assets/native/skillgrpHitTimes" };

interface PresentationImport { readonly modulePath: string; readonly specifier: string }

function forbiddenDisplayCopyImports(imports: readonly PresentationImport[]): string[] {
  return imports
    .filter(sourceImport => displayCopySpecifierFragments.some(fragment => sourceImport.specifier.includes(fragment)))
    .filter(sourceImport => !(sourceImport.modulePath === sandboxHitTimeStandInImport.modulePath && sourceImport.specifier === sandboxHitTimeStandInImport.specifier))
    .map(sourceImport => `${sourceImport.modulePath} -> ${sourceImport.specifier}`);
}

type SkillCastEvent = Extract<WorldEvent, { type: "skill-cast" }>;

describe("server boundary invariants", () => {
  it("scans the ui and runtime modules", () => {
    expect(presentationModules).toContain("src/ui/nativeLocomotionControls.ts");
    expect(presentationModules).toContain("src/runtime/createNativeSliceRuntime.ts");
  });

  it("never imports a decoded display-copy table or a pipeline script into ui or runtime code, except the sandbox hit time stand-in", () => {
    const presentationImports = presentationModules.flatMap(modulePath => readSourceImports(modulePath)
      .map(sourceImport => ({ modulePath, specifier: sourceImport.specifier })));
    expect(presentationImports).toContainEqual(sandboxHitTimeStandInImport);
    expect(forbiddenDisplayCopyImports(presentationImports)).toEqual([]);
  });

  it("refuses a second importer of the skillgrp hit time reader and any other skillgrp import from the runtime", () => {
    expect(forbiddenDisplayCopyImports([sandboxHitTimeStandInImport,
      { modulePath: "src/ui/devSheet/castPicker.ts", specifier: "../../assets/native/skillgrpHitTimes" },
      { modulePath: "src/runtime/createNativeSliceRuntime.ts", specifier: "../assets/native/skillgrpTooltips" }])).toEqual([
      "src/ui/devSheet/castPicker.ts -> ../../assets/native/skillgrpHitTimes",
      "src/runtime/createNativeSliceRuntime.ts -> ../assets/native/skillgrpTooltips",
    ]);
  });

  it("carries only the cast identity and the server hit time on a skill-cast event, no client-computed outcome", () => {
    expectTypeOf<keyof SkillCastEvent>().toEqualTypeOf<"type" | "casterId" | "skillId" | "level" | "hitTimeMilliseconds" | "targetId">();
    expectTypeOf<SkillCastEvent>().toEqualTypeOf<{
      readonly type: "skill-cast";
      readonly casterId: string;
      readonly skillId: number;
      readonly level: number;
      readonly hitTimeMilliseconds: number;
      readonly targetId?: string;
    }>();
  });
});
