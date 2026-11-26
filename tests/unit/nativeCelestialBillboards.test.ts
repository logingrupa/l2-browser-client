import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { LoadedNativeMaterial } from "../../src/materials/ue2/babylon/loadNativeMaterial";
import { colourSourceUniformName } from "../../src/materials/ue2/babylon/fragmentChain";
import { FOG_DISABLED } from "../../src/materials/ue2/babylon/material";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import { locateZone } from "../../src/scene/world/bspVisibility/core/locateZone";
import { nativeSceneMatrices } from "../../src/scene/world/bspVisibility/core/nativeViewFrustum";
import { computeSkyLevelVisibilityFrame, skyLevelSceneOfPose } from "../../src/scene/world/bspVisibility/core/skyLevelVisibilityFrame";
import { committedBspWalkRules } from "../../src/scene/world/bspVisibility/sharedSkyVisibilityRules";
import { parseNativeCelestialRoster } from "../../src/scene/world/nativeCelestialActors";
import { createNativeCelestialBillboards, type NativeCelestialBillboards } from "../../src/scene/world/nativeCelestialBillboards";
import type { NativeSkyFrameState } from "../../src/scene/world/nativeSkyVisibility";
import type { RunningWorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import { parseSharedSkySunLensFlare } from "../../src/scene/world/sunLensFlareSlots";
import { sourcePositionToWorld } from "../../src/world/sourceFrame";
import { readCelestialBillboardsDb30Fixtures } from "../support/celestialBillboardsDb30Fixtures";
import { celestialActorRecord, celestialSkyMaterialEntry, celestialSkySnapshot } from "../support/celestialSnapshotFixture";
import { programOf, swatchTextureNode, swatchTexturePng, textureImageFor } from "../support/materialProgramFixture";
import { stagedSkyVisibilityModel } from "../support/stagedSkyFixtures";
import { provideDayNightTimeOfDay, shippedEnvironmentSetup } from "../support/worldTimeOfDayFixture";

const image = textureImageFor(swatchTexturePng());
const model = stagedSkyVisibilityModel();
const skyLocation = { x: 324.68359375, y: 264435.34375, z: 24536.03125 };
const minutesPerHour = 60;
const sunSkin = "L2_Skies.FlareSet.Sun01", moonSkin = "L2_Skies.moon.Default_Moon";
const programIds = new Map([[sunSkin, "a".repeat(64)], [moonSkin, "b".repeat(64)]]);

function loadedSkin(materialId: string): LoadedNativeMaterial {
  const root = [...programIds].find(([, id]) => id === materialId)![0];
  const program = parseMaterialProgram(JSON.parse(JSON.stringify(programOf(root, [swatchTextureNode(root, image)]))));
  return { materialId, program, plan: compileMaterialStagePlan(program), texturePixels: new Map([[image.sha256, { width: 4, height: 4, rgba: new Uint8Array(64).fill(255) }]]),
    textureMipChains: new Map() };
}

function skyFrameState(admittedLeaves: readonly number[]): NativeSkyFrameState {
  const pose = { position: skyLocation, forward: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 0, z: 1 }, horizontalFieldOfView: Math.PI / 2, viewportWidth: 800, viewportHeight: 600 };
  const { frustum, selector } = committedBspWalkRules;
  const skyScene = skyLevelSceneOfPose(nativeSceneMatrices(pose, frustum.nearClip, frustum.farClip), skyLocation, frustum);
  const frame = computeSkyLevelVisibilityFrame(model, skyScene, selector,
    Array<boolean>(model.partCount).fill(false));
  return { frame: { ...frame, admittedLeaves: Int32Array.from(admittedLeaves) }, skyScene, canvas: { renderTargetSize: [800, 600], viewportSize: [800, 600] } };
}

function admittedFrameState(billboards: NativeCelestialBillboards): NativeSkyFrameState {
  return skyFrameState([...new Set(billboards.inspection().billboards.map(entry => locateZone(model, entry.location).leaf))]);
}

