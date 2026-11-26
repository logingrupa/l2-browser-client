import { describe, expect, it } from "vitest";
import { gatherHardwareReceiverLights, type GatheredHardwareLight, type HardwareGatherReceiver } from "../../src/environment/model/hardwareReceiverLightGather";
import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "../../src/environment/model/hardwareLightingEngineConstants";
import { hardwareLightImportance } from "../../src/environment/model/hardwareLightImportance";
import { selectHardwareLightsFromFreshCache } from "../../src/environment/model/hardwareLightCache";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import { nodePlaneDistance } from "../../src/scene/world/bspVisibility/core/bspNodeSelector";
import {
  dynamicLightsByLeaf, hardwarePartitionSides, unculledPartitionLeaves,
} from "../../src/scene/world/lighting/hardwareDynamicLightLeaves";
import { admittedHardwareSlotLights } from "../../src/scene/world/lighting/staticMeshHardwareSlots";
import { renderLevelSeeds, resolveWorldHardwareLights } from "../../src/scene/world/lighting/worldHardwareLights";
import { float32BytesHex, float32FromBytesHex, readStaticMeshHardwareLightingFixtures } from "../support/staticMeshHardwareLightingFixtures";

const document = readStaticMeshHardwareLightingFixtures();
const resolved = resolveWorldHardwareLights(document.lights);
const lightsByExportIndex = new Map([...resolved].map(([exportIndex, light]) => {
  if (light.status !== "resolved") throw new Error(`light ${exportIndex} is unresolved: ${light.reason}`);
  return [exportIndex, light.value] as const;
}));
const lightOf = (exportIndex: number) => lightsByExportIndex.get(exportIndex)!;
const seededLights = renderLevelSeeds(document.lights, resolved).map(({ actor }) => lightOf(actor.exportIndex));
const dynamicByLeaf = dynamicLightsByLeaf(document.model, seededLights);
const sunExportIndex = 1;

function receiverSlots(actorExportIndex: number, reached: (leaf: number) => boolean) {
  const fixture = document.receivers.find(receiver => receiver.actorExportIndex === actorExportIndex)!;
  const sphere = float32FromBytesHex(fixture.receiverSphereBytesHex) as unknown as NativePlane;
  const candidates = gatherHardwareReceiverLights({ sphere, leaves: fixture.actorLeaves, specialLit: false, useDynamicLights: true, staticPassSkipped: false, sunLightAdmitted: true }, {
    staticLights: leaf => document.staticLeaves[leaf]!.lights.map(lightOf),
    dynamicLights: leaf => reached(leaf) ? dynamicByLeaf[leaf]! : null,
  });
  const scored = candidates.map(light => ({ ...light, score: hardwareLightImportance(light, sphere, false), cacheTarget: true }));
  const admitted = admittedHardwareSlotLights(selectHardwareLightsFromFreshCache(scored, 4), { maxLights: 4, selectedInstance: true, selectedLevelOfDetail: -1 });
  return { candidates: scored, slots: admitted.map(light => light.exportIndex) };
}

const liveSlotsOf = (actorExportIndex: number) => document.liveSlots.find(sample => sample.actorExportIndex === actorExportIndex)!.slots.map(slot => slot.exportIndex);

describe("dynamic light partition 0x1068e1eb (RM-30)", () => {
  it.each(document.partition.map(fixture => [fixture.scenario, fixture] as const))("partitions %s with the native distance bits", (_, fixture) => {
    const nodes = { nodePlane: Float32Array.from(fixture.plane) };
    const front: string[] = [], back: string[] = [];
    for (const light of fixture.lights) {
      const distance = nodePlaneDistance(nodes, 0, { x: light.position[0], y: light.position[1], z: light.position[2] });
      expect(float32BytesHex([distance])).toBe(fixture.distances.find(entry => entry.id === light.id)!.distanceBytesHex);
      const sides = hardwarePartitionSides(distance, light.radius, light.effect);
      if (sides.front) front.push(light.id);
      if (sides.back) back.push(light.id);
    }
    expect({ front, back }).toEqual(fixture.output);
  });

  it("reaches the RM-30 unculled leaves of Light184 and Light234, 13 leaves for Light182 and every leaf for the sun", () => {
    for (const bound of document.unculledBounds) expect(unculledPartitionLeaves(document.model, lightOf(bound.exportIndex))).toEqual(bound.leaves);
    expect(unculledPartitionLeaves(document.model, lightOf(84)).length).toBe(17);
    expect(unculledPartitionLeaves(document.model, lightOf(55)).length).toBe(20);
    expect(unculledPartitionLeaves(document.model, lightOf(123)).length).toBe(13);
    expect(unculledPartitionLeaves(document.model, lightOf(sunExportIndex)).length).toBe(document.model.leafCount);
  });

  it("seeds only NMovableSunLight0 on 20_20: the walk 0x1068cf17 skips the 338 bStatic Engine.Light records at 0x1068d1a9 before both seed sites", () => {
    expect(document.lights.filter(light => light.fields.get("bStatic")!.value === true).length).toBe(338);
    expect(seededLights.map(light => light.actor.object)).toEqual(["20_20.NMovableSunLight0"]);
    expect(dynamicByLeaf.every(lights => lights.every(light => light.exportIndex === sunExportIndex))).toBe(true);
  });
});

