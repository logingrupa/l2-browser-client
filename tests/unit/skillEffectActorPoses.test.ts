import { describe, expect, it } from "vitest";
import { locateEffectSpawnRotation, locateEffectWorldOffset, verifiedLocateEffectMeshOriginZ, type LocateEffectOffsetInput } from "../../src/effects/skillEffectActorPoses";
import { locateEffectOriginZUnresolvedGap, locateEffectOwnerDrawScaleUnresolvedGap } from "../../src/effects/locateEffectGapNames";

const verifiedMagicOriginZMesh = verifiedLocateEffectMeshOriginZ[0]!.meshIdentity;
const verifiedIceBoltFixtureDzUnits = -25.299999237060547;
const verifiedFixtureDrawScale = 1;
const unrotated = { pitch: 0, yaw: 0, roll: 0 };
const quarterTurnYawUnits = 16384;
const pitchUnits = 4000;
const rotatorUnitsPerTurn = 65536;

function iceBoltCastingOffset(patch: Partial<LocateEffectOffsetInput> = {}): LocateEffectOffsetInput {
  return { offset: { x: 0, y: 0, z: -1 }, relativeToCylinder: true, rotation: unrotated,
    owner: { collisionRadiusUnits: 9, skeletalOwner: { meshIdentity: verifiedMagicOriginZMesh, drawScale: verifiedFixtureDrawScale } }, ...patch };
}

describe("LocateEffect cylinder offset", () => {
  it("reproduces the verified Ice Bolt casting fixture dz -25.3 from MMagic_m000_f Origin.Z at the owner DrawScale 1", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset())).toEqual({ offset: { x: 0, y: 0, z: verifiedIceBoltFixtureDzUnits }, gaps: [] });
  });

  it("scales Origin.Z by the owner DrawScale", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ owner: { collisionRadiusUnits: 9, skeletalOwner: { meshIdentity: verifiedMagicOriginZMesh, drawScale: 2 } } })))
      .toEqual({ offset: { x: 0, y: 0, z: Math.fround(verifiedIceBoltFixtureDzUnits * 2) }, gaps: [] });
  });

  it("skips the cylinder math for a zero raw offset and uses the raw offset when bRelativeToCylinder is false", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ offset: { x: 0, y: 0, z: 0 } }))).toEqual({ offset: { x: 0, y: 0, z: 0 }, gaps: [] });
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ offset: { x: 2, y: 3, z: -1 }, relativeToCylinder: false, rotation: { pitch: 0, yaw: quarterTurnYawUnits, roll: 0 } })))
      .toEqual({ offset: { x: 2, y: 3, z: -1 }, gaps: [] });
  });

  it("scales X by CollisionRadius, keeps Y raw and turns the offset by the full rotation, pitch included", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ offset: { x: 2, y: 3, z: 0 } })).offset).toEqual({ x: 18, y: 3, z: 0 });
    const turned = locateEffectWorldOffset(iceBoltCastingOffset({ offset: { x: 1, y: 0, z: 0 }, rotation: { pitch: pitchUnits, yaw: quarterTurnYawUnits, roll: 0 } })).offset;
    const pitchRadians = pitchUnits / rotatorUnitsPerTurn * 2 * Math.PI;
    expect(turned.x).toBeCloseTo(0, 5);
    expect(turned.y).toBeCloseTo(9 * Math.cos(pitchRadians), 5);
    expect(turned.z).toBeCloseTo(9 * Math.sin(pitchRadians), 5);
  });

  it("names an Origin.Z that is only verified for MMagic_m000_f and an unresolved owner DrawScale, and leaves the Z term out", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ owner: { collisionRadiusUnits: 9, skeletalOwner: { meshIdentity: "Fighter.MFighter_m000_f", drawScale: 1 } } })))
      .toEqual({ offset: { x: 0, y: 0, z: 0 }, gaps: [locateEffectOriginZUnresolvedGap("Fighter.MFighter_m000_f")] });
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ owner: { collisionRadiusUnits: 9, skeletalOwner: { meshIdentity: verifiedMagicOriginZMesh, drawScale: null } } })))
      .toEqual({ offset: { x: 0, y: 0, z: 0 }, gaps: [locateEffectOwnerDrawScaleUnresolvedGap] });
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ owner: { collisionRadiusUnits: 9, skeletalOwner: { meshIdentity: null, drawScale: null } } })).gaps)
      .toEqual([locateEffectOriginZUnresolvedGap(null), locateEffectOwnerDrawScaleUnresolvedGap]);
  });

  it("zeroes the spawn pitch and keeps yaw and roll", () => {
    expect(locateEffectSpawnRotation({ pitch: pitchUnits, yaw: 123, roll: 7 })).toEqual({ pitch: 0, yaw: 123, roll: 7 });
  });
});
