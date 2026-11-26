import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { actorSkinnedLightingUnportedReason, createSkinnedActorLightingDrive, skinnedActorLightingDriveReasons } from "../../src/assets/native/skinnedActorLightingDrive";
import { createSkinningVertexShaderRegisters } from "../../src/environment/model/skinningVertexShaderRegisters";
import { createPresentationClock } from "../../src/shared/presentationClock";
import {
  createSceneSkinnedActorLighting, provideSceneSkinnedActorLighting, sceneSkinnedActorLightingReasons,
} from "../../src/scene/world/lighting/sceneSkinnedActorLighting";
import { skinnedActorLightingGaps, skinnedActorLightingReasons } from "../../src/scene/world/lighting/skinnedActorLighting";
import { resolveSkinnedActorLightingProfile } from "../../src/scene/world/lighting/skinnedActorLightingProfile";
import { startWorldTimeOfDay } from "../../src/scene/world/worldTimeOfDay";
import { profileWith, wallSphere, worldOf } from "../support/skinnedActorLightingWorldFixture";
import { dayNightTimeTables } from "../support/worldTimeOfDayFixture";

const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); });

function sceneWithActorLighting(viewportSeconds = () => 3) {
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const timeOfDay = startWorldTimeOfDay(scene, dayNightTimeTables(), () => 0), levelClock = createPresentationClock();
  const service = createSceneSkinnedActorLighting(timeOfDay, levelClock, viewportSeconds);
  releases.push(provideSceneSkinnedActorLighting(scene, service));
  return { scene, service, levelClock, timeOfDay };
}

const stillPose = () => ({ location: [wallSphere[0], wallSphere[1], wallSphere[2]] as const, rootBoneOrigin: [wallSphere[0], wallSphere[1], wallSphere[2]] as const });

describe("scene skinned actor lighting service", () => {
  it("serves one registered tile world, names none and names two as the unresolved seamless level choice", () => {
    const { service } = sceneWithActorLighting();
    expect(service.world()).toEqual({ status: "unresolved", reason: sceneSkinnedActorLightingReasons.noWorld });
    const first = worldOf("20_20", true), releaseFirst = service.registerWorld(first);
    expect(service.world()).toEqual({ status: "resolved", world: first });
    const releaseSecond = service.registerWorld(worldOf("20_21", true));
    expect(service.world()).toEqual({ status: "unresolved", reason: sceneSkinnedActorLightingReasons.seamlessLevels });
    releaseSecond(); releaseFirst();
    expect(service.world().status).toBe("unresolved");
  });

  it("reads viewport real time for the cache, the level clock for the glow pulse and the hourly [ActorAmbient] colour", () => {
    const { service, levelClock, timeOfDay } = sceneWithActorLighting(() => 42.5);
    levelClock.advance(1.25);
    const firstRender = service.frame(1);
    expect(firstRender).toEqual({ viewportSeconds: 42.5, levelSeconds: 1.25, hourlyActorAmbient: timeOfDay.hourlyEnvironmentLighting().actorAmbient });
    levelClock.advance(0.1);
    expect(service.frame(1)).toBe(firstRender);
    expect(service.frame(2).levelSeconds).toBe(Math.fround(1.35));
  });
});

