import { describe, expect, it, vi } from "vitest";
import { placementSlotStatusesAbsentReason, type NativePlacementAudio, type NativeWorldAudioSound } from "../../src/assets/native/loadNativeWorldAudio";
import { createNativeFootstepPlacementSounds } from "../../src/audio/nativeFootstepPlacementSounds";

const sound = (key: string, object: string): NativeWorldAudioSound =>
  ({ key, object, file: `audio/${"0".repeat(64)}.wav`, bytes: 4, sha256: "0".repeat(64), mime: "audio/wav", durationSeconds: .5 });
const woodKeys = ["stepsound.wood.wood_walk_01", "stepsound.wood.wood_walk_02", "stepsound.wood.wood_walk_03"];
const sounds = new Map([
  [woodKeys[0]!, sound(woodKeys[0]!, "stepsound.Wood.wood_walk_01")], [woodKeys[1]!, sound(woodKeys[1]!, "stepsound.Wood.wood_walk_02")],
  [woodKeys[2]!, sound(woodKeys[2]!, "stepsound.Wood.Wood_Walk_03")], ["chrsound.step_ice.ice_walk_01", sound("chrsound.step_ice.ice_walk_01", "chrsound.Step_Ice.ice_walk_01")],
]);

function placementAudio(fetchSound: NativePlacementAudio["fetchSound"], properties = ["StepSound_1", "StepSound_2", "StepSound_3"]): NativePlacementAudio {
  return { manifestSha256: "84a725873383efd13938de5707417c7bfe84b68bfc70af5925db8f95b509bde1", sourceMap: "maps/20_20.unr", properties, sounds, fetchSound,
    placements: [{ placementId: "interlude:20_20.StaticMeshActor1910", sounds: woodKeys, slots: null },
      { placementId: "interlude:20_20.StaticMeshActorIce", sounds: [null, null, "chrsound.step_ice.ice_walk_01"], slots: null }],
    slotStatusGap: placementSlotStatusesAbsentReason };
}

describe("served placement step sounds", () => {
  it("serves StepSound_1..3 object names per placement and registers every WAV in the mixer under a footstep key", async () => {
    const register = vi.fn<(key: string, bytes: Uint8Array) => void>();
    const failing = "chrsound.step_ice.ice_walk_01";
    const placementSounds = createNativeFootstepPlacementSounds(placementAudio(async key => {
      if (key === failing) throw new Error("hash mismatch");
      return new Uint8Array([1, 2, 3, 4]);
    }), { register, release: vi.fn() });
    expect(placementSounds.meshStepSounds("interlude:20_20.StaticMeshActor1910")).toEqual(["stepsound.Wood.wood_walk_01", "stepsound.Wood.wood_walk_02", "stepsound.Wood.Wood_Walk_03"]);
    expect(placementSounds.meshStepSounds("interlude:20_20.StaticMeshActorIce")).toEqual([null, null, "chrsound.Step_Ice.ice_walk_01"]);
    expect(placementSounds.meshStepSounds("interlude:20_20.StaticMeshActor956")).toBeNull();
    expect(placementSounds.registeredKeyOf("StepSound.Wood.wood_walk_01")).toBeNull();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(register.mock.calls.map(call => call[0])).toEqual(woodKeys.map(key => `footstep:${key}`));
    expect(placementSounds.registeredKeyOf("StepSound.Wood.wood_walk_01")).toBe("footstep:stepsound.wood.wood_walk_01");
    expect(placementSounds.registeredKeyOf("ChrSound.Step_Ice.ice_walk_01")).toBeNull();
    expect(placementSounds.registeredKeyOf("StepSound.Stone_Hard.Stone_Hard_Walk_01")).toBeNull();
    expect(placementSounds.inspection()).toEqual({ manifestSha256: "84a725873383efd13938de5707417c7bfe84b68bfc70af5925db8f95b509bde1", placements: 2, sounds: 4,
      registered: 3, failed: { [failing]: "hash mismatch" } });
  });

  it("refuses placement audio whose properties are not StepSound_1..3 and stops registering after dispose", async () => {
    expect(() => createNativeFootstepPlacementSounds(placementAudio(async () => new Uint8Array(4), ["StepSound_1", "StepSound_3", "StepSound_2"]), { register: vi.fn(), release: vi.fn() }))
      .toThrow("not StepSound_1, StepSound_2, StepSound_3");
    const register = vi.fn(), release = vi.fn();
    const placementSounds = createNativeFootstepPlacementSounds(placementAudio(async () => new Uint8Array(4)), { register, release });
    placementSounds.dispose();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(register).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
  });

  it("records a mixer register throw as a failed sound instead of an unhandled rejection", async () => {
    const rejectedKey = woodKeys[1]!;
    const register = vi.fn((key: string) => { if (key === `footstep:${rejectedKey}`) throw new Error("decode refused"); });
    const placementSounds = createNativeFootstepPlacementSounds(placementAudio(async () => new Uint8Array(4)), { register, release: vi.fn() });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(placementSounds.inspection()).toMatchObject({ registered: 3, failed: { [rejectedKey]: "decode refused" } });
    expect(placementSounds.registeredKeyOf("StepSound.Wood.wood_walk_02")).toBeNull();
    expect(placementSounds.registeredKeyOf("StepSound.Wood.wood_walk_01")).toBe(`footstep:${woodKeys[0]}`);
  });

  it("releases every registered footstep key once on dispose and nothing that failed", async () => {
    const register = vi.fn<(key: string, bytes: Uint8Array) => void>(), release = vi.fn<(key: string) => void>();
    const failing = "chrsound.step_ice.ice_walk_01";
    const placementSounds = createNativeFootstepPlacementSounds(placementAudio(async key => {
      if (key === failing) throw new Error("hash mismatch");
      return new Uint8Array(4);
    }), { register, release });
    await new Promise(resolve => setTimeout(resolve, 0));
    placementSounds.dispose();
    expect(release.mock.calls.map(call => call[0]).sort()).toEqual(woodKeys.map(key => `footstep:${key}`).sort());
    expect(placementSounds.registeredKeyOf("StepSound.Wood.wood_walk_01")).toBeNull();
    expect(placementSounds.inspection().registered).toBe(0);
    placementSounds.dispose();
    expect(release).toHaveBeenCalledTimes(woodKeys.length);
  });
});
