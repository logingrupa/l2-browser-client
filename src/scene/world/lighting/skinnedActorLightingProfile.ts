import type { NativePlane } from "../../../environment/model/nativePlane";
import type { NativeBox } from "../bspVisibility/core/boxLeaves";

export interface SkeletalWorldRenderPrimitive {
  readonly sphere: NativePlane;
  readonly box: NativeBox;
}

export interface SkinnedActorLightingProfile {
  readonly maxLights: number;
  readonly ambientGlow: number;
  readonly unlit: boolean;
  readonly useDynamicLights: boolean;
  readonly unlitCheck: boolean;
  readonly culledSunlight: boolean;
  readonly specialLit: boolean;
  readonly useLightingFromBase: boolean;
  readonly skeletalBounds: () => readonly SkeletalWorldRenderPrimitive[];
}

export type StagedSkinnedActorLightingFields = Partial<SkinnedActorLightingProfile>;

export const actorLightingProfileFieldsUnstagedReason = "actor-lighting-profile-fields-unstaged";

export type SkinnedActorLightingProfileResult =
  | { readonly status: "resolved"; readonly profile: SkinnedActorLightingProfile }
  | { readonly status: "unstaged"; readonly reason: typeof actorLightingProfileFieldsUnstagedReason; readonly fields: readonly (keyof SkinnedActorLightingProfile)[] };

const profileFields: readonly (keyof SkinnedActorLightingProfile)[] = ["maxLights", "ambientGlow", "unlit", "useDynamicLights", "unlitCheck", "culledSunlight",
  "specialLit", "useLightingFromBase", "skeletalBounds"];
const byteMaximum = 255;

function requireByte(value: number | undefined, field: string): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 0 || value > byteMaximum)) throw new Error(`Staged actor ${field} ${value} is not a byte.`);
}

export function resolveSkinnedActorLightingProfile(staged: StagedSkinnedActorLightingFields): SkinnedActorLightingProfileResult {
  requireByte(staged.maxLights, "MaxLights");
  requireByte(staged.ambientGlow, "AmbientGlow");
  const fields = profileFields.filter(field => staged[field] === undefined);
  if (fields.length > 0) return { status: "unstaged", reason: actorLightingProfileFieldsUnstagedReason, fields };
  return { status: "resolved", profile: staged as SkinnedActorLightingProfile };
}
