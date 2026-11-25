import { describe, expect, it } from "vitest";
import { stationaryReceiverCacheTarget, stationaryReceiverSunTarget } from "../../src/environment/model/staticMeshHardwareSunGate";
import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "../../src/environment/model/staticMeshHardwareLightingEngineConstants";
import { readMovableSunFixtures, type MovableSunGateFixture } from "../support/movableSunFixtures";

const { gateCases, receiverLayout } = readMovableSunFixtures();
const flagSet = (flagsHex: string, maskHex: string) => (Number.parseInt(flagsHex, 16) & Number.parseInt(maskHex, 16)) !== 0;
const receiverOf = (gateCase: MovableSunGateFixture) => ({ unlitCheck: flagSet(gateCase.flagsHex, receiverLayout.unlitCheck),
  culledSunlight: flagSet(gateCase.flagsHex, receiverLayout.culledSunlight) });
const stationary = gateCases.filter(gateCase => gateCase.velocity.every(component => component === 0));
const pointEffect = 0;

describe("hardware sun gate 0x106873c0 for stationary receivers (RM-32)", () => {
  it.each(stationary.map(gateCase => [gateCase.case, gateCase] as const))("takes the native cache Target of %s with no zone test and no trace", (_case, gateCase) => {
    expect(gateCase.traceCalled).toBe(false);
    expect(stationaryReceiverSunTarget(receiverOf(gateCase))).toBe(gateCase.target === 1);
    expect(stationaryReceiverCacheTarget(STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS.sunLightEffect.value, receiverOf(gateCase))).toBe(gateCase.target === 1);
  });

  it("leaves only moving receivers, which the converter refuses, to the zone test and the pawn trace, and keeps every other light's Target set", () => {
    expect([stationary.length, gateCases.length]).toEqual([2, 6]);
    for (const gateCase of gateCases) expect(stationaryReceiverCacheTarget(pointEffect, receiverOf(gateCase))).toBe(true);
  });
});
