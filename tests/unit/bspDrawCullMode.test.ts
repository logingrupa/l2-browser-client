import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/bsp-cull-rm31-fixtures.json?raw";
import { passCullMode, type DrawCullMode } from "../../src/shared/drawCullMode";
import {
  BSP_DRAW_CULL_CONSTANTS, bspDrawCullMode, sceneCullModeOfDeterminant, sectionCullMode, sectionPolyFlagsOfSurface,
} from "../../src/scene/world/bspVisibility/core/bspDrawCullMode";

interface FixtureSet { readonly name: string; readonly cases: readonly Record<string, unknown>[] }
interface Fixtures {
  readonly sectionPolyFlagsMask: { readonly value: number };
  readonly drawCullNoneFlags: { readonly value: number };
  readonly fixtureSets: readonly FixtureSet[];
  readonly worldFlagDistribution: { readonly rows: readonly { readonly polyFlagsHex: string; readonly sectionMaskedHex: string; readonly hasPFTwoSided: boolean }[] };
}

const fixtures = JSON.parse(fixturesText) as Fixtures;
const casesOf = (name: string) => fixtures.fixtureSets.find(set => set.name === name)!.cases;
const direct3dCullNameOfMode: Readonly<Record<DrawCullMode, string>> = { clockwise: "D3DCULL_CW", "counter-clockwise": "D3DCULL_CCW", none: "D3DCULL_NONE" };
const modeOfDirect3dCullName = (name: unknown) => (Object.entries(direct3dCullNameOfMode).find(([, direct3dName]) => direct3dName === name)![0]) as DrawCullMode;
const direct3dCullNameOfValue = (value: number) => casesOf("d3d-setcullmode").find(row => row.stateCacheD3DCull === value)!.d3dCullName;

describe("BSP draw cull mode (RM-31)", () => {
  it("holds the BuildRenderData section mask and the FBspDrawList CM_None test of the pinned report", () => {
    expect([BSP_DRAW_CULL_CONSTANTS.sectionPolyFlagsMask.runtimeDefault, BSP_DRAW_CULL_CONSTANTS.drawCullNoneFlags.runtimeDefault])
      .toEqual([fixtures.sectionPolyFlagsMask.value, fixtures.drawCullNoneFlags.value]);
  });

  it.each(casesOf("engine-determinant-cull-branch").map(row => [row.scenario, row] as const))(
    "takes the scene cull of the %s determinant", (_, row) => {
      expect(direct3dCullNameOfMode[sceneCullModeOfDeterminant(row.determinant as number)]).toBe(row.expectedD3DCullModeName);
    });

  it("keeps clockwise for a NaN determinant, as fcomp leaves C0 and C3 set", () => {
    expect(sceneCullModeOfDeterminant(Number.NaN)).toBe("clockwise");
  });

  it.each(casesOf("d3d-applymaterialpass-cull").map(row => [row.passTwoSided, row.incomingName, row] as const))(
    "turns pass TwoSided %s over an incoming %s into the ApplyMaterialPass cull", (_, __, row) => {
      expect(direct3dCullNameOfMode[passCullMode(modeOfDirect3dCullName(row.incomingName), row.passTwoSided === 1)])
        .toBe(direct3dCullNameOfValue(row.outputCurrentStateCull as number));
    });

  it.each(fixtures.worldFlagDistribution.rows.map(row => [row.polyFlagsHex, row] as const))(
    "masks 20_21 surface flags %s into the section flags and draws a PF_TwoSided section without culling", (_, row) => {
      const sectionFlags = sectionPolyFlagsOfSurface(Number(row.polyFlagsHex));
      expect(`0x${sectionFlags.toString(16)}`).toBe(row.sectionMaskedHex);
      expect(sectionCullMode("clockwise", sectionFlags)).toBe(row.hasPFTwoSided ? "none" : "clockwise");
      expect(sectionCullMode("counter-clockwise", sectionFlags)).toBe(row.hasPFTwoSided ? "none" : "counter-clockwise");
    });

  it("lets either a section flag or the pass TwoSided disable culling and otherwise keeps the scene cull", () => {
    const twoSidedSection = sectionPolyFlagsOfSurface(Number(fixtures.worldFlagDistribution.rows.find(row => row.hasPFTwoSided)!.polyFlagsHex));
    expect([bspDrawCullMode("clockwise", 0, false), bspDrawCullMode("counter-clockwise", 0, false), bspDrawCullMode("clockwise", 0, true),
      bspDrawCullMode("clockwise", twoSidedSection, false)]).toEqual(["clockwise", "counter-clockwise", "none", "none"]);
  });
});
