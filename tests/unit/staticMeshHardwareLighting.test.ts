import { describe, expect, it } from "vitest";
import { direct3dDirectionalLight, direct3dLightRecordBytes } from "../../src/environment/model/direct3dLightRecordFill";
import { fixedFunctionPositionalDiffuseSum, inverseTransposeNormal, rowVectorTransform, type LinearRows } from "../../src/environment/model/fixedFunctionVertexLighting";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "../../src/environment/model/staticMeshHardwareLightingEngineConstants";
import type { TileVisibilityFrame } from "../../src/scene/world/bspVisibility/core/tileVisibilityFrame";
import { emptyZoneSet } from "../../src/scene/world/bspVisibility/core/zoneSet";
import { createStaticMeshHardwareLighting } from "../../src/scene/world/lighting/bindStaticMeshHardwareLighting";
import { staticMeshHardwareReceiverFlagBits } from "../../src/scene/world/lighting/decodeStaticMeshHardwareReceivers";
import { decodeTileLighting } from "../../src/scene/world/lighting/decodeTileLighting";
import { unresolvedFieldProvenance } from "../../src/scene/world/lighting/lightingFieldRecords";
import type { TileLightActorRecord } from "../../src/scene/world/lighting/lightmapRebuildActors";
import type { StaticMeshVertexStreams } from "../../src/scene/world/lighting/loadStaticMeshVertexStreams";
import { staticMeshHardwareLightColour, type StaticMeshHardwareLight } from "../../src/scene/world/lighting/staticMeshHardwareLights";
import {
  bakeStaticMeshHardwareLighting, createStaticMeshHardwareScene, type StaticMeshHardwareBake, staticMeshHardwareGaps, staticMeshHardwareReasons, staticMeshHardwareSlotsOf,
  type StaticMeshHardwareScene,
} from "../../src/scene/world/lighting/staticMeshHardwareSlots";
import type { TileLightingVisibility } from "../../src/scene/world/lighting/tileLightingVisibility";
import {
  direct3dLightRecordFromBytesHex, float32FromBytesHex, readStaticMeshHardwareLightingFixtures, type HardwareReceiverFixture,
} from "../support/staticMeshHardwareLightingFixtures";
import { tileLightingArrays, tileLightingPayload } from "../support/tileLightingFixture";
import type { TypedPayloadFixtureArray } from "../support/typedPayloadFixture";
import { untracedTransitionFields } from "../../src/environment/model/nativeEnvironmentManager";

const document = readStaticMeshHardwareLightingFixtures();
const wallExportIndex = 5383;
const colourEnvironment = { tables: new Map(), blend: { oldType: 0, targetType: 0, weight: 0, transitionFields: untracedTransitionFields }, hour: 12, levelTimeSeconds: 0 } as const;

const prefixStarts = (counts: readonly number[]) => counts.reduce<number[]>((starts, count) => [...starts, starts[starts.length - 1]! + count], [0]);

const { specialLit: specialLitBit, staticLighting: staticLightingBit, unlitCheck: unlitCheckBit, culledSunlight: culledSunlightBit } = staticMeshHardwareReceiverFlagBits;
const stagedFlagBits = (receiver: HardwareReceiverFixture) => receiver.stagedFlagBits;

function hardwareReceiverArrays(flagBitsOf: (receiver: HardwareReceiverFixture) => number = stagedFlagBits): TypedPayloadFixtureArray[] {
  const receivers = document.receivers;
  return [
    { name: "SMHR.leafLightStart", type: "uint32", values: prefixStarts(document.staticLeaves.map(leaf => leaf.lights.length)) },
    { name: "SMHR.leafLight", type: "int32", values: document.staticLeaves.flatMap(leaf => leaf.lights) },
    { name: "SMHR.actorExportIndex", type: "int32", values: [...receivers.map(receiver => receiver.actorExportIndex), 9999] },
    { name: "SMHR.resolved", type: "int32", values: [...receivers.map(() => 1), 0] },
    { name: "SMHR.drawType", type: "int32", values: [...receivers.map(() => 8), 0] },
    { name: "SMHR.maxLights", type: "int32", values: [...receivers.map(receiver => receiver.liveReceiverFlags.max_lights), 0] },
    { name: "SMHR.flags", type: "uint32", values: [...receivers.map(flagBitsOf), 0] },
    { name: "SMHR.localToWorld", type: "float32", values: [...receivers.flatMap(receiver => receiver.localToWorld), ...new Array<number>(16).fill(0)] },
    { name: "SMHR.sphere", type: "float32", values: [...receivers.flatMap(receiver => float32FromBytesHex(receiver.receiverSphereBytesHex)), 0, 0, 0, 0] },
    { name: "SMHR.leafStart", type: "uint32", values: prefixStarts([...receivers.map(receiver => receiver.actorLeaves.length), 0]) },
    { name: "SMHR.leaf", type: "int32", values: receivers.flatMap(receiver => receiver.actorLeaves) },
  ];
}

