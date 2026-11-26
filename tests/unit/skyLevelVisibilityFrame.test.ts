import { describe, expect, it } from "vitest";
import fixturesText from "../fixtures/environment/shared-sky-visibility-fixtures.json?raw";
import cullFixturesText from "../fixtures/environment/bsp-cull-rm31-fixtures.json?raw";
import { sceneCullModeOfDeterminant, sectionDrawsWithoutCulling, sectionPolyFlagsOfSurface } from "../../src/scene/world/bspVisibility/core/bspDrawCullMode";
import { nativeSceneMatrices, type NativeViewFrustum, type ViewPose } from "../../src/scene/world/bspVisibility/core/nativeViewFrustum";
import {
  computeSkyLevelVisibilityFrame, orderSkyLevelDraws, skyLevelSceneOfPose, skySectionCullClassesOfParts, type SkyLevelScene,
} from "../../src/scene/world/bspVisibility/core/skyLevelVisibilityFrame";
import { committedBspWalkRules } from "../../src/scene/world/bspVisibility/sharedSkyVisibilityRules";
import { partPassTwoSidedOfDraws, stagedSkyVisibilityModel } from "../support/stagedSkyFixtures";

interface OrderedDraw { readonly route: string; readonly material: string; readonly section: number | null; readonly nodeIndices: readonly number[] }
interface QueueFixture { readonly scenario: string; readonly inputSectionPerNode?: number[]; readonly expectedSectionOrder?: number[];
  readonly inputNodeOrder?: number[]; readonly expectedLabels?: string[]; readonly output: readonly { readonly section?: number; readonly nodeIndices?: number[] }[] }
interface Fixtures {
  readonly pose: { readonly cameraPosition: number[]; readonly horizontalFieldOfViewDegrees: number; readonly viewport: number[]; readonly skyLocation: number[];
    readonly skyZone: number };
  readonly frusta: readonly { readonly role: string; readonly eyeHex: string; readonly planesHex: string }[];
  readonly submittedNodes: readonly number[];
  readonly submittedSurfaceCount: number;
  readonly orderedDraws: readonly OrderedDraw[];
  readonly queueFixtures: readonly QueueFixture[];
}

const fixtures = JSON.parse(fixturesText) as Fixtures;
const cullFixtures = JSON.parse(cullFixturesText) as { readonly skySceneDeterminant: number; readonly draws: readonly { readonly derivedD3DCullMode: number }[];
  readonly skyCullCounts: { readonly none: number; readonly clockwiseDrawIndices: readonly number[] } };
const model = stagedSkyVisibilityModel();
const float32Array = (hex: string) => new Float32Array(Uint8Array.from(hex.match(/../g)!, byte => parseInt(byte, 16)).buffer);
const liveSky = fixtures.frusta.find(frustum => frustum.role === "main-sky")!;
const skyLocation = { x: fixtures.pose.skyLocation[0]!, y: fixtures.pose.skyLocation[1]!, z: fixtures.pose.skyLocation[2]! };
const liveEye = float32Array(liveSky.eyeHex);
const liveScene: SkyLevelScene = { eye: { x: liveEye[0]!, y: liveEye[1]!, z: liveEye[2]! }, frustum: { planes: float32Array(liveSky.planesHex) } as NativeViewFrustum,
  cull: sceneCullModeOfDeterminant(cullFixtures.skySceneDeterminant) };
const northPose: ViewPose = {
  position: { x: fixtures.pose.cameraPosition[0]!, y: fixtures.pose.cameraPosition[1]!, z: fixtures.pose.cameraPosition[2]! },
  forward: { x: 0, y: -1, z: 0 }, up: { x: 0, y: 0, z: 1 }, horizontalFieldOfView: fixtures.pose.horizontalFieldOfViewDegrees * Math.PI / 180,
  viewportWidth: fixtures.pose.viewport[0]!, viewportHeight: fixtures.pose.viewport[1]!,
};
const bspDraws = fixtures.orderedDraws.filter(draw => draw.route !== "actor");

const partPassTwoSided = partPassTwoSidedOfDraws(model, bspDraws);
const direct3dCullOfMode = { clockwise: 2, "counter-clockwise": 3, none: 1 } as const;
const cullOfCapturedDraw = (drawIndex: number) => cullFixtures.draws[drawIndex]!.derivedD3DCullMode;

