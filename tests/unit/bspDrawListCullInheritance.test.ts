import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/bsp-cull-inheritance-rm39-fixtures.json?raw";
import { passCullMode, type DrawCullMode, type SceneCullMode } from "../../src/shared/drawCullMode";
import { bspDrawListPassesWithoutCulling, sceneCullModeOfDeterminant } from "../../src/scene/world/bspVisibility/core/bspDrawCullMode";
import { bspNodeSetCulls } from "../../src/scene/world/lighting/bspSectionDraw";

interface ReplayDraw { readonly node: number | null; readonly sunZone: boolean; readonly passTwoSided: number; readonly direct3dCull: number }
interface ReplayList { readonly section: number; readonly sectionPolyFlags: number; readonly material: string; readonly draws: readonly ReplayDraw[]; readonly savedCullAfterPop: number }
interface ReplayScenario { readonly name: string; readonly determinant: number; readonly sceneDirect3dCull: number; readonly lists: readonly ReplayList[] }
interface SkySample { readonly role: string; readonly section: number; readonly sectionPolyFlags: number; readonly nodes: readonly number[]; readonly passTwoSided: number;
  readonly savedCull: number; readonly direct3dCull: number; readonly lastSetCullModeDirect3dCull: number }
interface CensusSection { readonly map: string; readonly section: number; readonly sectionPolyFlags: number; readonly sunNodes: number; readonly shelteredNodes: number;
  readonly requiresSorting: boolean; readonly passTwoSidedUnwrapped: number; readonly passTwoSidedWrapped: number; readonly withoutCullingUnwrapped: boolean;
  readonly withoutCullingWrapped: boolean }
interface Fixtures {
  readonly source: { readonly commit: string; readonly manifestSha256: string; readonly verifier: string };
  readonly replayScenarios: readonly ReplayScenario[];
  readonly skySamples: readonly SkySample[];
  readonly census: { readonly realMixedCullSingleSections: number; readonly sections: readonly CensusSection[] };
}

const fixtures = JSON.parse(fixturesText) as Fixtures;
const direct3dCullOfMode: Readonly<Record<DrawCullMode, number>> = { clockwise: 2, "counter-clockwise": 3, none: 1 };
const scenarioNamed = (name: string) => fixtures.replayScenarios.find(scenario => scenario.name === name)!;
const sceneCullOf = (scenario: ReplayScenario) => sceneCullModeOfDeterminant(scenario.determinant);

function drawListCulls(list: Pick<ReplayList, "sectionPolyFlags" | "draws">, sceneCull: SceneCullMode): number[] {
  return bspDrawListPassesWithoutCulling(list.sectionPolyFlags, list.draws.map(draw => draw.passTwoSided === 1))
    .map(withoutCulling => direct3dCullOfMode[passCullMode(sceneCull, withoutCulling)]);
}

