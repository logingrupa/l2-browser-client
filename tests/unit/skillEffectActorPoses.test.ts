import { describe, expect, it } from "vitest";
import { locateEffectSpawnRotation, locateEffectWorldOffset, type LocateEffectOffsetInput } from "../../src/effects/skillEffectActorPoses";

const verifiedMagicOriginZMesh = "Magic.MMagic_m000_f";
const verifiedIceBoltFixtureDzUnits = -25.299999237060547;
const unrotated = { pitch: 0, yaw: 0, roll: 0 };
const quarterTurnYawUnits = 16384;

function iceBoltCastingOffset(patch: Partial<LocateEffectOffsetInput> = {}): LocateEffectOffsetInput {
  return { offset: { x: 0, y: 0, z: -1 }, relativeToCylinder: true, rotation: unrotated,
    owner: { collisionRadiusUnits: 9, collisionHeightUnits: 22.8, mesh: { kind: "skeletal", meshIdentity: verifiedMagicOriginZMesh } }, ...patch };
}

describe("LocateEffect cylinder offset", () => {
  it("reproduces the verified Ice Bolt casting fixture dz -25.3 from MMagic_m000_f Origin.Z at DrawScale 1", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset())).toEqual({ offset: { x: 0, y: 0, z: verifiedIceBoltFixtureDzUnits }, gaps: [] });
  });

  it("skips the cylinder math for a zero raw offset and uses the raw offset when bRelativeToCylinder is false", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ offset: { x: 0, y: 0, z: 0 } }))).toEqual({ offset: { x: 0, y: 0, z: 0 }, gaps: [] });
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ offset: { x: 2, y: 3, z: -1 }, relativeToCylinder: false, rotation: { pitch: 0, yaw: quarterTurnYawUnits, roll: 0 } })))
      .toEqual({ offset: { x: 2, y: 3, z: -1 }, gaps: [] });
  });

  it("scales X by CollisionRadius, keeps Y raw, uses CollisionHeight for a mesh that is not skeletal and turns the offset by the yaw", () => {
    const notSkeletal = { collisionRadiusUnits: 9, collisionHeightUnits: 22.8, mesh: { kind: "not-skeletal" } } as const;
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ offset: { x: 2, y: 3, z: 1 }, owner: notSkeletal })).offset)
      .toEqual({ x: 18, y: 3, z: Math.fround(22.8) });
    const turned = locateEffectWorldOffset(iceBoltCastingOffset({ offset: { x: 1, y: 0, z: 0 }, owner: notSkeletal,
      rotation: { pitch: 4000, yaw: quarterTurnYawUnits, roll: 0 } })).offset;
    expect(turned.x).toBeCloseTo(0, 5);
    expect(turned.y).toBeCloseTo(9, 5);
    expect(turned.z).toBeCloseTo(0, 5);
  });

  it("names an Origin.Z that is only verified for MMagic_m000_f and leaves the Z term out", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ owner: { collisionRadiusUnits: 9, collisionHeightUnits: 23,
      mesh: { kind: "skeletal", meshIdentity: "LineageWarrior.MFighter" } } }))).toEqual({ offset: { x: 0, y: 0, z: 0 },
      gaps: ["locate-effect-origin-z-unresolved:LineageWarrior.MFighter"] });
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ owner: { collisionRadiusUnits: 9, collisionHeightUnits: 23,
      mesh: { kind: "skeletal", meshIdentity: null } } })).gaps).toEqual(["locate-effect-origin-z-unresolved:pawn-mesh-unbound"]);
  });

  it("zeroes the spawn pitch and keeps yaw and roll", () => {
    expect(locateEffectSpawnRotation({ pitch: 4000, yaw: 123, roll: 7 })).toEqual({ pitch: 0, yaw: 123, roll: 7 });
  });
});
