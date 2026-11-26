import { describe, expect, it } from "vitest";
import { direct3dDirectionalLight, direct3dPointLight } from "../../src/environment/model/direct3dLightRecordFill";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import { combinedSkeletalRenderSphere } from "../../src/environment/model/skeletalReceiverSphere";
import { boxLeaves, unionNativeBoxes, type NativeBox } from "../../src/scene/world/bspVisibility/core/boxLeaves";
import {
  createSkinnedActorLighting, skinnedActorLightingGaps, skinnedActorLightingReasons, skinnedActorLightingRoute, type SkinnedActorLightingFrame,
  type SkinnedActorLightingWorld,
} from "../../src/scene/world/lighting/skinnedActorLighting";
import {
  actorLightingProfileFieldsUnstagedReason, resolveSkinnedActorLightingProfile, type SkinnedActorLightingProfile,
} from "../../src/scene/world/lighting/skinnedActorLightingProfile";
import { skinnedActorRenderDataReasons } from "../../src/scene/world/lighting/skinnedActorRenderData";
import { hardwareReceiverLightGaps } from "../../src/scene/world/lighting/hardwareReceiverLights";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "../../src/environment/model/skinnedActorLightingConstants";
import { document, profileWith, wall, wallSphere, worldOf } from "../support/skinnedActorLightingWorldFixture";

const wallBox = wall.worldBox as NativeBox;
const stockGpuAnimation = SKINNED_ACTOR_LIGHTING_CONSTANTS.stockGpuAnimation.value;
const frameAt = (viewportSeconds: number, hourly: [number, number, number] = [75, 103, 131]): SkinnedActorLightingFrame =>
  ({ viewportSeconds, levelSeconds: 0, hourlyActorAmbient: { status: "resolved", value: hourly } });
const stillPose = { location: [wallSphere[0], wallSphere[1], wallSphere[2]] as const, rootBoneOrigin: [wallSphere[0], wallSphere[1], wallSphere[2]] as const };
const objectOf = (exportIndex: number) => document.lights.find(light => light.exportIndex === exportIndex)!.object;
const liveWallSlots = document.liveSlots.find(sample => sample.actorExportIndex === 5383)!.slots.map(slot => slot.exportIndex);

describe("BoxLeaves walk (world/bsp_leaf_membership.box_leaves, RM-30)", () => {
  it("finds the staged leaves of each RM-28 receiver from its world box", () => {
    for (const receiver of document.receivers) expect(boxLeaves(document.model, receiver.worldBox as NativeBox)).toEqual(receiver.actorLeaves);
  });

  it("unions base and submesh boxes for the leaf lookup", () => {
    expect(unionNativeBoxes([[0, 0, 0, 1, 1, 1], [-1, 2, 0, 0, 3, 4]])).toEqual([-1, 0, 0, 1, 3, 4]);
  });
});

