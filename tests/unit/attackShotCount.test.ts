import { describe, expect, it } from "vitest";
import type { ActorClipEvent } from "../../src/assets/native/actorClipEvents";
import {
  attackNotifiesByClip, attackShotCountOfClip, attackShotCountWithoutAnimationObject, attackShotNotifyType,
} from "../../src/assets/native/nativeClipNotifies";
import { attackRateAr1 } from "../fixtures/attackRateAr1Fixture";

function clipNotify(clip: string, type: string, normalizedTime: number, ordinal: number): ActorClipEvent {
  return { ordinal, animationSet: "LineageAnimations.MFighter", clip, normalizedTime, timeSeconds: normalizedTime * 46 / 30, type,
    notifyObject: `${type}_${ordinal}`, notifyFunction: "", sound: null, properties: {}, sourceFrames: 46, sourceRate: 30, timingBasis: "normalized" };
}

function capturedClipsWithServedNotifies() {
  return attackRateAr1.attacks.map((attack, attackIndex) => ({ name: `${attack.clip}#${attackIndex}`, attack,
    events: [clipNotify(attack.clip, "AnimNotify_AttackVoice", .1, 0),
      ...attack.attackShotNotifyFrames.map((frame, shot) => clipNotify(attack.clip, attackShotNotifyType, frame, shot + 1))] }));
}

describe("GetAtkShotNum from the drawn clip's served AttackShot notifies (AR-1 q3)", () => {
  it("counts only the clip's AttackShot notifies, giving each captured attack's +0x640: sword 1, dual swords 2, bow 1", () => {
    const clips = capturedClipsWithServedNotifies();
    expect(clips).toHaveLength(9);
    for (const { name, attack } of clips) expect(attackShotCountOfClip(clips, name)).toBe(attack.atkShotNum640);
    const { sword, "dual swords": dualSwords, bow } = attackRateAr1.attackShotCountsByClip;
    for (const { clips: countsByClip } of [sword, dualSwords, bow]) {
      for (const [clip, count] of Object.entries(countsByClip)) {
        const captured = clips.find(candidate => candidate.attack.clip === clip);
        if (captured) expect(attackShotCountOfClip(clips, captured.name)).toBe(count);
      }
    }
    expect(Object.values(sword.clips)).toEqual([1, 1, 1]);
    expect(Object.values(dualSwords.clips)).toEqual([2, 2]);
    expect(Object.values(bow.clips)).toEqual([1]);
  });

  it("gives -1 without a loaded mesh or animation object for the clip and 0 for a listed clip without an AttackShot notify", () => {
    const voiceOnly = [{ name: "Atk01_Hand_MFighter", events: [clipNotify("Atk01_Hand_MFighter", "AnimNotify_AttackVoice", .2, 0)] }];
    expect(attackShotCountWithoutAnimationObject).toBe(-1);
    expect(attackShotCountOfClip(null, "Atk01_1HS_MFighter")).toBe(-1);
    expect(attackShotCountOfClip(voiceOnly, "Atk01_1HS_MFighter")).toBe(-1);
    expect(attackShotCountOfClip(voiceOnly, "Atk01_Hand_MFighter")).toBe(0);
  });

  it("numbers the shot cues of a clip against the same count GetAtkShotNum returns", () => {
    const clips = capturedClipsWithServedNotifies();
    const dual = clips.find(clip => clip.attack.atkShotNum640 === 2)!;
    const shotCues = attackNotifiesByClip(dual.events).get(dual.attack.clip)!.flatMap(notify => notify.shot === null ? [] : [notify.shot]);
    expect(shotCues).toEqual([{ index: 1, count: 2 }, { index: 2, count: 2 }]);
    expect(shotCues.every(shot => shot.count === attackShotCountOfClip(clips, dual.name))).toBe(true);
  });
});