function decodedScene(lights: readonly TileLightActorRecord[] = document.lights, flagBitsOf?: (receiver: HardwareReceiverFixture) => number):
  StaticMeshHardwareScene {
  const payload = tileLightingPayload([...tileLightingArrays(), ...hardwareReceiverArrays(flagBitsOf)]);
  const scene = createStaticMeshHardwareScene(decodeTileLighting(payload.assetRecord, payload.payloadBytes).hourly.staticMeshHardwareReceivers, lights, document.model);
  if (scene.status !== "resolved") throw new Error(scene.reason);
  return scene.value;
}

const colourOf = (light: StaticMeshHardwareLight) => staticMeshHardwareLightColour(light, 1, colourEnvironment);
const sunLight = () => ({ status: "unresolved", reason: "sun-not-under-test" }) as const;
const liveSlotsOf = (actorExportIndex: number) => document.liveSlots.find(sample => sample.actorExportIndex === actorExportIndex)!.slots;

function referenceStreams(): StaticMeshVertexStreams {
  const vertices = document.vertexReference.vertices;
  return { sourceObject: "Oren_HED_S.hed_arch14", nativeVertexCount: vertices.length, nativePositions: Float32Array.from(vertices.flatMap(vertex => vertex.position)),
    nativeNormals: Float32Array.from(vertices.flatMap(vertex => vertex.normal)), primaryColours: new Uint8Array(0), alternateColours: new Uint8Array(0), primitives: [] };
}

function frameReaching(leaves: readonly number[]): TileVisibilityFrame {
  const leafReached = new Uint8Array(document.model.leafCount);
  for (const leaf of leaves) leafReached[leaf] = 1;
  return { culling: true, cameraLeaf: 0, cameraZone: 0, outdoorView: false, visibleZones: emptyZoneSet, visibleZoneCount: 0, openedPortalCount: 0, sharedSkyTriggerNode: -1,
    sharedSkyOtherZoneCandidates: 0, sectionVisible: new Uint8Array(0), rangeVisible: new Uint8Array(0), memberVisible: new Uint8Array(0), leafReached,
    terrainVisible: true, translucentOrder: new Map() };
}

describe("staged static mesh hardware receivers (SMHR)", () => {
  it("decodes the RM-30 spheres, leaves and flags and keeps an unresolved actor without leaves", () => {
    const { receivers } = decodedScene();
    const wall = receivers.receivers.get(wallExportIndex)!;
    expect(Array.from(wall.leaves)).toEqual([26, 1]);
    expect(wall.sphere).toEqual(float32FromBytesHex(document.receivers[0]!.receiverSphereBytesHex));
    expect(wall.flags).toEqual({ static: true, specialLit: false, staticLighting: true, useDynamicLights: true, unlitCheck: false, lightChanged: true, culledSunlight: false });
    expect(wall.maxLights).toBe(4);
    expect(receivers.receivers.get(9999)).toBeNull();
    expect(Array.from(receivers.leafLights(26))).toEqual(document.staticLeaves[26]!.lights);
  });

  it("decodes bCulledSunlight from SMHR flag bit 64, the converter's culled_sunlight bit", () => {
    const { receivers } = decodedScene(document.lights, receiver => receiver.stagedFlagBits | unlitCheckBit | culledSunlightBit);
    expect(receivers.receivers.get(wallExportIndex)!.flags).toMatchObject({ unlitCheck: true, culledSunlight: true });
  });

  it("refuses a leaf outside the model", () => {
    const arrays = hardwareReceiverArrays().map(array => array.name === "SMHR.leaf" ? { ...array, values: [5000, ...array.values.slice(1)] } : array);
    const payload = tileLightingPayload([...tileLightingArrays(), ...arrays]);
    expect(() => decodeTileLighting(payload.assetRecord, payload.payloadBytes)).toThrow(/SMHR.leaf\[0\] = 5000/);
  });
});