describe("skinned actor lighting per frame on the RM-28 20_20 light scene", () => {
  it("selects the shared gather slots of a receiver at the same sphere and leaves, binds the sun last as directional, and fills points with category 0", () => {
    const lighting = createSkinnedActorLighting(profileWith()).frame(worldOf("20_20", true), frameAt(0), stillPose);
    if (lighting.status !== "lit") throw new Error(lighting.reason);
    expect(lighting.slotLights.slice(0, 4)).toEqual(liveWallSlots.map(objectOf));
    expect(lighting.committedSlots.slice(0, 3).every(record => record === null || record.type === direct3dPointLight)).toBe(true);
    expect(lighting.committedSlots[3]).toMatchObject({ type: direct3dDirectionalLight, diffuse: [0.4375, 0.4375, 0.4375, 0] });
    expect(lighting.committedSlots.slice(4)).toEqual([null, null, null, null]);
    expect(lighting.ambient).toEqual([37, 51, 65, 255]);
    expect(lighting.ambientBranch).toBe("hourly-actor-ambient");
    expect(lighting.gaps).toEqual(expect.arrayContaining(Object.values(skinnedActorLightingGaps)));
  });

  it("drops the sun for an actor that touches no sun-affected zone and draws the packed zone ambient 0x282828 at ratio 1", () => {
    const lighting = createSkinnedActorLighting(profileWith()).frame(worldOf("20_20", false), frameAt(0), stillPose);
    if (lighting.status !== "lit") throw new Error(lighting.reason);
    expect(lighting.slotLights).not.toContain(objectOf(1));
    expect(lighting.ambient).toEqual([40, 40, 40, 0]);
    expect(lighting.ambientBranch).toBe("render-data-ambient");
  });

  it("keeps the culled sun out of a bUnlitCheck receiver through the stationary target rule", () => {
    const lighting = createSkinnedActorLighting(profileWith({ unlitCheck: true, culledSunlight: true })).frame(worldOf("20_20", true), frameAt(0), stillPose);
    if (lighting.status !== "lit") throw new Error(lighting.reason);
    expect(lighting.slotLights).not.toContain(objectOf(1));
  });

  it("caps the world slots at MaxLights and shifts the gather sphere by the root bone offset", () => {
    const shifted = { ...stillPose, rootBoneOrigin: [wallSphere[0] + 4, wallSphere[1], wallSphere[2] + 8] as const };
    const lighting = createSkinnedActorLighting(profileWith({ maxLights: 2 })).frame(worldOf("20_20", true), frameAt(0), shifted);
    if (lighting.status !== "lit") throw new Error(lighting.reason);
    expect(lighting.slotLights.filter(name => name !== null)).toHaveLength(2);
    const combined = combinedSkeletalRenderSphere([wallSphere]);
    expect(lighting.receiverSphere).toEqual([Math.fround(combined[0] + Math.fround(shifted.rootBoneOrigin[0] - wallSphere[0])), combined[1],
      Math.fround(combined[2] + Math.fround(shifted.rootBoneOrigin[2] - wallSphere[2])), combined[3]]);
  });

  it("holds re-scored cached lights that left the gather through the 0.35 s viewport transition, then drops them", () => {
    const lighting = createSkinnedActorLighting(profileWith());
    const world = worldOf("20_20", false);
    const first = lighting.frame(world, frameAt(10), stillPose);
    if (first.status !== "lit") throw new Error(first.reason);
    const firstLights = [...first.slotLights];
    const farPose = { location: [0, 0, 0] as const, rootBoneOrigin: [1e6, 0, 0] as const };
    const held = lighting.frame(world, frameAt(10.1), farPose);
    if (held.status !== "lit") throw new Error(held.reason);
    const heldLights = held.slotLights.filter(name => name !== null);
    expect(heldLights).toHaveLength(4);
    expect(heldLights.filter(name => firstLights.includes(name)).length).toBeGreaterThan(0);
    const released = lighting.frame(world, frameAt(10.5), farPose);
    if (released.status !== "lit") throw new Error(released.reason);
    expect(released.slotLights.filter(name => name !== null)).toEqual([]);
    expect(released.slotLights).toBe(held.slotLights);
  });

  it("evicts cached lights whose light records left the scene when their tile reloads", () => {
    const lighting = createSkinnedActorLighting(profileWith());
    const first = lighting.frame(worldOf("20_20", false), frameAt(0), stillPose);
    if (first.status !== "lit") throw new Error(first.reason);
    expect(first.slotLights.some(name => name !== null)).toBe(true);
    const reloadedLights = document.lights.map(light => ({ ...light }));
    const replaced = lighting.frame(worldOf("20_20", false, reloadedLights), frameAt(0.01), { location: [0, 0, 0], rootBoneOrigin: [1e7, 0, 0] });
    if (replaced.status !== "lit") throw new Error(replaced.reason);
    expect(replaced.slotLights.every(name => name === null)).toBe(true);
  });

  it("names the every-leaf dynamic reach of an outdoor view or culling off, and builds the gap list once while its inputs hold", () => {
    const lighting = createSkinnedActorLighting(profileWith());
    const walked = worldOf("20_20", false);
    const first = lighting.frame(walked, frameAt(0), stillPose), second = lighting.frame(walked, frameAt(0.01), stillPose);
    if (first.status !== "lit" || second.status !== "lit") throw new Error("frame unresolved");
    expect(second.gaps).toBe(first.gaps);
    expect(first.gaps).not.toContain(hardwareReceiverLightGaps.dynamicLeavesOutdoorView);
    const outdoor = { ...walked, dynamicLeafReach: () => ({ leafSet: "every-leaf-outdoor-view" as const, frame: null, reached: () => true }) };
    const culledOff = { ...walked, dynamicLeafReach: () => ({ leafSet: "every-leaf-culling-off" as const, frame: null, reached: () => true }) };
    const outdoorFrame = lighting.frame(outdoor, frameAt(0.02), stillPose), culledOffFrame = lighting.frame(culledOff, frameAt(0.03), stillPose);
    if (outdoorFrame.status !== "lit" || culledOffFrame.status !== "lit") throw new Error("frame unresolved");
    expect(outdoorFrame.gaps).toContain(hardwareReceiverLightGaps.dynamicLeavesOutdoorView);
    expect(culledOffFrame.gaps).toContain(hardwareReceiverLightGaps.dynamicLeavesCullingOff);
  });

  it("names a touched zone without a staged ambient instead of lighting from a stand-in", () => {
    const missingZone = document.model.leafZone[wall.actorLeaves[0]!]!;
    const world = worldOf("20_20", true);
    const withoutZone: SkinnedActorLightingWorld = { ...world, zoneAmbients: new Map([...world.zoneAmbients].filter(([zone]) => zone !== missingZone)) };
    expect(createSkinnedActorLighting(profileWith()).frame(withoutZone, frameAt(0), stillPose))
      .toEqual({ status: "unresolved", reason: `${skinnedActorRenderDataReasons.zoneAmbientAbsentPrefix}${missingZone}` });
  });

  it("pulses AmbientGlow 255 on the level clock at each render data refresh", () => {
    const lit = (levelSeconds: number) => {
      const lighting = createSkinnedActorLighting(profileWith({ ambientGlow: 255 })).frame(worldOf("20_20", false), { ...frameAt(0), levelSeconds }, stillPose);
      if (lighting.status !== "lit") throw new Error(lighting.reason);
      return lighting.ambient;
    };
    expect(lit(0)).not.toEqual(lit(0.2));
  });
});

