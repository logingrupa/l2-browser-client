import { actorAmbientLight } from "./meshLightingTerms";
import type { BgraBytes, RgbaBytes } from "./nativeColourBytes";
import type { ActorAmbientResult } from "./nativeEnvironmentColours";

export type SkinnedActorAmbientBranch = "hourly-actor-ambient" | "render-data-ambient";

export type SkinnedActorAmbient =
  | { readonly status: "resolved"; readonly branch: SkinnedActorAmbientBranch; readonly colour: RgbaBytes }
  | { readonly status: "unresolved"; readonly reason: string };

export function skinnedActorAmbient(sunAffect: boolean, hourlyActorAmbient: ActorAmbientResult, cachedAmbient: BgraBytes): SkinnedActorAmbient {
  if (sunAffect) {
    if (hourlyActorAmbient.status !== "resolved") return hourlyActorAmbient;
    return { status: "resolved", branch: "hourly-actor-ambient", colour: actorAmbientLight(hourlyActorAmbient.value) };
  }
  return { status: "resolved", branch: "render-data-ambient", colour: [cachedAmbient[2], cachedAmbient[1], cachedAmbient[0], cachedAmbient[3]] };
}
