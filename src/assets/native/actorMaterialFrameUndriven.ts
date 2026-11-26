import { readEnumName } from "../../materials/ue2/model/materialFieldValues";
import { programNode, type MaterialProgram } from "../../materials/ue2/model/materialProgram";
import type { CompiledMaterialStagePlan } from "../../materials/ue2/model/stagePlan";

export const actorMaterialFrameUndrivenReason = "actor-material-frame-undriven";

export const actorMaterialFrameSharedStateDetail = "RM-48 actor-material-clock-rm48 132ac70d (manifest 98c25219, rm48.json f981f168): native actor materials read the "
  + "world clocks, TexModifier.GetMatrix the float32 LevelInfo.TimeSeconds that a level pause holds and UTexture.AnimNext the viewport real QPC seconds as float64, "
  + "with no per-actor clock or phase, and keep TexOscillator jitter state, TexOscillatorTriggered trigger state and the animated-frame PrimeCount on the shared "
  + "material object, which jitter and triggered nodes retain across skipped evaluations. These slot materials are per actor with their own session seed, so they "
  + "differ from native wherever a jitter, triggered or PrimeCount node is involved. Not driven until RM-48 is ported.";

export interface ActorMaterialFrameUndriven {
  readonly reason: typeof actorMaterialFrameUndrivenReason;
  readonly timeDrivenNodes: readonly string[];
  readonly sharedStateNodes: readonly string[];
  readonly detail: typeof actorMaterialFrameSharedStateDetail;
}

const levelTimeModifierClasses = new Set(["Engine.TexPanner", "Engine.TexRotator", "Engine.TexOscillator", "Engine.TexOscillatorTriggered"]);
const oscillatorClasses = new Set(["Engine.TexOscillator", "Engine.TexOscillatorTriggered"]);
const triggeredOscillatorClass = "Engine.TexOscillatorTriggered";
const jitterOscillationType = "OT_Jitter";

function keepsSharedMaterialState(program: MaterialProgram, nodeId: string): boolean {
  const node = programNode(program, nodeId);
  if (node.class === triggeredOscillatorClass) return true;
  return oscillatorClasses.has(node.class)
    && (readEnumName(node, "UOscillationType") === jitterOscillationType || readEnumName(node, "VOscillationType") === jitterOscillationType);
}

export function actorMaterialFrameUndriven(program: MaterialProgram, plan: CompiledMaterialStagePlan): ActorMaterialFrameUndriven | null {
  const timeDrivenNodes = new Set<string>(), sharedStateNodes = new Set<string>();
  for (const sampler of plan.samplers) {
    for (const modifier of sampler.textureCoordinateModifiers) {
      if (!levelTimeModifierClasses.has(programNode(program, modifier).class)) continue;
      timeDrivenNodes.add(modifier);
      if (keepsSharedMaterialState(program, modifier)) sharedStateNodes.add(modifier);
    }
    if (sampler.frameNodes.length > 1) { timeDrivenNodes.add(sampler.textureNode); sharedStateNodes.add(sampler.textureNode); }
  }
  for (const source of plan.colourSources) if (source.kind === "fade-colour") timeDrivenNodes.add(source.node);
  if (timeDrivenNodes.size === 0) return null;
  return { reason: actorMaterialFrameUndrivenReason, timeDrivenNodes: [...timeDrivenNodes], sharedStateNodes: [...sharedStateNodes],
    detail: actorMaterialFrameSharedStateDetail };
}