describe("static mesh hardware slots and bake", () => {
  it("selects the live slots of 5383, 4900 and 7918, the sun last, with the cache gap named and no seed-order gap", () => {
    const scene = decodedScene();
    for (const actorExportIndex of [5383, 4900, 7918]) {
      const slots = staticMeshHardwareSlotsOf(scene, actorExportIndex, true, () => true);
      if (slots.status !== "resolved") throw new Error(slots.reason);
      expect(slots.slots.map(light => light.exportIndex)).toEqual(liveSlotsOf(actorExportIndex).map(slot => slot.exportIndex));
      expect(slots.slots.at(-1)!.score).toBe(STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS.sunImportanceScore.value);
      expect(slots.gaps).toEqual([staticMeshHardwareGaps.attenuationCache]);
    }
    expect(staticMeshHardwareSlotsOf(scene, 1, true, () => true)).toEqual({ status: "unresolved", reason: staticMeshHardwareReasons.receiverAbsent });
  });

  it("seeds only the non-bStatic NMovableSunLight0, as the walk 0x1068cf17 skips bStatic actors at 0x1068d1a9 before both ctx+0x46c seed sites", () => {
    const scene = decodedScene();
    expect(scene.seededCount).toBe(1);
    expect(scene.unresolvedSeedExports).toEqual([]);
    const seededExports = new Set(scene.dynamicByLeaf.flatMap(lights => lights.map(light => light.exportIndex)));
    expect([...seededExports]).toEqual([1]);
    expect(scene.lights.get(1)).toMatchObject({ status: "resolved", value: { effect: 19, actor: { object: "20_20.NMovableSunLight0" } } });
    expect(document.lights.find(light => light.exportIndex === 1)!.fields.get("bStatic")).toMatchObject({ value: false, provenance: "class-default" });
  });

  it("names a non-bStatic light whose fields leave it out of the dynamic seeds, a light without bStatic, and never a bStatic light", () => {
    const wallLeafLights = new Set([26, 1].flatMap(leaf => document.staticLeaves[leaf]!.lights));
    const wallSlots = new Set(liveSlotsOf(wallExportIndex).map(slot => slot.exportIndex));
    const [unseeded, unstaged, staticUnresolved] = document.lights.filter(light => !wallLeafLights.has(light.exportIndex) && !wallSlots.has(light.exportIndex));
    const unresolvedLocation = { value: null, provenance: unresolvedFieldProvenance };
    const lights = document.lights.map(light => {
      if (light === unseeded) return { ...light, fields: new Map([...light.fields, ["bStatic", { value: false, provenance: "authored" }], ["Location", unresolvedLocation]]) };
      if (light === unstaged) return { ...light, fields: new Map([...light.fields].filter(([name]) => name !== "bStatic")) };
      if (light === staticUnresolved) return { ...light, fields: new Map([...light.fields, ["Location", unresolvedLocation]]) };
      return light;
    });
    const scene = decodedScene(lights);
    expect(scene.unresolvedSeedExports).toEqual([unseeded!.exportIndex, unstaged!.exportIndex].sort((left, right) => left - right));
    const slots = staticMeshHardwareSlotsOf(scene, wallExportIndex, true, () => true);
    if (slots.status !== "resolved") throw new Error(slots.reason);
    expect(slots.slots.map(light => light.exportIndex)).toEqual([123, 84, 55, 1]);
    expect(slots.gaps).toContain(`${staticMeshHardwareGaps.dynamicSeedUnresolvedPrefix}${unseeded!.exportIndex}`);
    expect(slots.gaps).toContain(`${staticMeshHardwareGaps.dynamicSeedUnresolvedPrefix}${unstaged!.exportIndex}`);
    expect(slots.gaps).not.toContain(`${staticMeshHardwareGaps.dynamicSeedUnresolvedPrefix}${staticUnresolved!.exportIndex}`);
  });

  it("keeps the sun on a bUnlitCheck receiver while bCulledSunlight is clear and gives a culled receiver's last slot to Light183", () => {
    const slotsWith = (extraBits: number) => {
      const slots = staticMeshHardwareSlotsOf(decodedScene(document.lights, receiver => receiver.stagedFlagBits | extraBits), wallExportIndex, true, () => true);
      if (slots.status !== "resolved") throw new Error(slots.reason);
      return slots.slots.map(light => light.exportIndex);
    };
    expect(slotsWith(unlitCheckBit)).toEqual([123, 84, 55, 1]);
    expect(slotsWith(culledSunlightBit)).toEqual([123, 84, 55, 1]);
    expect(slotsWith(unlitCheckBit | culledSunlightBit)).toEqual([102, 123, 84, 55]);
  });

  it("refuses a sun slot that is not the NMovableSunLight, since the frame sun uniform follows only the movable sun", () => {
    const lights = document.lights.map(light => light.exportIndex === 1 ? { ...light, actorClass: "Engine.Sunlight" } : light);
    expect(staticMeshHardwareSlotsOf(decodedScene(lights), wallExportIndex, true, () => true))
      .toEqual({ status: "unresolved", reason: staticMeshHardwareReasons.sunNotMovableSun });
  });

  it("fits the slot attenuation to the sphere with W = -1 for a bSpecialLit receiver without bStaticLighting", () => {
    const scene = decodedScene(), slots = staticMeshHardwareSlotsOf(scene, wallExportIndex, true, () => true);
    if (slots.status !== "resolved") throw new Error(slots.reason);
    const specialLitScene = decodedScene(document.lights, receiver => (receiver.stagedFlagBits | specialLitBit) & ~staticLightingBit);
    const wall = scene.receivers.receivers.get(wallExportIndex)!, specialLitWall = specialLitScene.receivers.receivers.get(wallExportIndex)!;
    const streams = referenceStreams();
    const bake = (receiver: typeof wall) => bakeStaticMeshHardwareLighting({ receiver, slots: slots.slots, nativePositions: streams.nativePositions,
      nativeNormals: streams.nativeNormals, colourOf });
    const unitRadiusWall = { ...wall, sphere: [wall.sphere[0], wall.sphere[1], wall.sphere[2], STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS.specialLitSphereRadius.value] as NativePlane };
    expect(bake(specialLitWall)).toEqual(bake(unitRadiusWall));
    expect(bake(specialLitWall)).not.toEqual(bake(wall));
    expect(bake({ ...specialLitWall, flags: { ...specialLitWall.flags, staticLighting: true } })).toEqual(bake(wall));
  });

  it("colours each slot light with the captured dyn+0x38 plane", () => {
    const scene = decodedScene();
    for (const slot of liveSlotsOf(wallExportIndex).filter(entry => entry.effect !== 19)) {
      const light = scene.lights.get(slot.exportIndex)!;
      if (light.status !== "resolved") throw new Error(light.reason);
      expect(colourOf(light.value)).toEqual({ status: "resolved", value: slot.colour as NativePlane });
    }
  });

  it("bakes the fresh-fit point light diffuse of every wall 5383 vertex as the native fresh records light it, v0 near (0.1573, 0.1571, 0.1571) with ambient 40 / 255", () => {
    const scene = decodedScene(), slots = staticMeshHardwareSlotsOf(scene, wallExportIndex, true, () => true);
    if (slots.status !== "resolved") throw new Error(slots.reason);
    const streams = referenceStreams(), receiver = scene.receivers.receivers.get(wallExportIndex)!;
    const bake = bakeStaticMeshHardwareLighting({ receiver, slots: slots.slots, nativePositions: streams.nativePositions, nativeNormals: streams.nativeNormals, colourOf });
    if (bake.status !== "resolved") throw new Error(bake.reason);
    const diffuse = bake.value.diffuse;
    const wallFills = document.fill.filter(fixture => fixture.token === document.vertexReference.captureToken && fixture.actor === document.receivers[0]!.actor);
    for (const fixture of wallFills) {
      expect(Buffer.from(direct3dLightRecordBytes(direct3dLightRecordFromBytesHex(fixture.nativeFreshBytesHex))).toString("hex")).toBe(fixture.nativeFreshBytesHex);
    }
    const nativeFresh = wallFills.map(fixture => direct3dLightRecordFromBytesHex(fixture.nativeFreshBytesHex)).filter(record => record.type !== direct3dDirectionalLight);
    const rows: LinearRows = [[receiver.localToWorld[0]!, receiver.localToWorld[1]!, receiver.localToWorld[2]!], [receiver.localToWorld[4]!, receiver.localToWorld[5]!,
      receiver.localToWorld[6]!], [receiver.localToWorld[8]!, receiver.localToWorld[9]!, receiver.localToWorld[10]!]];
    const origin: NativeVector3 = [receiver.localToWorld[12]!, receiver.localToWorld[13]!, receiver.localToWorld[14]!];
    const ambient = document.vertexReference.globalAmbient;
    const lit = document.vertexReference.vertices.map((vertex, index) => {
      const nativeSum = fixedFunctionPositionalDiffuseSum(nativeFresh, rowVectorTransform(rows, origin, vertex.position), inverseTransposeNormal(rows, vertex.normal));
      return [0, 1, 2].map(channel => {
        expect(diffuse[index * 3 + channel]!).toBeCloseTo(nativeSum[channel]!, 6);
        return ambient[channel]! + diffuse[index * 3 + channel]!;
      });
    });
    expect(nativeFresh.length).toBe(3);
    lit[0]!.forEach((channel, index) => expect(channel).toBeCloseTo([0.1573, 0.1571, 0.1571][index]!, 4));
    expect(lit[1]![0]).toBeGreaterThan(ambient[0]);
    expect(Array.from(diffuse.subarray(6, 9))).toEqual([0, 0, 0]);
  });

  it("writes the inverse-transpose world normal of every vertex for the sun slot, and zero normals when the sun is not admitted", () => {
    const scene = decodedScene(), slots = staticMeshHardwareSlotsOf(scene, wallExportIndex, true, () => true);
    if (slots.status !== "resolved") throw new Error(slots.reason);
    const streams = referenceStreams(), receiver = scene.receivers.receivers.get(wallExportIndex)!;
    const bakeOf = (slotLights: typeof slots.slots) => {
      const bake = bakeStaticMeshHardwareLighting({ receiver, slots: slotLights, nativePositions: streams.nativePositions, nativeNormals: streams.nativeNormals, colourOf });
      if (bake.status !== "resolved") throw new Error(bake.reason);
      return bake.value;
    };
    const rows: LinearRows = [[receiver.localToWorld[0]!, receiver.localToWorld[1]!, receiver.localToWorld[2]!], [receiver.localToWorld[4]!, receiver.localToWorld[5]!,
      receiver.localToWorld[6]!], [receiver.localToWorld[8]!, receiver.localToWorld[9]!, receiver.localToWorld[10]!]];
    const withSun = bakeOf(slots.slots), withoutSun = bakeOf(slots.slots.slice(0, -1));
    document.vertexReference.vertices.forEach((vertex, index) => {
      expect(Array.from(withSun.sunNormals.subarray(index * 3, index * 3 + 3))).toEqual(Array.from(Float32Array.from(inverseTransposeNormal(rows, vertex.normal))));
    });
    expect(withoutSun.diffuse).toEqual(withSun.diffuse);
    expect(Array.from(withoutSun.sunNormals).every(component => component === 0)).toBe(true);
  });

  it("draws a zero frame sun term max(N . -Direction, 0) x Diffuse on every wall 5383 vertex, as RM-28 v2 is the global ambient under sun attenuation 1", () => {
    const scene = decodedScene(), slots = staticMeshHardwareSlotsOf(scene, wallExportIndex, true, () => true);
    if (slots.status !== "resolved") throw new Error(slots.reason);
    const streams = referenceStreams(), receiver = scene.receivers.receivers.get(wallExportIndex)!;
    const bake = bakeStaticMeshHardwareLighting({ receiver, slots: slots.slots, nativePositions: streams.nativePositions, nativeNormals: streams.nativeNormals, colourOf });
    if (bake.status !== "resolved") throw new Error(bake.reason);
    const reference = document.vertexReference, sun = reference.lights.find(light => light.type === direct3dDirectionalLight)!;
    for (const expected of reference.expected) {
      expect(expected.lightAttenuation.find(entry => entry.sourceActor === sun.sourceActor)!.attenuation).toBe(1);
    }
    expect(reference.expected[2]!.postLightingDiffuseRGBA.slice(0, 3)).toEqual(reference.globalAmbient.slice(0, 3));
    reference.vertices.forEach((_, index) => {
      const normal = bake.value.sunNormals.subarray(index * 3, index * 3 + 3);
      const incidence = Math.max(-(normal[0]! * sun.direction[0] + normal[1]! * sun.direction[1] + normal[2]! * sun.direction[2]), 0);
      expect([0, 1, 2].map(channel => incidence * sun.diffuse[channel]!)).toEqual([0, 0, 0]);
    });
  });

  it("regathers on a computed frame whose reached leaves change, rewrites the bake only when the slots change and keeps the bake of a hidden receiver", () => {
    const scene = decodedScene(), writes: StaticMeshHardwareBake[] = [];
    let frame: TileVisibilityFrame | null = null;
    const visibility: TileLightingVisibility = { frame: () => frame, partitionNodes: document.model, nodeRangeVisible: () => true, nodeRangeListed: () => true };
    const lighting = createStaticMeshHardwareLighting({ scene: { status: "resolved", value: scene }, visibility, colourOf, sunLight });
    const placement = lighting.placement(wallExportIndex, true, referenceStreams(), bake => writes.push(bake));
    const placements = () => [placement];
    expect(lighting.dynamicLeafSet()).toBe("every-leaf-no-frame");
    expect(placement.gaps).toContain(staticMeshHardwareGaps.dynamicLeavesCullingOff);
    expect(placement.slots).toEqual([123, 84, 55, 1]);
    frame = frameReaching([26]);
    lighting.refresh(placements);
    expect([lighting.dynamicLeafSet(), lighting.regatherCount(), writes.length, placement.gaps.includes(staticMeshHardwareGaps.dynamicLeavesCullingOff)])
      .toEqual(["visibility-walk", 1, 1, false]);
    frame = frameReaching([]);
    lighting.refresh(placements);
    expect([lighting.regatherCount(), writes.length, placement.slots]).toEqual([1, 1, [123, 84, 55, 1]]);
    frame = frameReaching([1]);
    lighting.refresh(placements);
    expect([lighting.regatherCount(), writes.length, placement.slots]).toEqual([2, 1, [123, 84, 55, 1]]);
    lighting.refresh(placements);
    expect(lighting.regatherCount()).toBe(2);
  });

  it("names an unresolved frame sun on the probe of a placement whose slots hold the sun, and not on one whose sun is culled", () => {
    const sunGap = `${staticMeshHardwareGaps.sunUnresolvedPrefix}sun-not-under-test`;
    const probeOf = (flagBitsOf?: (receiver: HardwareReceiverFixture) => number) => {
      const lighting = createStaticMeshHardwareLighting({ scene: { status: "resolved", value: decodedScene(document.lights, flagBitsOf) }, visibility: null, colourOf,
        sunLight });
      return lighting.probe(lighting.placement(wallExportIndex, true, referenceStreams(), () => undefined));
    };
    const lit = probeOf();
    expect(lit.slots).toEqual([123, 84, 55, 1]);
    expect(lit.gaps).toContain(sunGap);
    const culled = probeOf(receiver => receiver.stagedFlagBits | unlitCheckBit | culledSunlightBit);
    expect(culled.slots).toEqual([102, 123, 84, 55]);
    expect(culled.gaps).not.toContain(sunGap);
  });

  it("labels an outdoor-view frame, which lists no reached leaves while culling is on, apart from culling off and relabels on a switch", () => {
    const scene = decodedScene();
    let frame: TileVisibilityFrame = { ...frameReaching([]), outdoorView: true, leafReached: null };
    const visibility: TileLightingVisibility = { frame: () => frame, partitionNodes: document.model, nodeRangeVisible: () => true, nodeRangeListed: () => true };
    const lighting = createStaticMeshHardwareLighting({ scene: { status: "resolved", value: scene }, visibility, colourOf, sunLight });
    const placement = lighting.placement(wallExportIndex, true, referenceStreams(), () => undefined);
    expect([lighting.dynamicLeafSet(), placement.slots]).toEqual(["every-leaf-outdoor-view", [123, 84, 55, 1]]);
    expect(placement.gaps).toContain(staticMeshHardwareGaps.dynamicLeavesOutdoorView);
    expect(placement.gaps).not.toContain(staticMeshHardwareGaps.dynamicLeavesCullingOff);
    frame = { ...frameReaching([]), culling: false, leafReached: null };
    lighting.refresh(() => [placement]);
    expect([lighting.dynamicLeafSet(), lighting.regatherCount()]).toEqual(["every-leaf-culling-off", 1]);
    expect(placement.gaps).toContain(staticMeshHardwareGaps.dynamicLeavesCullingOff);
    expect(placement.gaps).not.toContain(staticMeshHardwareGaps.dynamicLeavesOutdoorView);
  });
});
