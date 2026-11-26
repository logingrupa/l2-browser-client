import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "./skinnedActorLightingConstants";

interface BindableWorldLight {
  readonly kind: number;
}

type SkinnedActorLightSource = "world" | "pawn";

interface SkinnedActorLightSubmission<WorldLight, PawnLight> {
  readonly source: SkinnedActorLightSource;
  readonly listIndex: number;
  readonly slot: number;
  readonly light: WorldLight | PawnLight;
}

const { bindableLightKinds, direct3dSlotCount } = SKINNED_ACTOR_LIGHTING_CONSTANTS;
const bindableKinds: ReadonlySet<number> = new Set(bindableLightKinds.value);

export function skinnedActorLightSubmissions<WorldLight extends BindableWorldLight, PawnLight>(worldLights: readonly WorldLight[], maxLights: number,
  pawnLights: readonly (PawnLight | null)[]): SkinnedActorLightSubmission<WorldLight, PawnLight>[] {
  const submissions: SkinnedActorLightSubmission<WorldLight, PawnLight>[] = [];
  let slot = 0;
  for (const [listIndex, light] of worldLights.entries()) {
    if (slot >= maxLights) break;
    if (!bindableKinds.has(light.kind)) continue;
    submissions.push({ source: "world", listIndex, slot, light });
    slot += 1;
  }
  for (const [listIndex, light] of pawnLights.entries()) {
    if (light === null) continue;
    submissions.push({ source: "pawn", listIndex, slot, light });
    slot += 1;
  }
  return submissions;
}

export function direct3dAcceptedSubmissions<Submission extends { readonly slot: number }>(submissions: readonly Submission[]): Submission[] {
  return submissions.filter(submission => submission.slot < direct3dSlotCount.value);
}
