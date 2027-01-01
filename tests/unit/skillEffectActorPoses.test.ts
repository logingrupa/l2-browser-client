import { describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { rotatorAxes } from "../../src/shared/math/rotator";
import { boneActorPose, locateEffectSpawnRotation, locateEffectWorldOffset, type LocateEffectOffsetInput } from "../../src/effects/skillEffectActorPoses";
import { locateEffectOriginZUnresolvedGap, locateEffectOwnerDrawScaleUnresolvedGap, locateEffectServedOriginZRoundedGap } from "../../src/effects/locateEffectGapNames";

const verifiedMagicOriginZMesh = "Magic.MMagic_m000_f";
const verifiedMagicOriginZ = 25.299999237060547;
const verifiedIceBoltFixtureDzUnits = -25.299999237060547;
const verifiedFixtureDrawScale = 1;
const unrotated = { pitch: 0, yaw: 0, roll: 0 };
const quarterTurnYawUnits = 16384;
const pitchUnits = 4000;
const rotatorUnitsPerTurn = 65536;

function iceBoltCastingOffset(patch: Partial<LocateEffectOffsetInput> = {}): LocateEffectOffsetInput {
  return { offset: { x: 0, y: 0, z: -1 }, relativeToCylinder: true, rotation: unrotated,
    owner: { collisionRadiusUnits: 9, skeletalOwner: { meshIdentity: verifiedMagicOriginZMesh, drawScale: verifiedFixtureDrawScale, originZ: verifiedMagicOriginZ } }, ...patch };
}

describe("LocateEffect cylinder offset", () => {
  it("reproduces the verified Ice Bolt casting fixture dz -25.3 from the served MMagic_m000_f Origin.Z (pc1b 0x41ca6666 at mesh+0x98) at the owner DrawScale 1", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset())).toEqual({ offset: { x: 0, y: 0, z: verifiedIceBoltFixtureDzUnits }, gaps: [locateEffectServedOriginZRoundedGap] });
  });

  it("scales Origin.Z by the owner DrawScale", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ owner: { collisionRadiusUnits: 9, skeletalOwner: { meshIdentity: verifiedMagicOriginZMesh, drawScale: 2, originZ: verifiedMagicOriginZ } } })))
      .toEqual({ offset: { x: 0, y: 0, z: Math.fround(verifiedIceBoltFixtureDzUnits * 2) }, gaps: [locateEffectServedOriginZRoundedGap] });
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

  it("names an Origin.Z the served model does not carry and an unresolved owner DrawScale, and leaves the Z term out", () => {
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ owner: { collisionRadiusUnits: 9, skeletalOwner: { meshIdentity: "Fighter.MFighter_m000_f", drawScale: 1, originZ: null } } })))
      .toEqual({ offset: { x: 0, y: 0, z: 0 }, gaps: [locateEffectOriginZUnresolvedGap("Fighter.MFighter_m000_f")] });
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ owner: { collisionRadiusUnits: 9, skeletalOwner: { meshIdentity: verifiedMagicOriginZMesh, drawScale: null, originZ: verifiedMagicOriginZ } } })))
      .toEqual({ offset: { x: 0, y: 0, z: 0 }, gaps: [locateEffectOwnerDrawScaleUnresolvedGap] });
    expect(locateEffectWorldOffset(iceBoltCastingOffset({ owner: { collisionRadiusUnits: 9, skeletalOwner: { meshIdentity: null, drawScale: null, originZ: null } } })).gaps)
      .toEqual([locateEffectOriginZUnresolvedGap(null), locateEffectOwnerDrawScaleUnresolvedGap]);
  });

  it("zeroes the spawn pitch and keeps yaw and roll", () => {
    expect(locateEffectSpawnRotation({ pitch: pitchUnits, yaw: 123, roll: 7 })).toEqual({ pitch: 0, yaw: 123, roll: 7 });
  });
});

describe("bone actor pose for the emitter actor", () => {
  it("reads a bone's world location and its OrthoRotation rotator, whose axes are the bone's axes to the sine-table step (rule test on arbitrary non-game inputs)", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const rotator = { pitch: 1024, yaw: 8192, roll: 512 }, axes = rotatorAxes(rotator);
    const worldAxis = (axis: { x: number; y: number; z: number }) => new Vector3(axis.x, axis.z, axis.y);
    const bone = new TransformNode("bone", scene);
    bone.position.set(107.16, -34.54, 949.14);
    bone.rotationQuaternion = Quaternion.FromRotationMatrix(Matrix.FromXYZAxesToRef(worldAxis(axes.forward), worldAxis(axes.up), worldAxis(axes.right), Matrix.Identity()));
    const pose = boneActorPose({ root: bone, isValid: () => true })!;
    expect(pose.actor.location.x).toBeCloseTo(10716, 1);
    expect(pose.actor.location.y).toBeCloseTo(94914, 1);
    expect(pose.actor.location.z).toBeCloseTo(-3454, 1);
    const readAxes = rotatorAxes(pose.actor.rotation), sineTableStepRadians = 4 * 2 * Math.PI / rotatorUnitsPerTurn;
    for (const axis of ["forward", "right", "up"] as const) for (const component of ["x", "y", "z"] as const) {
      expect(Math.abs(readAxes[axis][component] - axes[axis][component])).toBeLessThan(2 * sineTableStepRadians);
    }
    expect(boneActorPose({ root: bone, isValid: () => false })).toBeNull();
    scene.dispose(); engine.dispose();
  });
});
