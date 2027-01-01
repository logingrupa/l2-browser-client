import { describe, expect, it } from "vitest";
import { COORDINATE_SYSTEM, PARTICLE_CONSTANTS } from "../../src/effects/particles/sim/emitterConstants";
import { skillEffectAttachFirstUpdateSpawnTimingOpenGap, skillEffectBoneRelativeLocationUnservedGap } from "../../src/effects/locateEffectGapNames";
import { readEmitterCoordsRw22Answer, readEmitterCoordsRw22ShippedCoordinateSystems } from "./support/emitterCoordsRw22Fixture";

const answer = readEmitterCoordsRw22Answer();
const shipped = readEmitterCoordsRw22ShippedCoordinateSystems();
const rw22Rows = [PARTICLE_CONSTANTS.birthPlacement, PARTICLE_CONSTANTS.rotatingEmitter, PARTICLE_CONSTANTS.worldSpaceStorage];
const engineDllSha256Prefix = "4dd2f63c";

function shippedEmitters(coordinateSystem: number): number {
  return shipped.counts.filter(count => count.coordinateSystem === coordinateSystem).reduce((sum, count) => sum + count.emitters, 0);
}

describe("RW-22 answer and shipped census behind the coordinate system rows (q1.json 3c1a05e3, shipped-coordinate-systems.json e92f7861)", () => {
  it("cites in every RW-22 constant row only Engine.dll addresses that q1 RW22-1 reads, from the Engine.dll q1 hashed", () => {
    const engineDllHash = Object.entries(answer.inputHashes).find(([path]) => path.endsWith("Engine.dll"))![1];
    expect(engineDllHash.startsWith(engineDllSha256Prefix)).toBe(true);
    const answerText = JSON.stringify(answer).toLowerCase();
    for (const row of rw22Rows) {
      expect(row.provenance).toContain(`Engine.dll ${engineDllSha256Prefix}`);
      const citedAddresses = row.provenance.match(/0x10[0-9a-f]{6}/gi)!;
      expect(citedAddresses.length).toBeGreaterThan(1);
      expect(citedAddresses.filter(address => !answerText.includes(address.toLowerCase()))).toEqual([]);
    }
    expect(answer.claims.map(claim => claim.id)).toEqual(["RW22-1"]);
  });

  it("finds no shipped emitter with Absolute or RelativeRotation, so those systems run only on hand-set values as q1 unresolved[0] says", () => {
    expect(shipped.counts.reduce((sum, count) => sum + count.emitters, 0)).toBe(shipped.total);
    expect(shippedEmitters(COORDINATE_SYSTEM.absolute)).toBe(0);
    expect(shippedEmitters(COORDINATE_SYSTEM.relativeRotation)).toBe(0);
    expect(shipped.emittersWithAnotherSystem.filter(emitter => emitter.coordinateSystem === COORDINATE_SYSTEM.absolute
      || emitter.coordinateSystem === COORDINATE_SYSTEM.relativeRotation)).toEqual([]);
    expect([shippedEmitters(COORDINATE_SYSTEM.relative), shippedEmitters(COORDINATE_SYSTEM.spray), shippedEmitters(COORDINATE_SYSTEM.independent)]).toEqual([3323, 298, 95]);
    expect(answer.unresolved[0]).toContain("Absolute, RelativeRotation");
  });

  it("names the attach spawn timing and the bone RelativeLocation gaps after the q1 unresolved entries that leave them open", () => {
    expect(skillEffectAttachFirstUpdateSpawnTimingOpenGap).toContain("RW-22-q1-unresolved-3");
    expect(answer.unresolved[3]).toContain("first update of an attached effect runs before the first placement");
    expect(skillEffectBoneRelativeLocationUnservedGap).toContain("RW-22-q1-unresolved-4");
    expect(answer.unresolved[4]).toContain("RelativeLocation 0");
  });
});
