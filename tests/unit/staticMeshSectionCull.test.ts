import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/static-mesh-cull-rm37-fixtures.json?raw";
import { blendFactorsForMaterial } from "../../src/materials/ue2/model/blendTable";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { passCullMode, type DrawCullMode, type SceneCullMode } from "../../src/shared/drawCullMode";
import {
  STATIC_MESH_SECTION_SORT_CONSTANTS, staticMeshActorCullMode, staticMeshActorWithinSortedDistance, staticMeshSectionDraws, staticMeshSectionDrawOrder,
  type StaticMeshSectionPass,
} from "../../src/scene/world/staticMeshSectionCull";
import { enumValue, field, nodeReference, programOf, reviewedNode, swatchTextureNode, swatchTexturePng, textureImageFor } from "../support/materialProgramFixture";

interface FixtureSection {
  readonly slot: number;
  readonly materialExport: number;
  readonly class: "Engine.Texture" | "Engine.Shader";
  readonly requiresSorting: boolean;
  readonly twoSided: boolean;
  readonly alphaTexture?: boolean;
  readonly treatAsTwoSided?: boolean;
  readonly outputBlending?: number;
  readonly hasOpacity?: boolean;
}

type FixtureSectionMaterial = Omit<FixtureSection, "materialExport" | "requiresSorting">;

interface LiveDraw {
  readonly drawIndex: number;
  readonly actor: string;
  readonly target: boolean;
  readonly actorDeterminant: number;
  readonly mesh: string;
  readonly section: number;
  readonly direct3dCull: number;
  readonly savedCull: number;
  readonly passTwoSided: number;
}

interface Fixtures {
  readonly source: { readonly delivery: string; readonly commit: string; readonly manifestSha256: string; readonly files: Readonly<Record<string, string>> };
  readonly determinantCases: readonly { readonly sceneDeterminant: number; readonly actorDeterminant: number; readonly direct3dCull: number }[];
  readonly distanceThreshold: { readonly value: number };
  readonly sectionOrderCases: readonly { readonly case: string; readonly materialExportBySection: readonly number[]; readonly center: readonly number[];
    readonly camera: readonly number[]; readonly dispatchOrder: readonly { readonly bucket: number; readonly section: number }[] }[];
  readonly actualMesh: { readonly actor: string; readonly actorExport: number; readonly meshExport: number; readonly sections: readonly FixtureSection[];
    readonly replays: readonly { readonly actorDirect3dCull: number; readonly draws: readonly { readonly slot: number; readonly direct3dCull: number }[] }[] };
  readonly controlledSequences: readonly { readonly sequence: string; readonly draws: readonly { readonly flags: number; readonly actorDirect3dCull: number;
    readonly startsActor: boolean; readonly direct3dCull: number }[] }[];
  readonly liveCapture: { readonly source: { readonly commit: string; readonly manifestSha256: string; readonly files: Readonly<Record<string, string>> };
    readonly sceneDeterminant: number; readonly material: Omit<FixtureSectionMaterial, "slot"> & { readonly materialExport: number; readonly material: string };
    readonly draws: readonly LiveDraw[] };
}

const fixtures = JSON.parse(fixturesText) as Fixtures;
const image = textureImageFor(swatchTexturePng());
const cullOfDirect3d: Readonly<Record<number, DrawCullMode>> = { 1: "none", 2: "clockwise", 3: "counter-clockwise" };
const sceneCullOfDirect3d = (value: number) => cullOfDirect3d[value] as SceneCullMode;
const shaderTwoSidedBit = 0x01, shaderTreatAsTwoSidedBit = 0x10;
const pass = (passTwoSided: boolean, requiresSorting = false): StaticMeshSectionPass => ({ passTwoSided, requiresSorting });
const cullsInSectionOrder = (actorCull: SceneCullMode, sections: readonly StaticMeshSectionPass[], withinSortedDistance: boolean) =>
  [...staticMeshSectionDraws(sections, withinSortedDistance)].sort((left, right) => left.section - right.section)
    .map(draw => passCullMode(actorCull, draw.withoutCulling));

const cameraWithinReplayedSortedDistance = (camera: readonly number[], actorCenter: readonly number[]) =>
  staticMeshActorWithinSortedDistance([actorCenter[0]!, actorCenter[1]!, actorCenter[2]!], [camera[0]!, camera[1]!, camera[2]!]);

