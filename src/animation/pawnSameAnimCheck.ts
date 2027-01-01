import { waitMovementRw13Rw16Answers } from "./pawnWaitTypeNamedGaps";

export interface PawnSameAnimChannel {
  readonly clip: string | null;
  readonly position: number;
  readonly channelRate: number;
  readonly frameCount: number;
  readonly animating: boolean;
}

export type PawnSameAnimOutcome = { readonly kind: "freeze"; readonly position: number } | { readonly kind: "none" };

export type PawnSamePoseStat = 0 | 1 | 2;

export interface PawnSameAnimInspection {
  readonly samePoseStat: PawnSamePoseStat;
  readonly sameAnim: boolean;
}

export interface PawnSameAnimCheckInputs {
  readonly holds: boolean;
  readonly linkedSkeletalMeshBlocks: boolean;
  readonly channel: PawnSameAnimChannel | null;
}

export interface PawnSameAnimCheck {
  check(inputs: PawnSameAnimCheckInputs): PawnSameAnimOutcome;
  readonly sameAnim: boolean;
  inspection(): PawnSameAnimInspection;
}

export const pawnSameAnimCheckSource = "CheckSameAnim 0x1062a250 runs at 0x105d3606 before the animation update 0x105d3619, the physics and "
  + "UpdateMovementAnimation 0x105d2fbd, so it sees the channel the previous tick left. A held pose counts SamePoseStat +0x16c4 0, 1, 2 (0x1062a505); "
  + "at 2 with IsAnimating(0) it calls FreezeAnimAt(0, F(channel rate +0xc * AnimGetFrameCount)) (0x1062a552 to 0x1062a5bd), which stores "
  + "clamp(F(frame / frameCount), 0, 1) as the position and 0 as the rate (0x106b27d0); no hold sets the stat to 0 (0x1062a664); bSameAnim "
  + "(+0x164c bit 1) is the stat at 2 (0x106bbcf0), and UpdateMovementAnimation 0x10624d1a returns at once while it is set, before the +0x70c gate "
  + "path, with no yaw save, no MoveTimer step and no rate check. A frozen loop fires no AnimEnd, script event or PlayAnim. Live: Death_MFighter ended "
  + "in tick 832 and DeathWait_MFighter started at -0.4919 with rate 15; tick 875 left 0.018, tick 876 set the stat to 1 and tick 877 froze the clip "
  + `at 1 with rate 0 until the capture ended at tick 1278 (${waitMovementRw13Rw16Answers}: RW13-1 q1.json 1ba48635, RW16-2 q2.json 1b9de641, `
  + "ticks.jsonl 4ac296ef case 'remote dies'). A player pawn with a linked skeletal mesh in its pawn+0x66c list takes the CLEAR 0x1062a713 before "
  + "the hold test, because that mesh's 64-bit cache id +0xb4|+0xb8 stays 0 in stock draws: bSameAnim goes to 0 and SamePoseStat keeps its value, so "
  + "the clip runs on and a lifted block with the stat at 2 freezes on its first check; live, the skirt froze at tick 1099 with +0xb4 forced to 1 and "
  + "ran again at tick 1241 with the stat still 2 (RW16-3 q3.json 085398d5).";

export function freezeAnimAtPosition(frame: number, frameCount: number): number {
  return Math.min(Math.max(Math.fround(Math.fround(frame) / frameCount), 0), 1);
}

export function createPawnSameAnimCheck(): PawnSameAnimCheck {
  let samePoseStat: PawnSamePoseStat = 0, sameAnim = false;
  return {
    check({ holds, linkedSkeletalMeshBlocks, channel }) {
      if (linkedSkeletalMeshBlocks) { sameAnim = false; return { kind: "none" }; }
      if (!holds || channel === null) { samePoseStat = 0; sameAnim = false; return { kind: "none" }; }
      samePoseStat = samePoseStat === 0 ? 1 : 2;
      sameAnim = samePoseStat === 2;
      if (!sameAnim || !channel.animating) return { kind: "none" };
      return { kind: "freeze", position: freezeAnimAtPosition(Math.fround(channel.channelRate * channel.frameCount), channel.frameCount) };
    },
    get sameAnim() { return sameAnim; },
    inspection: () => ({ samePoseStat, sameAnim }),
  };
}
