import { wireSkillCastAnimation, type SkillCastAnimationContext, type SkillCastAnimationWiring } from "../animation/skillCastAnimationWiring";
import { skillCatalogKey } from "../assets/native/nativeCatalogIndex";
import type { SkillCastInspection, SkillCastPresentation } from "../effects/skillCastPresentation";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";

export type SkillCastPresentationOutcome =
  | { readonly status: "presented"; readonly key: string; readonly inspection: SkillCastInspection }
  | { readonly status: "failed"; readonly key: string; readonly failure: unknown }
  | { readonly status: "unavailable"; readonly key: string; readonly reason: string };

export interface SkillCastPresentations {
  subscribe(listener: (outcome: SkillCastPresentationOutcome) => void): () => void;
  release(): void;
}

export interface SkillCastWiringContext extends SkillCastAnimationContext {
  readonly presentation: Pick<SkillCastPresentation, "present"> | null;
  readonly presentationFailure: string | null;
}

export interface SkillCastWiring {
  readonly presentations: SkillCastPresentations;
  readonly animation: SkillCastAnimationWiring;
  release(): void;
}

export function presentSkillCasts(adapter: Pick<GameWorldAdapter, "subscribe">, presentation: SkillCastWiringContext["presentation"],
  presentationFailure: string | null): SkillCastPresentations {
  const listeners = new Set<(outcome: SkillCastPresentationOutcome) => void>();
  let latestCast = 0, released = false;
  const publish = (cast: number, outcome: SkillCastPresentationOutcome) => {
    if (released || cast !== latestCast) return;
    for (const listener of [...listeners]) listener(outcome);
  };
  const unsubscribe = adapter.subscribe(event => {
    if (released || event.type !== "skill-cast") return;
    const cast = ++latestCast, key = skillCatalogKey(event.skillId, event.level);
    if (!presentation) { publish(cast, { status: "unavailable", key, reason: presentationFailure ?? "no skill cast presentation" }); return; }
    void presentation.present(event).then(inspection => publish(cast, { status: "presented", key, inspection }),
      (failure: unknown) => publish(cast, { status: "failed", key, failure }));
  });
  return {
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    release() { if (released) return; released = true; unsubscribe(); listeners.clear(); },
  };
}

export function wireSkillCast(context: SkillCastWiringContext): SkillCastWiring {
  const presentations = presentSkillCasts(context.adapter, context.presentation, context.presentationFailure);
  const animation = wireSkillCastAnimation(context);
  return {
    presentations,
    animation,
    release() { animation.release(); presentations.release(); },
  };
}
