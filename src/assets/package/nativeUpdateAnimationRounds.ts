export const nativeUpdateAnimationRoundsSource = "UpdateAnimation 0x106ba890 (rea-deliveries/20261231-notify-edges-rw19, manifest 02513dd2, q1.json "
  + "f7ab1e4c, q3.json add02dc0; RW-17b q3 to q5, manifest e166455c): left = F(dt); at most 4 rounds while left > 0 (0x106baa66 to 0x106baa82); "
  + "each round stores position = F(old + rate * left) (0x106baaa8 to 0x106baab0), collects every notify in list order with old < time <= position "
  + "(0x106bab70 to 0x106babca), removes every AttackShot after the first and every BoneScale (0x106babd4 to 0x106bac51, disassembled in "
  + "rea-deliveries/20261230-cast-timing-rw7 q6.json e0a8729d), then fires the rest in list order, each setting left = F((position - time) * left / "
  + "(position - old)) and position = time (0x106bac6c to 0x106bacae), with no record of what fired before; a position below 1 - 1/N stops the update "
  + "and drops left (0x106bad1f); a loop below 1 stops too (0x106bad38), and at or past 1 carries left = F((position - 1) * left / (position - old)) "
  + "and restarts at 0 (0x106bad58 to 0x106bad6f); a one-shot at or past 1 - 1/N stops there with AnimEnd. A notify at exactly 0 never fires and "
  + "one listed before an earlier one fires again once the position moves back below it.";

const updateAnimationRoundLimit = 4;

export type NativeClipNotifyHitListRole = "attack-shot" | "bone-scale" | "other";

export interface NativeClipNotify {
  readonly normalizedTime: number;
  readonly hitListRole: NativeClipNotifyHitListRole;
  readonly eventOrdinal: number;
}

export interface UpdateAnimationClip {
  readonly channelRate: number;
  readonly lastPosition: number;
  readonly looping: boolean;
  readonly notifies: readonly NativeClipNotify[];
}

export interface UpdateAnimationChannel {
  readonly position: number;
  readonly completedLoops: number;
}

export interface UpdateAnimationRound {
  readonly previousPosition: number;
  readonly storedPosition: number;
  readonly hitList: readonly number[];
  readonly wrapCarriedLeft: number | null;
}

export interface FiredClipNotify {
  readonly eventOrdinal: number;
  readonly normalizedTime: number;
  readonly completedLoops: number;
}

export interface UpdateAnimationOutcome extends UpdateAnimationChannel {
  readonly rounds: readonly UpdateAnimationRound[];
  readonly fired: readonly FiredClipNotify[];
  readonly reachedLastPosition: boolean;
}

function hitListOfRound(notifies: readonly NativeClipNotify[], previousPosition: number, storedPosition: number): readonly number[] {
  let attackShotKept = false;
  const hitList: number[] = [];
  notifies.forEach((notify, index) => {
    if (!(previousPosition < notify.normalizedTime && notify.normalizedTime <= storedPosition) || notify.hitListRole === "bone-scale") return;
    if (notify.hitListRole === "attack-shot") {
      if (attackShotKept) return;
      attackShotKept = true;
    }
    hitList.push(index);
  });
  return hitList;
}

export function runUpdateAnimationRounds(channel: UpdateAnimationChannel, clip: UpdateAnimationClip, deltaSeconds: number): UpdateAnimationOutcome {
  let { position, completedLoops } = channel, left = Math.fround(deltaSeconds);
  const rounds: { previousPosition: number; storedPosition: number; hitList: readonly number[]; wrapCarriedLeft: number | null }[] = [];
  const fired: FiredClipNotify[] = [];
  for (let round = 0; round < updateAnimationRoundLimit && left > 0; round += 1) {
    const previousPosition = position;
    position = Math.fround(previousPosition + clip.channelRate * left);
    const hitList = hitListOfRound(clip.notifies, previousPosition, position);
    const round = { previousPosition, storedPosition: position, hitList, wrapCarriedLeft: null as number | null };
    rounds.push(round);
    for (const notifyIndex of hitList) {
      const notify = clip.notifies[notifyIndex]!;
      left = Math.fround((position - notify.normalizedTime) * left / (position - previousPosition));
      position = notify.normalizedTime;
      fired.push({ eventOrdinal: notify.eventOrdinal, normalizedTime: notify.normalizedTime, completedLoops });
    }
    if (position < clip.lastPosition) break;
    if (!clip.looping) return { position: clip.lastPosition, completedLoops, rounds, fired, reachedLastPosition: true };
    if (position < 1) break;
    left = Math.fround((position - 1) * left / (position - previousPosition));
    round.wrapCarriedLeft = left;
    position = 0;
    completedLoops += 1;
  }
  return { position, completedLoops, rounds, fired, reachedLastPosition: false };
}