describe(`BSP draw list cull inheritance (RM-39 ${fixtures.source.commit.slice(0, 8)}, manifest ${fixtures.source.manifestSha256.slice(0, 8)}, ${fixtures.source.verifier})`, () => {
  it.each(fixtures.replayScenarios.map(scenario => [scenario.name, scenario.determinant, scenario] as const))(
    "replays every draw of the %s lists under determinant %s from a scene cull that Pop restores", (_, __, scenario) => {
      expect(direct3dCullOfMode[sceneCullOf(scenario)]).toBe(scenario.sceneDirect3dCull);
      for (const list of scenario.lists) {
        expect(drawListCulls(list, sceneCullOf(scenario)), `section ${list.section} ${list.material}`).toEqual(list.draws.map(draw => draw.direct3dCull));
        expect(list.savedCullAfterPop).toBe(scenario.sceneDirect3dCull);
      }
    });

  it("draws 20_21 section 34 Cm_o_stair CW with sun node 3554 and sheltered node 3579 in either append order", () => {
    for (const name of ["map section, forward", "map section, reverse"]) {
      const [list] = scenarioNamed(name).lists;
      expect(list!.draws.map(draw => [draw.sunZone, draw.passTwoSided])).toEqual(name.endsWith("forward") ? [[true, 0], [false, 0]] : [[false, 0], [true, 0]]);
      expect(drawListCulls(list!, "clockwise")).toEqual([direct3dCullOfMode.clockwise, direct3dCullOfMode.clockwise]);
    }
  });

  it("carries the labeled substituted catapult Shader NONE to later nodes of its list only: [CW, NONE] sun first, [NONE, NONE] sheltered first", () => {
    const culls = (name: string) => scenarioNamed(name).lists.map(list => [list.material, drawListCulls(list, "clockwise")]);
    expect(culls("shipped mesh shader substituted in BSP section, forward")).toEqual([["old_war_t.Old_war_metaltwo", [2, 1]], ["cruma_tr_t.Cm_o_stair", [2, 2]]]);
    expect(culls("shipped mesh shader substituted in BSP section, reverse")).toEqual([["old_war_t.Old_war_metaltwo", [1, 1]], ["cruma_tr_t.Cm_o_stair", [2, 2]]]);
  });

  it("keeps the 0x100 section 32 NONE inside its own list, so section 34 after it takes the scene cull of either determinant", () => {
    for (const scenario of fixtures.replayScenarios.filter(entry => entry.name.startsWith("authored sections"))) {
      const culls = new Map(scenario.lists.map(list => [list.section, drawListCulls(list, sceneCullOf(scenario))]));
      expect(culls.get(32)).toEqual([direct3dCullOfMode.none]);
      expect(culls.get(34)).toEqual([scenario.sceneDirect3dCull, scenario.sceneDirect3dCull]);
    }
  });

  it("gives every sorted node its own list, so a TwoSided sorted node leaves the other node set at its own pass cull", () => {
    expect(bspNodeSetCulls(0, [false, true], true)).toEqual([{ withoutCulling: false, appendOrderDecides: false }, { withoutCulling: true, appendOrderDecides: false }]);
    expect(bspNodeSetCulls(0, [false, true], false)).toEqual([{ withoutCulling: false, appendOrderDecides: true }, { withoutCulling: true, appendOrderDecides: false }]);
    expect(bspNodeSetCulls(0x100, [false, true], false)).toEqual([{ withoutCulling: true, appendOrderDecides: false }, { withoutCulling: true, appendOrderDecides: false }]);
  });

  it("draws the archived 20_21 shared sky samples through the same lists: background section 0 CW and the stars section 7 NONE", () => {
    const [background] = fixtures.skySamples;
    const sceneCull = (Object.keys(direct3dCullOfMode) as DrawCullMode[]).find(mode => direct3dCullOfMode[mode] === background!.lastSetCullModeDirect3dCull) as SceneCullMode;
    expect(fixtures.skySamples.map(sample => [sample.role, sample.section, sample.direct3dCull, sample.savedCull])).toEqual([
      ["control-sky-background-cw", 0, 2, 2], ["control-sky-stars-none", 7, 1, 1]]);
    for (const sample of fixtures.skySamples) {
      expect(drawListCulls({ sectionPolyFlags: sample.sectionPolyFlags, draws: [{ node: null, sunZone: false, passTwoSided: sample.passTwoSided, direct3dCull: 0 }] }, sceneCull))
        .toEqual([sample.direct3dCull]);
    }
  });

  it("finds no section of 20_20, 20_21 or the shared sky whose node set culls depend on append order, and matches every census cull", () => {
    const worldSections = fixtures.census.sections.filter(section => section.map !== "skylevel");
    expect([worldSections.length, fixtures.census.sections.length - worldSections.length, fixtures.census.realMixedCullSingleSections]).toEqual([87, 8, 0]);
    for (const section of fixtures.census.sections) {
      const sets = [...(section.sunNodes > 0 ? [{ passTwoSided: section.passTwoSidedWrapped, withoutCulling: section.withoutCullingWrapped }] : []),
        ...(section.shelteredNodes > 0 ? [{ passTwoSided: section.passTwoSidedUnwrapped, withoutCulling: section.withoutCullingUnwrapped }] : [])];
      const culls = bspNodeSetCulls(section.sectionPolyFlags, sets.map(set => set.passTwoSided === 1), section.requiresSorting);
      expect(culls, `${section.map} section ${section.section}`).toEqual(sets.map(set => ({ withoutCulling: set.withoutCulling, appendOrderDecides: false })));
    }
  });
});
