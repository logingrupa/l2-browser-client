import { vi } from "vitest";
import type { ActorClipListing, ActorClipPlayRequest, ClipPreviewHandBack } from "../../../src/animation/actorClipPlayback";
import type { NativeActorClock } from "../../../src/assets/native/NativeActor";
import { nativeActorClockOf } from "./nativeActorClockFixture";
import { wireSkillCastAnimation, type SkillCastAnimationContext } from "../../../src/animation/skillCastAnimationWiring";
import type { SkillAnimationTokenRead, SkillMagicTypeRead } from "../../../src/assets/native/skillgrpCastColumns";
import type { WeaponHandnessRead } from "../../../src/assets/native/weapongrpHandness";
import type { WorldEntity, WorldEvent } from "../../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies } from "./nativeAnimationFamiliesFixture";
import { servedPowerStrikeMagicType, servedSpecialAttackClip } from "./servedSpecialAttackClipFixture";
import { sandboxCasterContext, servedSkillWithoutHitOffsetAgent } from "./skillCastCasterFixture";

export const localPlayerId = "local-player";
const servedItem7826Handness: WeaponHandnessRead = { status: "listed", record: { tag: 0, handness: 1, addBone: 0 } };
export const untargetedPowerStrikeCast: WorldEvent = { type: "skill-cast", casterId: localPlayerId, skillId: 3, level: 1, hitTimeMilliseconds: 1080 };
export const powerStrikeCast: WorldEvent = { ...untargetedPowerStrikeCast, targetId: "native-musveren" };
export const casterListing: ActorClipListing = { clips: [servedSpecialAttackClip(), { name: "Wait_1HS_MFighter", durationSeconds: 1, events: [] }], eventsWithoutClip: [] };
export const frameSeconds = 1 / 60;

function listedDurationSeconds(clip: string): number {
  const listed = casterListing.clips.find(candidate => candidate.name === clip);
  if (listed === undefined) throw new Error(`The caster listing fixture has no clip ${clip}.`);
  return listed.durationSeconds;
}

export async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

export function deferredToken() {
  let resolve: (read: SkillAnimationTokenRead) => void = () => undefined;
  const promise = new Promise<SkillAnimationTokenRead>(settleToken => { resolve = settleToken; });
  return { promise, resolve };
}

export function servedTables(magicType: SkillMagicTypeRead = { status: "resolved", magicType: servedPowerStrikeMagicType }): SkillCastAnimationContext["tables"] {
  return { animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token: "S" }), magicTypeOfSkill: () => Promise.resolve(magicType),
    hitOffsetAgentOfSkill: servedSkillWithoutHitOffsetAgent,
    handnessOfItem: () => Promise.resolve(servedItem7826Handness) };
}

export function wireWith(equipment: WorldEntity["equipment"], token = "S", patch: Partial<SkillCastAnimationContext> = {}) {
  const listeners: ((event: WorldEvent) => void)[] = [];
  const play = vi.fn((_entityId: string, _clip: string, _request?: ActorClipPlayRequest): string | null => null);
  const endClipPreview = vi.fn((_entityId: string, _handBack: ClipPreviewHandBack) => undefined);
  let clock: NativeActorClock | null = null;
  const wiring = wireSkillCastAnimation({
    casterId: localPlayerId,
    casterPackage: packageWithAnimationFamilies(animationFamiliesDocument()),
    casterEquipment: () => equipment,
    tables: { ...servedTables(), animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token }) },
    clips: { play, actorClipListing: () => casterListing, previewClock: () => clock, endClipPreview },
    ...sandboxCasterContext(),
    ...patch,
  });
  const unfollowSkillCasts = wiring.followSkillCasts({ subscribe: listener => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } });
  const stages = () => {
    const schedule = wiring.inspection().schedule;
    return schedule?.status === "scheduled" ? schedule.transitions : [];
  };
  const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
  const playClipFrame = (elapsedSeconds: number, castStepSeconds: number) => {
    clock = nativeActorClockOf("SpAtk01_1HS_MFighter", elapsedSeconds, listedDurationSeconds("SpAtk01_1HS_MFighter")); wiring.update(castStepSeconds);
  };
  const showClip = (elapsedSeconds: number, clip = "SpAtk01_1HS_MFighter") => { clock = nativeActorClockOf(clip, elapsedSeconds, listedDurationSeconds(clip)); wiring.update(0); };
  const passLastAniDues = () => {
    const schedule = wiring.inspection().schedule;
    if (schedule?.status !== "scheduled") throw new Error("no scheduled cast");
    wiring.update(schedule.aniDuesSeconds.at(-1)! + frameSeconds);
  };
  return { wiring, play, endClipPreview, emit, listeners, unfollowSkillCasts, stages, showClip, playClipFrame, passLastAniDues };
}