describe("skinned actor lighting drive", () => {
  it("draws an actor without staged profile fields unlit under actor-skinned-lighting-unported with the unstaged field list", () => {
    const { scene } = sceneWithActorLighting();
    const drive = createSkinnedActorLightingDrive(scene, resolveSkinnedActorLightingProfile({}), stillPose);
    expect(drive.slotLighting).toEqual({ kind: "unlit" });
    expect(drive.inspection()).toMatchObject({ status: "unported", reason: actorSkinnedLightingUnportedReason, gaps: ["actor-lighting-profile-fields-unstaged"] });
  });

  it("keeps a resolved bUnlit actor unlit and an actor lit from its Base unported by name", () => {
    const { scene } = sceneWithActorLighting();
    expect(createSkinnedActorLightingDrive(scene, { status: "resolved", profile: profileWith({ unlit: true }) }, stillPose).inspection())
      .toEqual({ status: "native-unlit", gaps: [skinnedActorLightingGaps.pawnLights] });
    expect(createSkinnedActorLightingDrive(scene, { status: "resolved", profile: profileWith({ useLightingFromBase: true }) }, stillPose).inspection())
      .toMatchObject({ status: "unported", gaps: [skinnedActorLightingReasons.lightingFromBase] });
  });

  it("names a scene without the actor lighting service", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    releases.push(() => { scene.dispose(); engine.dispose(); });
    expect(createSkinnedActorLightingDrive(scene, { status: "resolved", profile: profileWith() }, stillPose).inspection())
      .toMatchObject({ status: "unported", gaps: [skinnedActorLightingDriveReasons.sceneServiceAbsent] });
  });

  it("lights once per render from the registered world, uploads the shared register file and reports the slots", () => {
    const { scene, service } = sceneWithActorLighting();
    releases.push(service.registerWorld(worldOf("20_20", false)));
    const drive = createSkinnedActorLightingDrive(scene, { status: "resolved", profile: profileWith() }, stillPose);
    if (drive.slotLighting.kind !== "actor-lit") throw new Error("the lit profile did not build lit slots");
    expect(drive.inspection()).toEqual({ status: "unresolved", reason: skinnedActorLightingDriveReasons.notYetRendered });
    const registers = drive.slotLighting.renderedRegisters();
    expect(drive.slotLighting.renderedRegisters()).toBe(registers);
    const inspection = drive.inspection();
    if (inspection.status !== "lit") throw new Error(`the actor is ${inspection.status}`);
    expect(registers.ambient).toEqual([40 / 255, 40 / 255, 40 / 255, 0].map(Math.fround));
    expect(inspection.slotLights.filter(name => name !== null)).toHaveLength(4);
  });

  it("serves rigid sections the committed slots and ambient bytes of the same frame that fills c253, once per render, and no lights once unresolved", () => {
    const { scene, service } = sceneWithActorLighting();
    const releaseWorld = service.registerWorld(worldOf("20_20", false));
    const drive = createSkinnedActorLightingDrive(scene, { status: "resolved", profile: profileWith() }, stillPose);
    if (drive.slotLighting.kind !== "actor-lit") throw new Error("the lit profile did not build lit slots");
    const lights = drive.slotLighting.renderedFixedFunctionLights(), registers = drive.slotLighting.renderedRegisters();
    const inspection = drive.inspection();
    if (inspection.status !== "lit") throw new Error(`the actor is ${inspection.status}`);
    expect(drive.slotLighting.renderedFixedFunctionLights()).toBe(lights);
    expect(lights).toEqual({ committedSlots: inspection.committedSlots, ambient: inspection.ambient });
    expect(lights.ambient.slice(0, 3).map(channel => Math.fround(channel / 255))).toEqual(registers.ambient.slice(0, 3));
    expect(lights.committedSlots.filter(record => record !== null)).toHaveLength(4);
    releaseWorld();
    scene.incrementRenderId();
    expect(drive.slotLighting.renderedFixedFunctionLights()).toEqual({ committedSlots: Array(8).fill(null), ambient: [0, 0, 0, 0] });
  });

  it("keeps each actor's drawn registers apart from the shared device file, and draws the zero register file once its frame goes unresolved", () => {
    const { scene, service } = sceneWithActorLighting();
    const releaseWorld = service.registerWorld(worldOf("20_20", false));
    const lit = createSkinnedActorLightingDrive(scene, { status: "resolved", profile: profileWith() }, stillPose);
    const other = createSkinnedActorLightingDrive(scene, { status: "resolved", profile: profileWith({ maxLights: 1 }) }, stillPose);
    if (lit.slotLighting.kind !== "actor-lit" || other.slotLighting.kind !== "actor-lit") throw new Error("the lit profile did not build lit slots");
    const drawn = lit.slotLighting.renderedRegisters();
    const litDiffuse = drawn.pointDiffuse.map(register => [...register]);
    expect(other.slotLighting.renderedRegisters()).not.toBe(drawn);
    expect(drawn.pointDiffuse).toEqual(litDiffuse);
    releaseWorld();
    releases.push(service.registerWorld(worldOf("20_20", false)), service.registerWorld(worldOf("20_21", false)));
    scene.incrementRenderId();
    const unresolved = lit.slotLighting.renderedRegisters();
    expect(lit.inspection()).toEqual({ status: "unresolved", reason: sceneSkinnedActorLightingReasons.seamlessLevels });
    expect(unresolved).not.toBe(drawn);
    expect(unresolved).toEqual(createSkinningVertexShaderRegisters());
  });

  it("names a missing root bone instead of lighting from the actor location", () => {
    const { scene, service } = sceneWithActorLighting();
    releases.push(service.registerWorld(worldOf("20_20", false)));
    const drive = createSkinnedActorLightingDrive(scene, { status: "resolved", profile: profileWith() }, () => null);
    if (drive.slotLighting.kind !== "actor-lit") throw new Error("the lit profile did not build lit slots");
    expect(drive.slotLighting.renderedRegisters()).toEqual(createSkinningVertexShaderRegisters());
    expect(drive.inspection()).toEqual({ status: "unresolved", reason: skinnedActorLightingDriveReasons.rootBoneAbsent });
  });
});