describe("shared SkyLevel visibility at the RM-21 20_21 north pose", () => {
  const frame = computeSkyLevelVisibilityFrame(model, liveScene, committedBspWalkRules.selector, partPassTwoSided);

  it("seeds the walk with the PointRegion zone of the sky eye", () => {
    expect(frame.sceneZone).toBe(fixtures.pose.skyZone);
  });

  it("accepts the 682 submitted nodes over 255 surfaces with the native sky planes", () => {
    expect([...frame.acceptedNodes].sort((left, right) => left - right)).toEqual(fixtures.submittedNodes);
    expect(new Set([...frame.acceptedNodes].map(node => model.nodeSurface[node])).size).toBe(fixtures.submittedSurfaceCount);
  });

  it("rebuilds the 679 captured draws with the actor slot between the unsorted section flush and the sorted queue", () => {
    const rebuilt: { route: string; section: number | null; nodeIndices: number[] }[] =
      frame.draws.map(draw => ({ route: draw.route, section: draw.section, nodeIndices: [...draw.nodes] }));
    rebuilt.splice(frame.actorSlotDrawIndex, 0, { route: "actor", section: null, nodeIndices: [] });
    expect(rebuilt).toEqual(fixtures.orderedDraws.map(draw => ({ route: draw.route, section: draw.section, nodeIndices: draw.nodeIndices })));
  });

  it("merges consecutive draws of one material and one RM-31 cull into the runs the browser submits", () => {
    const capturedDraws = fixtures.orderedDraws.map((draw, drawIndex) => ({ ...draw, cull: cullOfCapturedDraw(drawIndex) })).filter(draw => draw.route !== "actor");
    const runKeyOfNode = new Map(capturedDraws.flatMap(draw => draw.nodeIndices.map(node => [node, `${draw.material}:${draw.cull}`] as const)));
    const capturedRuns = capturedDraws.map(draw => `${draw.material}:${draw.cull}`).filter((key, index, all) => index === 0 || all[index - 1] !== key);
    expect(frame.runs.map(run => `${runKeyOfNode.get(run.nodes[0]!)!.split(":")[0]}:${direct3dCullOfMode[run.cull]}`)).toEqual(capturedRuns);
    expect(frame.runs.every(run => run.nodes.every(node => runKeyOfNode.get(node) === runKeyOfNode.get(run.nodes[0]!)))).toBe(true);
    expect(frame.runs.flatMap(run => run.nodes)).toEqual(bspDraws.flatMap(draw => draw.nodeIndices));
    expect(frame.unresolvedSortingParts).toEqual([]);
  });

  it("culls the staged sky draws as RM-31 derives them: 673 NONE and CW at draws 0 and 2 to 6", () => {
    const culls = fixtures.orderedDraws.map((draw, drawIndex) => {
      if (draw.route === "actor") return cullOfCapturedDraw(drawIndex);
      const run = frame.runs.find(candidate => candidate.nodes.includes(draw.nodeIndices[0]!))!;
      return direct3dCullOfMode[run.cull];
    });
    expect(culls).toEqual(cullFixtures.draws.map(draw => draw.derivedD3DCullMode));
    expect(culls.filter(cull => cull === direct3dCullOfMode.none)).toHaveLength(cullFixtures.skyCullCounts.none);
    expect(culls.flatMap((cull, drawIndex) => (cull === direct3dCullOfMode.clockwise ? [drawIndex] : []))).toEqual(cullFixtures.skyCullCounts.clockwiseDrawIndices);
  });

  it("stages a scene-cull class for the 0x400000 HazeRing_Final nodes beside its 0x400100 ones and one class for every other part", () => {
    const classes = skySectionCullClassesOfParts(model);
    const hazePart = model.rangePart[model.nodeRange[bspDraws.find(draw => draw.material.endsWith("HazeRing_Final"))!.nodeIndices[0]!]!]!;
    expect(classes[hazePart]).toEqual(["scene-cull", "section-cull-none"]);
    expect(classes.filter(partClasses => partClasses.length === 2)).toHaveLength(1);
  });

  it("carries a TwoSided NONE to a later part of the unsorted section list and starts each sorted list again at the scene cull", () => {
    const unsortedList = frame.draws[0]!, laterNodes = unsortedList.nodes.slice(2), splitPart = model.partCount;
    const rangePart = Int32Array.from(model.rangePart);
    for (const node of laterNodes) rangePart[model.nodeRange[node]!] = splitPart;
    const splitModel = { ...model, rangePart, partCount: splitPart + 1, partRequiresSorting: Uint8Array.from([...model.partRequiresSorting, 0]),
      partSortingResolved: Uint8Array.from([...model.partSortingResolved, 1]) };
    const firstPart = rangePart[model.nodeRange[unsortedList.nodes[0]!]!]!;
    const sceneCullingList = frame.draws.findIndex((draw, index) => index > 0
      && !sectionDrawsWithoutCulling(sectionPolyFlagsOfSurface(model.nodeSurfaceFlags[draw.nodes[0]!]!)));
    const cullsOf = (firstPartTwoSided: boolean) => {
      const passTwoSided = Array.from({ length: splitModel.partCount }, (_, part) => firstPartTwoSided && part === firstPart);
      const split = computeSkyLevelVisibilityFrame(splitModel, liveScene, committedBspWalkRules.selector, passTwoSided);
      const cullOfNode = (node: number) => split.runs.find(run => run.nodes.includes(node))!.cull;
      return [split.draws[0]!.route, cullOfNode(unsortedList.nodes[0]!), ...laterNodes.map(cullOfNode), cullOfNode(frame.draws[sceneCullingList]!.nodes[0]!)];
    };
    expect([unsortedList.route, laterNodes.length > 0, sceneCullingList > 0]).toEqual(["unsorted-section", true, true]);
    expect(cullsOf(true)).toEqual(["unsorted-section", "none", ...laterNodes.map(() => "none"), liveScene.cull]);
    expect(cullsOf(false)).toEqual(["unsorted-section", liveScene.cull, ...laterNodes.map(() => liveScene.cull), liveScene.cull]);
  });

  it("never merges a run across the actor slot and points the slot at the first sorted run", () => {
    const unsortedNodes = frame.draws.slice(0, frame.actorSlotDrawIndex).flatMap(draw => draw.nodes);
    const sortedNodes = frame.draws.slice(frame.actorSlotDrawIndex).flatMap(draw => draw.nodes);
    expect(frame.runs.slice(0, frame.actorSlotRunIndex).flatMap(run => run.nodes)).toEqual(unsortedNodes);
    expect(frame.runs.slice(frame.actorSlotRunIndex).flatMap(run => run.nodes)).toEqual(sortedNodes);
    expect([unsortedNodes.length > 0, sortedNodes.length > 0]).toEqual([true, true]);
  });

  it("returns every leaf the walk reaches once, the eye leaf included, for the celestial leaf gate", () => {
    expect(new Set(frame.admittedLeaves).size).toBe(frame.admittedLeaves.length);
    expect([...frame.admittedLeaves]).toContain(frame.sceneLeaf);
  });

  it("stages an index range for every node it accepts at this pose", () => {
    expect(frame.unstagedAcceptedNodes).toEqual([]);
  });

  it("counts an accepted drawable node without a staged index range and leaves it out of the queue instead of dropping it unnamed", () => {
    const droppedNode = frame.draws[1]!.nodes[0]!, nodeRange = Int32Array.from(model.nodeRange);
    nodeRange[droppedNode] = -1;
    const reduced = computeSkyLevelVisibilityFrame({ ...model, nodeRange }, liveScene, committedBspWalkRules.selector, partPassTwoSided);
    expect(reduced.unstagedAcceptedNodes).toEqual([droppedNode]);
    expect(reduced.acceptedNodes).toHaveLength(frame.acceptedNodes.length - 1);
    expect(reduced.draws.flatMap(draw => draw.nodes)).not.toContain(droppedNode);
  });

  it("builds the sky scene from the camera pose and the sky location", () => {
    const scene = skyLevelSceneOfPose(nativeSceneMatrices(northPose, committedBspWalkRules.frustum.nearClip, committedBspWalkRules.frustum.farClip),
      skyLocation, committedBspWalkRules.frustum);
    expect([scene.eye, scene.cull]).toEqual([liveScene.eye, liveScene.cull]);
    const accepted = [...computeSkyLevelVisibilityFrame(model, scene, committedBspWalkRules.selector, partPassTwoSided).acceptedNodes];
    expect(accepted.sort((left, right) => left - right)).toEqual(fixtures.submittedNodes);
  });
});

describe("sky draw queue fixtures", () => {
  it("flushes unsorted sections in reverse first-encounter order with append order kept", () => {
    const fixture = fixtures.queueFixtures.find(entry => entry.scenario === "non-sorted-section-first-encounter")!;
    const draws = orderSkyLevelDraws(fixture.inputSectionPerNode!.map((_, node) => node), node => fixture.inputSectionPerNode![node]!, () => false);
    expect(draws.draws.map(draw => draw.section)).toEqual(fixture.expectedSectionOrder);
    expect(draws.draws.map(draw => [...draw.nodes])).toEqual(fixture.output.map(row => row.nodeIndices));
  });

  it("prepends every sorted BSP node, so the sorted flush is the reverse of the visit order", () => {
    const fixture = fixtures.queueFixtures.find(entry => entry.scenario === "BSP-visit-order")!;
    const draws = orderSkyLevelDraws(fixture.inputNodeOrder!, () => 0, () => true);
    expect(draws.draws.map(draw => `BSP${draw.nodes[0]}`)).toEqual(fixture.expectedLabels);
    expect(draws.actorSlotDrawIndex).toBe(0);
  });
});