describe("skinned actor lighting route and profile", () => {
  it("lists every unstaged profile field and resolves only a complete profile", () => {
    expect(resolveSkinnedActorLightingProfile({ maxLights: 4 })).toEqual({ status: "unstaged", reason: actorLightingProfileFieldsUnstagedReason,
      fields: ["ambientGlow", "unlit", "useDynamicLights", "unlitCheck", "culledSunlight", "specialLit", "useLightingFromBase", "skeletalBounds"] });
    expect(resolveSkinnedActorLightingProfile(profileWith()).status).toBe("resolved");
    expect(() => resolveSkinnedActorLightingProfile({ maxLights: 300 })).toThrow("MaxLights 300 is not a byte");
  });

  it("keeps a resolved bUnlit actor on the unlit material with pawn lights named, and names the Base lighting walk", () => {
    expect(skinnedActorLightingRoute(profileWith({ unlit: true }), stockGpuAnimation)).toEqual({ kind: "native-unlit", gaps: [skinnedActorLightingGaps.pawnLights] });
    expect(skinnedActorLightingRoute(profileWith({ useLightingFromBase: true }), stockGpuAnimation)).toEqual({ kind: "unresolved", reason: skinnedActorLightingReasons.lightingFromBase });
    expect(skinnedActorLightingRoute(profileWith(), stockGpuAnimation)).toEqual({ kind: "lit" });
  });

  it("draws the skinning shader route only under the stock [Video] GPUAnimation 1 and names the unported CPU skinning route for a profile of 0", () => {
    expect(SKINNED_ACTOR_LIGHTING_CONSTANTS.stockGpuAnimation).toMatchObject({ id: "skinned-actor-lighting.stock-gpu-animation", value: 1, status: "confirmed-interlude" });
    expect(SKINNED_ACTOR_LIGHTING_CONSTANTS.stockGpuAnimation.interludeEvidence).toMatch(/Option\.ini d82601ed.*GL2GPUSkinning=1.*cpu_skinning_fallback.*0x10579de9.*absent Option\.ini gives 0/);
    expect(skinnedActorLightingRoute(profileWith(), 0)).toEqual({ kind: "unresolved", reason: skinnedActorLightingReasons.cpuSkinningRoute });
    expect(skinnedActorLightingRoute(profileWith({ unlit: true }), 0)).toEqual({ kind: "unresolved", reason: "actor-cpu-skinning-route-unported" });
  });

  it("pins the game viewport as lit for the RM-49 actor and viewport gate, and names the uncaptured LightingOnly argument on every lit actor", () => {
    const { rootViewportLit } = SKINNED_ACTOR_LIGHTING_CONSTANTS;
    expect(rootViewportLit).toMatchObject({ id: "skinned-actor-lighting.root-viewport-lit", value: true, status: "confirmed-interlude" });
    expect(rootViewportLit.interludeEvidence).toMatch(/0x106dd827.*0x106dd841.*live-indoor\.json f17d4251.*live-outdoor\.json e11d67e6/);
    expect(skinnedActorLightingRoute(profileWith(), stockGpuAnimation)).toEqual({ kind: "lit" });
    const lighting = createSkinnedActorLighting(profileWith()).frame(worldOf("20_20", false), frameAt(0), stillPose);
    if (lighting.status !== "lit") throw new Error(lighting.reason);
    expect(lighting.gaps).toContain(skinnedActorLightingGaps.viewportLightingOnly);
  });
});