function programOfSection(section: FixtureSectionMaterial) {
  const texture = swatchTextureNode("Fixture.Texture", image);
  const nodes = section.class === "Engine.Texture"
    ? [{ ...texture, fields: [...texture.fields.filter(entry => entry.field !== "bAlphaTexture" && entry.field !== "bTwoSided"), field("bAlphaTexture", section.alphaTexture!),
      field("bTwoSided", section.twoSided)] }]
    : [reviewedNode("Fixture.Shader", "Engine.Shader", [field("Diffuse", nodeReference("Fixture.Texture")),
      field("Opacity", section.hasOpacity ? nodeReference("Fixture.Texture") : null), field("OutputBlending", enumValue(section.outputBlending!, "OB")),
      field("TwoSided", section.twoSided), field("TreatAsTwoSided", section.treatAsTwoSided!)]), texture];
  return parseMaterialProgram(JSON.parse(JSON.stringify(programOf(nodes[0]!.id, nodes))));
}

function passOfSection(section: FixtureSectionMaterial): StaticMeshSectionPass {
  const blend = blendFactorsForMaterial(programOfSection(section));
  if (blend.status !== "resolved" || blend.requiresSorting === null) throw new Error(`section ${section.slot} has no traced blend`);
  return { passTwoSided: blend.twoSided, requiresSorting: blend.requiresSorting };
}

const treeSections = fixtures.actualMesh.sections.map(passOfSection);

describe("static mesh actor cull (RM-37 base-cull.json)", () => {
  it("pins the delivery the fixtures were exported from", () => {
    expect(fixtures.source).toMatchObject({ delivery: "rea-in/20261113-roadmap/shader-two-sided-rm37", commit: "f0901863dc87a8a3ddff26795b23f0bbff8c663e",
      manifestSha256: "4b37d380b5fb36d4782aaa485f4133531c4bdb76433a009cf19e8550ef16fbf2" });
    expect(fixtures.source.files["base-cull.json"]).toBe("c2512676f2e8be0ca97912a0327c707f6f458a44a0c536291019343de18b244e");
  });

  it.each(fixtures.determinantCases.map(row => [row.sceneDeterminant, row.actorDeterminant, row] as const))(
    "culls a scene determinant %d times an actor determinant %d as the replayed SetCullMode at 0x106883a7", (_, __, row) => {
      expect(staticMeshActorCullMode(row.sceneDeterminant, row.actorDeterminant)).toBe(cullOfDirect3d[row.direct3dCull]);
    });

  it("gives a mirrored actor under an unmirrored scene the counter-clockwise baseline", () => {
    expect(staticMeshActorCullMode(1, -1)).toBe("counter-clockwise");
    expect(staticMeshActorCullMode(Number.NaN, -1)).toBe("clockwise");
  });
});

describe("static mesh section order (RM-37 base-cull.json)", () => {
  const sortingByExport = new Map(fixtures.actualMesh.sections.map(section => [section.materialExport, section.requiresSorting]));

  it.each(fixtures.sectionOrderCases.map(row => [row.case, row] as const))("dispatches the %s case in the replayed bucket order", (_, row) => {
    const sections = row.materialExportBySection.map(materialExport => ({ requiresSorting: sortingByExport.get(materialExport)! }));
    const withinSortedDistance = cameraWithinReplayedSortedDistance(row.camera, row.center);
    expect(staticMeshSectionDrawOrder(sections, withinSortedDistance)).toEqual(row.dispatchOrder);
  });

  it("puts a camera at 8191 inside the strict 0000804c sorted distance and one at 8192 outside it", () => {
    expect(STATIC_MESH_SECTION_SORT_CONSTANTS.sortedDistanceSquared.value).toBe(fixtures.distanceThreshold.value);
    const center = [0, 0, 0];
    expect([cameraWithinReplayedSortedDistance([8191, 0, 0], center), cameraWithinReplayedSortedDistance([8192, 0, 0], center)]).toEqual([true, false]);
  });
});

