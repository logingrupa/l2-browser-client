import type { NativeClipPreviewHub } from "../assets/native/nativeClipPreview";
import { readNativeAnimationFamilyClips, type NativeAnimationFamilyClips } from "../assets/native/nativeAnimationFamilyClips";
import { resolveEquippedWeaponAnimType } from "../assets/native/nativeWeaponAnimType";
import type { ServedSkillCastTables } from "../assets/native/servedSkillCastTables";
import { selectSkillAnimation, type SkillAnimationSelection } from "../assets/native/skillAnimationSelection";
import type { AssetPackage } from "../assets/package/readAssetPackage";
import type { SkillCastEvent } from "../effects/skillCastPresentation";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity } from "../world/worldTypes";

export interface SkillCastAnimationContext {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly casterId: string;
  readonly casterPackage: AssetPackage;
  readonly casterEquipment: () => WorldEntity["equipment"];
  readonly tables: Pick<ServedSkillCastTables, "animationTokenOfSkill" | "handnessOfItem">;
  readonly clips: Pick<NativeClipPreviewHub, "play">;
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

export function wireSkillCastAnimation(context: SkillCastAnimationContext): SkillCastAnimationWiring {
  let casts = 0, played = 0, released = false;
  let latest: Omit<SkillCastAnimationInspection, "casts" | "played"> = { skill: null, token: null, selection: null };
  let families: NativeAnimationFamilyClips | string | null = null;
  const casterFamilies = (): NativeAnimationFamilyClips | string => {
    if (families === null) {
      try { families = readNativeAnimationFamilyClips(context.casterPackage); } catch (failure) { families = `skill-anim-families-unavailable:${failureText(failure)}`; }
    }
    return families;
  };
  const selectionOf = async (event: SkillCastEvent): Promise<{ token: string | null; selection: SkillAnimationSelection }> => {
    const [token, weaponType] = await Promise.all([context.tables.animationTokenOfSkill(event.skillId, event.level),
      resolveEquippedWeaponAnimType(context.casterEquipment(), context.tables.handnessOfItem)]);
    if (token.status === "unresolved") return { token: null, selection: { status: "gap", reason: token.reason } };
    const loadedFamilies = casterFamilies();
    if (typeof loadedFamilies === "string") return { token: token.token, selection: { status: "gap", reason: loadedFamilies } };
    return { token: token.token, selection: selectSkillAnimation(token.token, weaponType, loadedFamilies) };
  };
  const present = (event: SkillCastEvent) => {
    const cast = ++casts, skill = `${event.skillId}:${event.level}`;
    latest = { skill, token: null, selection: null };
    void selectionOf(event).catch((failure: unknown) => ({ token: null, selection: { status: "gap" as const, reason: `skill-anim-read-failed:${failureText(failure)}` } }))
      .then(({ token, selection }) => {
        if (released || cast !== casts) return;
        if (selection.status === "selected") {
          const refusal = context.clips.play(event.casterId, selection.clip);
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