describe("GatherReceiverLights 0x10687d00 gates on synthetic leaves", () => {
  const { gatherCandidateLimit } = HARDWARE_LIGHTING_ENGINE_CONSTANTS;
  const plainReceiver: HardwareGatherReceiver = { sphere: [0, 0, 0, 10], leaves: [0], specialLit: false, useDynamicLights: true, staticPassSkipped: false, sunLightAdmitted: true };
  const pointLight = (exportIndex: number, specialLit = false): GatheredHardwareLight => ({ exportIndex, effect: 0, position: [0, 0, 0], radius: 10, specialLit });
  const gatheredExports = (receiver: HardwareGatherReceiver, staticLights: readonly GatheredHardwareLight[], dynamicLights: readonly GatheredHardwareLight[]) =>
    gatherHardwareReceiverLights(receiver, { staticLights: () => staticLights, dynamicLights: () => dynamicLights }).map(light => light.exportIndex);

  it("drops a light whose bSpecialLit differs from the receiver in either pass", () => {
    expect(gatheredExports(plainReceiver, [pointLight(1, true), pointLight(2)], [pointLight(3, true)])).toEqual([2]);
    expect(gatheredExports({ ...plainReceiver, specialLit: true }, [pointLight(1, true), pointLight(2)], [pointLight(3, true)])).toEqual([1, 3]);
  });

  it("gathers only the dynamic list when the static pass is skipped", () => {
    expect(gatheredExports({ ...plainReceiver, staticPassSkipped: true }, [pointLight(1)], [pointLight(2)])).toEqual([2]);
  });

  it("drops the effect 19 sun for a DrawType 2 receiver without bSunAffect (0x10688155, RM-49) and keeps points", () => {
    const sun: GatheredHardwareLight = { exportIndex: 9, effect: 19, position: [1e6, 0, 0], radius: 1, specialLit: false };
    expect(gatheredExports({ ...plainReceiver, sunLightAdmitted: false }, [pointLight(1)], [sun])).toEqual([1]);
    expect(gatheredExports(plainReceiver, [pointLight(1)], [sun])).toEqual([1, 9]);
  });

  it("stops at the native candidate limit", () => {
    const lights = Array.from({ length: gatherCandidateLimit.value + 10 }, (_, index) => pointLight(index + 1));
    expect(gatheredExports(plainReceiver, lights, [])).toEqual(lights.slice(0, gatherCandidateLimit.value).map(light => light.exportIndex));
  });
});

describe("GatherReceiverLights 0x10687d00 to the 5383, 4900 and 7918 hardware slots (RM-28, RM-30)", () => {
  it("gathers the 7 leaf 26 static lights plus the sun from the dynamic list and selects the live slots [123, 84, 55, 1]", () => {
    for (const reached of [(leaf: number) => leaf === 26, (leaf: number) => leaf === 1, () => true]) {
      const { candidates, slots } = receiverSlots(5383, reached);
      expect(candidates.map(light => light.exportIndex).sort((left, right) => left - right)).toEqual([1, 55, 84, 102, 123, 128, 147, 156]);
      expect(slots).toEqual(liveSlotsOf(5383));
    }
  });

  it("ranks Light234, Light184 and Light182 over Light183, Light129, Light267 and Light268 with the verified importances", () => {
    const { candidates } = receiverSlots(5383, () => true);
    const score = (exportIndex: number) => candidates.find(light => light.exportIndex === exportIndex)!.score;
    expect([55, 84, 123, 102, 128, 156, 147].map(score)).toEqual([200288, 155603, 155430, 153434, 152642, 99027, 6795]);
  });

  it("drops the sun when the walk reaches neither leaf of 5383", () => {
    const { candidates, slots } = receiverSlots(5383, () => false);
    expect(candidates.some(light => light.exportIndex === sunExportIndex)).toBe(false);
    expect(slots).toEqual([102, 123, 84, 55]);
  });

  it("reaches 5383 with the bStatic Light234, Light184 and Light182 through pass 0 Model.Lights only, which has no bStatic test", () => {
    const bStaticSlots = [55, 84, 123];
    for (const exportIndex of bStaticSlots) expect(lightOf(exportIndex).actor.fields.get("bStatic")!.value).toBe(true);
    expect(dynamicByLeaf.flat().some(light => bStaticSlots.includes(light.exportIndex))).toBe(false);
    const { candidates, slots } = receiverSlots(5383, () => true);
    expect(candidates.filter(light => bStaticSlots.includes(light.exportIndex)).length).toBe(3);
    expect(slots.filter(exportIndex => bStaticSlots.includes(exportIndex)).sort((left, right) => left - right)).toEqual(bStaticSlots);
  });

  it.each([[4900], [7918]])("selects the live slots of receiver %i", actorExportIndex => {
    expect(receiverSlots(actorExportIndex, () => true).slots).toEqual(liveSlotsOf(actorExportIndex));
  });

  it("keeps the gathered lights in leaf order, static pass first", () => {
    const { candidates } = receiverSlots(5383, () => true);
    expect(candidates.map(light => light.exportIndex)).toEqual([...document.staticLeaves[26]!.lights, sunExportIndex]);
  });
});