describe("static mesh section cull (RM-37 mixed-replay.json and replay.json)", () => {
  it("resolves the 20_21 StaticMeshActor2583 bark Textures and TreatAsTwoSided leaf Shaders to the authored sort inputs and pass value 0", () => {
    expect(fixtures.actualMesh).toMatchObject({ actor: "20_21.StaticMeshActor2583", actorExport: 4295, meshExport: 62 });
    expect(fixtures.actualMesh.sections.map(section => section.materialExport)).toEqual([161, 160, 159, 158, 157]);
    expect(treeSections).toEqual(fixtures.actualMesh.sections.map(section => pass(false, section.requiresSorting)));
  });

  it.each(fixtures.actualMesh.replays.map(replay => [replay.actorDirect3dCull, replay] as const))(
    "keeps the actor winding D3DCULL %i on all five tree sections near and far", (_, replay) => {
      const actorCull = sceneCullOfDirect3d(replay.actorDirect3dCull), replayed = replay.draws.map(draw => cullOfDirect3d[draw.direct3dCull]);
      expect(cullsInSectionOrder(actorCull, treeSections, false)).toEqual(replayed);
      expect(cullsInSectionOrder(actorCull, treeSections, true)).toEqual(replayed);
    });

  it.each(fixtures.controlledSequences.map((sequence, index) => [sequence.sequence, index] as const))(
    "draws the controlled %s sequence %i from bare Shader blends with the replayed cull of every draw, starting each actor from its own baseline", (_, index) => {
      const actors: { actorCull: SceneCullMode; passes: StaticMeshSectionPass[] }[] = [];
      for (const draw of fixtures.controlledSequences[index]!.draws) {
        if (draw.startsActor) actors.push({ actorCull: sceneCullOfDirect3d(draw.actorDirect3dCull), passes: [] });
        actors.at(-1)!.passes.push(passOfSection({ slot: actors.at(-1)!.passes.length, class: "Engine.Shader",
          twoSided: (draw.flags & shaderTwoSidedBit) !== 0, treatAsTwoSided: (draw.flags & shaderTreatAsTwoSidedBit) !== 0, outputBlending: 0, hasOpacity: false }));
      }
      expect(actors.flatMap(actor => cullsInSectionOrder(actor.actorCull, actor.passes, false)))
        .toEqual(fixtures.controlledSequences[index]!.draws.map(draw => cullOfDirect3d[draw.direct3dCull]));
    });

  it("draws TwoSided then TreatAsTwoSided as none, none and the reverse as winding, none", () => {
    expect(cullsInSectionOrder("clockwise", [pass(true), pass(false)], false)).toEqual(["none", "none"]);
    expect(cullsInSectionOrder("clockwise", [pass(false), pass(true)], false)).toEqual(["clockwise", "none"]);
    expect(cullsInSectionOrder("counter-clockwise", [pass(false)], false)).toEqual(["counter-clockwise"]);
  });

  it("lets a near camera move a sorting TwoSided section behind an opaque one, which then keeps the actor winding", () => {
    const sections = [pass(true, true), pass(false)];
    expect(cullsInSectionOrder("clockwise", sections, false)).toEqual(["none", "none"]);
    expect(cullsInSectionOrder("clockwise", sections, true)).toEqual(["none", "clockwise"]);
  });
});

describe("static mesh section cull (RM-37 live-capture.json)", () => {
  const live = fixtures.liveCapture;

  it("pins the live addendum and its 20_21 StaticMeshActor2583 draw 723 of the bare Shader export 169", () => {
    expect(live.source).toMatchObject({ commit: "6216deadd69f1aea3a836a5b1f367c7b10d29366",
      manifestSha256: "52a9fb26ca08cbe7d4eaf7144183230a1c869f764b04953875674dfa4c11c1e9" });
    expect(live.source.files["live-capture.json"]).toBe("d359dc8fb36ed7e1cac12df9f235a5414b566df3d5e4a0144de2ef0f7505e35f");
    expect(live.material).toMatchObject({ materialExport: 169, material: "Dion_tree_T.swamp_t_B.dion_swamp_tree01B_1", class: "Engine.Shader",
      twoSided: false, treatAsTwoSided: true });
    expect(live.draws.filter(draw => draw.target).map(draw => [draw.drawIndex, draw.actor, draw.mesh, draw.section]))
      .toEqual([[723, "20_21.StaticMeshActor2583", "Dion_tree_S.swamp_B.Dion_swamp_tree01_B", 0]]);
  });

  it.each(live.draws.map(draw => [draw.actor, draw.direct3dCull, draw] as const))(
    "keeps culling on the single TreatAsTwoSided section of %s, which draws with the actor winding D3DCULL %i", (_, __, draw) => {
      const sectionPass = passOfSection({ ...live.material, slot: draw.section });
      expect(sectionPass.passTwoSided).toBe(draw.passTwoSided !== 0);
      const actorCull = staticMeshActorCullMode(live.sceneDeterminant, draw.actorDeterminant);
      expect(actorCull).toBe(cullOfDirect3d[draw.savedCull]);
      for (const withinSortedDistance of [false, true]) {
        const draws = staticMeshSectionDraws([sectionPass], withinSortedDistance);
        expect(draws.map(sectionDraw => sectionDraw.withoutCulling)).toEqual([false]);
        expect(passCullMode(actorCull, draws[0]!.withoutCulling)).toBe(cullOfDirect3d[draw.direct3dCull]);
      }
    });
});
