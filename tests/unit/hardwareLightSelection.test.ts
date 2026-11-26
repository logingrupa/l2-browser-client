import { describe, expect, it } from "vitest";
import { hardwareLightImportance } from "../../src/environment/model/hardwareLightImportance";
import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "../../src/environment/model/hardwareLightingEngineConstants";
import { selectHardwareLightsFromFreshCache } from "../../src/environment/model/hardwareLightCache";
import { nativeDescendingScoreOrder } from "../../src/environment/model/hardwareLightSelection";
import { admittedHardwareSlotLights } from "../../src/scene/world/lighting/staticMeshHardwareSlots";
import { readStaticMeshHardwareLightingFixtures } from "../support/staticMeshHardwareLightingFixtures";

const document = readStaticMeshHardwareLightingFixtures();
const constantsByAddress = new Map(document.engineConstants.map(row => [row.va, row]));

function scored(scores: readonly number[]) {
  return scores.map((score, id) => ({ id, score, cacheTarget: true, dynamicFlag: false, changedFlag: id % 2 === 0 }));
}

describe("static mesh hardware light constants (RM-28)", () => {
  it.each([
    ["0x108d2208", HARDWARE_LIGHTING_ENGINE_CONSTANTS.importanceScale.value],
    ["0x108b3060", HARDWARE_LIGHTING_ENGINE_CONSTANTS.coneByteScale.value],
    ["0x100dd7d8", HARDWARE_LIGHTING_ENGINE_CONSTANTS.pointFalloffCubicScale.value],
    ["0x100dd7b0", HARDWARE_LIGHTING_ENGINE_CONSTANTS.pointFalloffSquareScale.value],
    ["0x100e1500", HARDWARE_LIGHTING_ENGINE_CONSTANTS.fitUnit.value],
    ["0x100dd7e0", HARDWARE_LIGHTING_ENGINE_CONSTANTS.pointDiffuseScale.value],
    ["0x100e5818", HARDWARE_LIGHTING_ENGINE_CONSTANTS.directionalDiffuseScale.value],
    ["0x100e5810", HARDWARE_LIGHTING_ENGINE_CONSTANTS.directionalDiffuseGain.value],
    ["0x100df7f8", HARDWARE_LIGHTING_ENGINE_CONSTANTS.colourTypeDivisor.value],
    ["0x100e580c", HARDWARE_LIGHTING_ENGINE_CONSTANTS.spotOuterCone.value],
  ])("keeps the exported data row %s", (address, value) => {
    expect(constantsByAddress.get(address)?.value).toBe(value);
  });
});

describe("receiver light importance 0x10686430 (RM-28)", () => {
  const stockProfileImportance = document.importance.filter(fixture => fixture.GL2Shader === 0);

  it("covers the 6 GL2Shader 0 importance fixtures of the 8 native ones, since the stock profile runs GL2Shader 0 (RM-45)", () => {
    expect(document.importance.length).toBe(8);
    expect(stockProfileImportance.length).toBe(6);
  });

  it.each(stockProfileImportance.map((fixture, index) => [index, fixture] as const))("matches GL2Shader 0 native fixture %i", (_, fixture) => {
    expect(hardwareLightImportance(fixture, fixture.sphere)).toBe(fixture.nativeScore);
  });

  it("recomputes every live candidate score of the RM-28 samples from the captured light and receiver sphere", () => {
    expect(document.liveSlots.length).toBe(7);
    for (const sample of document.liveSlots) {
      const sphere = document.fill.find(fixture => fixture.token === sample.token && fixture.actor === sample.actor)!.receiverSphere;
      for (const slot of sample.slots) {
        const brightness = document.lights.find(light => light.exportIndex === slot.exportIndex)!.fields.get("LightBrightness")!.value as number;
        expect(hardwareLightImportance({ ...slot, brightness, cone: 0 }, sphere)).toBe(slot.score);
      }
    }
  });
});

describe("native importance sorts 0x10686970 and 0x10686bd0 (RM-28)", () => {
  it.each(document.sorts.map((fixture, index) => [index, fixture] as const))("orders native sort fixture %i bit for bit", (_, fixture) => {
    const order = nativeDescendingScoreOrder(fixture.inputScores);
    expect(order).toEqual(fixture.outputIndices);
    expect(order.map(index => fixture.inputScores[index])).toEqual(fixture.outputScores);
  });
});

describe("hardware slot selection 0x10686f00 and admission 0x1067a720", () => {
  it("drops scores at or below zero, keeps min(MaxLights, 8) of the descending cache and prepends them in reverse", () => {
    const slots = selectHardwareLightsFromFreshCache(scored([5, 0, 9, -3, 7, 1]), 4).map(light => light.id);
    expect(slots).toEqual([5, 0, 4, 2]);
    expect(selectHardwareLightsFromFreshCache(scored([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 12).length).toBe(8);
  });

  it("keeps the 16 highest scores in the cache when more candidates arrive", () => {
    const scores = Array.from({ length: 20 }, (_, index) => index + 1);
    expect(selectHardwareLightsFromFreshCache(scored(scores), 8).map(light => light.score)).toEqual([13, 14, 15, 16, 17, 18, 19, 20]);
  });

  it("ranks the sun first so the prepend walk puts it in the last slot", () => {
    const slots = selectHardwareLightsFromFreshCache([{ id: 1, score: HARDWARE_LIGHTING_ENGINE_CONSTANTS.sunImportanceScore.value, cacheTarget: true },
      { id: 2, score: 155430, cacheTarget: true }, { id: 3, score: 200288, cacheTarget: true }], 4);
    expect(slots.map(light => light.id)).toEqual([2, 3, 1]);
  });

  it("keeps only cache entries whose settled Target is set, so a culled sun frees its slot for the next light", () => {
    const sunScore = HARDWARE_LIGHTING_ENGINE_CONSTANTS.sunImportanceScore.value;
    const lights = [{ id: 1, score: sunScore, cacheTarget: false }, ...[200288, 155603, 155430, 153434].map((score, index) => ({ id: index + 2, score, cacheTarget: true }))];
    expect(selectHardwareLightsFromFreshCache(lights, 4).map(light => light.id)).toEqual([5, 4, 3, 2]);
  });

  it("admits a light past a selected instance only with the dynamic or changed flag and skips level of detail 2", () => {
    const lights = scored([3, 2, 1]);
    expect(admittedHardwareSlotLights(lights, { maxLights: 4, selectedInstance: true, selectedLevelOfDetail: -1 }).map(light => light.id)).toEqual([0, 2]);
    expect(admittedHardwareSlotLights(lights, { maxLights: 4, selectedInstance: false, selectedLevelOfDetail: -1 }).length).toBe(3);
    expect(admittedHardwareSlotLights(lights, { maxLights: 4, selectedInstance: false, selectedLevelOfDetail: 2 })).toEqual([]);
  });
});