describe("native celestial billboards in the shared sky", () => {
  let engine: NullEngine, scene: Scene, billboards: NativeCelestialBillboards;
  function timeOfDayAtHour(startTimeHours: number): RunningWorldTimeOfDay {
    const timeOfDay = provideDayNightTimeOfDay(scene, () => 0, { ...shippedEnvironmentSetup, startTimeHours });
    timeOfDay.manager.tick(0);
    return timeOfDay;
  }
  function createBillboards(timeOfDay: RunningWorldTimeOfDay): Promise<NativeCelestialBillboards> {
    const snapshot = celestialSkySnapshot([celestialActorRecord({ object: "skylevel.NSun0", levelActorIndex: 3 }),
      celestialActorRecord({ object: "skylevel.NMoon0", levelActorIndex: 8 })], [...programIds].map(([root, id]) => celestialSkyMaterialEntry(root, id)));
    return createNativeCelestialBillboards({ scene, root: new TransformNode("sky root", scene), roster: parseNativeCelestialRoster(snapshot),
      sunLensFlare: parseSharedSkySunLensFlare(snapshot), skyLocation, model, sources: { timeOfDay, rootLevelZones: () => [] },
      materialUniforms: () => ({ levelSeconds: 0, hour: 0, environmentType: 0, fog: FOG_DISABLED }), loadProgram: vi.fn(async (id: string) => loadedSkin(id)),
      signal: new AbortController().signal });
  }
  beforeEach(async () => {
    engine = new NullEngine();
    scene = new Scene(engine);
    billboards = await createBillboards(timeOfDayAtHour(0));
  });
  afterEach(() => { billboards.dispose(); scene.dispose(); engine.dispose(); });

  it("builds one hidden sky group quad per staged actor under the sky root with Babylon fog off", () => {
    expect(billboards.meshes.map(mesh => [mesh.name, mesh.parent?.name, mesh.renderingGroupId, mesh.isVisible, mesh.material?.fogEnabled])).toEqual([
      ["Native celestial billboard · skylevel.NSun0", "sky root", 0, false, false], ["Native celestial billboard · skylevel.NMoon0", "sky root", 0, false, false]]);
    expect(billboards.actorSlotRankCount).toBe(2);
  });

  it("draws both billboards at hour 0 in admitted leaves at the ticked corners relative to the sky zone, black sun and opaque moon", () => {
    const state = admittedFrameState(billboards);
    billboards.step(state);
    const inspection = billboards.inspection();
    expect(inspection.billboards.map(entry => [entry.actor, entry.gate, entry.diffuseArgb, entry.colourModifierArgb, entry.materialStatus])).toEqual([
      ["skylevel.NSun0", "drawn", 0xff000000, null, "compiled"], ["skylevel.NMoon0", "drawn", 0xffffffff, 0xffffffff, "compiled"]]);
    expect(inspection.billboards.map(entry => entry.queueRank)).toEqual([state.frame.actorSlotRunIndex, state.frame.actorSlotRunIndex + 1]);
    const [sun] = billboards.meshes, sunLocation = inspection.billboards[0]!.location;
    expect(sun!.isVisible).toBe(true);
    const positions = sun!.getVerticesData(VertexBuffer.PositionKind)!;
    const centre = [0, 1, 2].map(axis => (positions[axis]! + positions[6 + axis]!) / 2);
    const expected = sourcePositionToWorld({ x: sunLocation.x - skyLocation.x, y: sunLocation.y - skyLocation.y, z: sunLocation.z - skyLocation.z });
    expect(centre[0]).toBeCloseTo(expected.x, 4);
    expect(centre[1]).toBeCloseTo(expected.y, 4);
    expect(centre[2]).toBeCloseTo(expected.z, 4);
    expect(inspection.managerDirectionReasons).toEqual(["celestial-tile-local-tick-unstaged", "celestial-sun-vector-reach-unresolved"]);
    expect(inspection.sunLensFlare.map(pass => [pass.pass, pass.verdict])).toEqual([["sky", "night-day-part"], ["root", "slots-unresolved"]]);
  });

  it("binds the DB-30 NMoon0 fade byte of the type 0 to 1 transition to the moon ColorModifier colour source alpha", async () => {
    const fading = readCelestialBillboardsDb30Fixtures().fixtures.find(fixture => fixture.actor === "skylevel.NMoon0" && fixture.modifierARGB !== null
      && Number(fixture.modifierARGB) >>> 24 !== 0xff)!;
    const [transitionStart, transitionEnd] = fading.transitionHours, [, targetType] = fading.activeEnvironmentTypes, fadeArgb = Number(fading.modifierARGB);
    billboards.dispose();
    scene.dispose();
    scene = new Scene(engine);
    const timeOfDay = timeOfDayAtHour(transitionStart);
    const transitionHours = transitionEnd - transitionStart;
    expect(timeOfDay.manager.changeEnvironment({ environmentType: targetType, immediate: 0, endDelayHours: transitionHours, peakDelayHours: transitionHours, targetWeight: 1,
      timeoutSeconds: 0, persistent: true })).toBe("changed");
    timeOfDay.manager.receiveServerTime(fading.hour * minutesPerHour);
    timeOfDay.manager.tick(0);
    billboards = await createBillboards(timeOfDay);
    const setColour = vi.spyOn(ShaderMaterial.prototype, "setColor4");
    billboards.step(admittedFrameState(billboards));
    const moon = billboards.inspection().billboards[1]!;
    expect([moon.gate, moon.colourModifierArgb]).toEqual(["drawn", fadeArgb]);
    const moonMaterial = billboards.meshes[1]!.material;
    const boundAlphas = setColour.mock.calls.filter(([name], call) => name === colourSourceUniformName(0) && setColour.mock.contexts[call] === moonMaterial)
      .map(([, colour]) => colour.a);
    expect(boundAlphas.at(-1)).toBe((fadeArgb >>> 24) / 255);
    setColour.mockRestore();
  });

  it("hides every billboard outside an admitted leaf and while the sky is not drawn", () => {
    billboards.step(skyFrameState([]));
    expect(billboards.inspection().billboards.map(entry => entry.gate)).toEqual(["leaf-not-admitted", "leaf-not-admitted"]);
    expect(billboards.meshes.some(mesh => mesh.isVisible)).toBe(false);
    billboards.step(null);
    expect(billboards.inspection().billboards.map(entry => entry.gate)).toEqual(["sky-not-drawn", "sky-not-drawn"]);
    expect(billboards.inspection().sunLensFlare).toEqual([]);
  });
});
