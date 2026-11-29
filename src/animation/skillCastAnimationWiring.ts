import type { ServedNativeTableReader } from "../assets/native/fetchServedNativeTable";
import type { NativeAnimationFamilyClips } from "../assets/native/nativeAnimationFamilyClips";
import { resolveEquippedWeaponAnimType } from "../assets/native/nativeWeaponAnimType";
import { selectSkillAnimation, type SkillAnimationSelection } from "../assets/native/skillAnimationSelection";
import { createSkillgrpAnimationTokenOfSkill } from "../assets/native/skillgrpAnimationTokens";
import type { SkillgrpColumnOfSkill } from "../assets/native/skillgrpSkillColumns";
import { createWeapongrpHandnessOfItem, type WeaponHandnessOfItem } from "../assets/native/weapongrpHandness";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity, WorldEvent } from "../world/worldTypes";

type SkillCastEvent = Extract<WorldEvent, { readonly type: "skill-cast" }>;
type PlayRefusalReasonOrNullWhenPlaying = string | null;

export interface SkillCastAnimationSources {
  readonly animationTokenOfSkill: SkillgrpColumnOfSkill<string>;
  readonly handnessOfItem: WeaponHandnessOfItem;
}

export interface SkillCastAnimationContext extends SkillCastAnimationSources {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly casterId: string;
  readonly readCasterFamilies: () => NativeAnimationFamilyClips;
  readonly casterEquipment: () => WorldEntity["equipment"];
  readonly playClip: (entityId: string, clip: string) => PlayRefusalReasonOrNullWhenPlaying;
}

export interface SkillCastAnimationInspection {
  readonly casts: number;
  readonly played: number;
  readonly skill: string | null;
  readonly token: string | null;
  readonly selection: SkillAnimationSelection | null;
}

export interface SkillCastAnimationWiring {
  inspection(): SkillCastAnimationInspection;
  release(): void;
}

function failureText(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

export function servedSkillCastAnimationSources(readTable: ServedNativeTableReader, signal: AbortSignal): SkillCastAnimationSources {
  return { animationTokenOfSkill: createSkillgrpAnimationTokenOfSkill(readTable, signal), handnessOfItem: createWeapongrpHandnessOfItem(readTable, signal) };
}

export function wireSkillCastAnimation(context: SkillCastAnimationContext): SkillCastAnimationWiring {
  let casts = 0, played = 0, released = false;
  let latest: Omit<SkillCastAnimationInspection, "casts" | "played"> = { skill: null, token: null, selection: null };
  let families: NativeAnimationFamilyClips | string | null = null;
  const casterFamilies = (): NativeAnimationFamilyClips | string => {
    if (families === null) {
      try { families = context.readCasterFamilies(); } catch (failure) { families = `skill-anim-families-unavailable:${failureText(failure)}`; }
    }
    return families;
  };
  const selectionOf = async (event: SkillCastEvent): Promise<{ token: string | null; selection: SkillAnimationSelection }> => {
    const [token, weaponType] = await Promise.all([context.animationTokenOfSkill(event.skillId, event.level),
      resolveEquippedWeaponAnimType(context.casterEquipment(), context.handnessOfItem)]);
    if (token.status === "unresolved") return { token: null, selection: { status: "gap", reason: token.reason } };
    const loadedFamilies = casterFamilies();
    if (typeof loadedFamilies === "string") return { token: token.value, selection: { status: "gap", reason: loadedFamilies } };
    return { token: token.value, selection: selectSkillAnimation(token.value, weaponType, loadedFamilies) };
  };
  const present = (event: SkillCastEvent) => {
    const cast = ++casts, skill = `${event.skillId}:${event.level}`;
    latest = { skill, token: null, selection: null };
    void selectionOf(event).catch((failure: unknown) => ({ token: null, selection: { status: "gap" as const, reason: `skill-anim-read-failed:${failureText(failure)}` } }))
      .then(({ token, selection }) => {
        if (released || cast !== casts) return;
        if (selection.status === "selected") {
          const refusal = context.playClip(event.casterId, selection.clip);
          if (refusal !== null) { latest = { skill, token, selection: { status: "gap", reason: `skill-anim-play-refused:${refusal}` } }; return; }
          played += 1;
        }
        latest = { skill, token, selection };
      });
  };
  const unsubscribe = context.adapter.subscribe(event => {
    if (!released && event.type === "skill-cast" && event.casterId === context.casterId) present(event);
  });
  return {
    inspection: () => ({ casts, played, ...latest }),
    release() { if (released) return; released = true; unsubscribe(); },
  };
}
