import type { Scene } from "@babylonjs/core/scene";
import type { NativeMaterial } from "../../materials/ue2/babylon/material";
import { sceneTexModifierStates } from "../../materials/ue2/babylon/sceneTexModifierStates";
import { evaluateMaterialFrame } from "../../materials/ue2/model/materialFrame";
import { programNode, type MaterialProgram } from "../../materials/ue2/model/materialProgram";
import { readEnumName } from "../../materials/ue2/model/materialFieldValues";
import type { CompiledMaterialStagePlan } from "../../materials/ue2/model/stagePlan";
import { levelInfoTimeSeconds, sceneLevelClockFor } from "../../scene/world/sceneLevelClock";

export const actorMaterialLevelClockUnprovidedReason = "actor-material-level-clock-unprovided";
export const actorMaterialFrameChainRealTimeReason = "actor-material-frame-chain-real-time-unported";
export const actorMaterialJitterRandomSequenceReason = "actor-material-jitter-crt-rand-sequence-unmatched";

export const actorMaterialFrameChainRealTimeDetail = "RM-48 actor-material-clock-rm48 132ac70d (manifest 98c25219, rm48.json f981f168): native UTexture.AnimNext "
  + "selects a timed frame from the viewport real QPC seconds as float64 sampled once per viewport lock, and a pending PrimeCount on the shared texture can "
  + "select a different first frame. The material library selects frames from the level seconds the world materials use and models no PrimeCount, so this "
  + "slot differs from native under a level pause and while a chain primes.";

export interface ActorMaterialFrameInspection {
  readonly driven: boolean;
  readonly timeDrivenNodes: readonly string[];
  readonly frameChainNodes: readonly string[];
  readonly reasons: readonly string[];
  readonly detail: string | null;
}

export interface ActorSlotMaterialFrame {
  readonly inspection: ActorMaterialFrameInspection;
  readonly bindRenderedFrame: (() => void) | null;
}

export interface ActorSlotFrameSource {
  readonly program: MaterialProgram;
  readonly plan: CompiledMaterialStagePlan;
  readonly nativeMaterial: NativeMaterial;
}

interface ActorMaterialTimeDrivenNodes {
  readonly timeDrivenNodes: readonly string[];
  readonly frameChainNodes: readonly string[];
  readonly jitterNodes: readonly string[];
}

const levelTimeModifierClasses = new Set(["Engine.TexPanner", "Engine.TexRotator", "Engine.TexOscillator", "Engine.TexOscillatorTriggered"]);
const oscillatorClasses = new Set(["Engine.TexOscillator", "Engine.TexOscillatorTriggered"]);
const jitterOscillationType = "OT_Jitter";

export function actorMaterialTimeDrivenNodes(program: MaterialProgram, plan: CompiledMaterialStagePlan): ActorMaterialTimeDrivenNodes | null {
  const timeDrivenNodes = new Set<string>(), frameChainNodes = new Set<string>(), jitterNodes = new Set<string>();
  for (const sampler of plan.samplers) {
    for (const modifier of sampler.textureCoordinateModifiers) {
      const node = programNode(program, modifier);
      if (levelTimeModifierClasses.has(node.class)) timeDrivenNodes.add(modifier);
      if (oscillatorClasses.has(node.class) && ["U", "V"].some(axis => readEnumName(node, `${axis}OscillationType`) === jitterOscillationType)) jitterNodes.add(modifier);
    }
    if (sampler.frameNodes.length > 1) { timeDrivenNodes.add(sampler.textureNode); frameChainNodes.add(sampler.textureNode); }
  }
  for (const source of plan.colourSources) if (source.kind === "fade-colour") timeDrivenNodes.add(source.node);
  if (timeDrivenNodes.size === 0) return null;
  return { timeDrivenNodes: [...timeDrivenNodes], frameChainNodes: [...frameChainNodes], jitterNodes: [...jitterNodes] };
}

function drivenReasons(nodes: ActorMaterialTimeDrivenNodes): string[] {
  return [...(nodes.frameChainNodes.length > 0 ? [actorMaterialFrameChainRealTimeReason] : []), ...(nodes.jitterNodes.length > 0 ? [actorMaterialJitterRandomSequenceReason] : [])];
}

export function driveActorSlotMaterialFrame(scene: Scene, slot: ActorSlotFrameSource): ActorSlotMaterialFrame | null {
  const nodes = actorMaterialTimeDrivenNodes(slot.program, slot.plan);
  if (nodes === null) return null;
  const { timeDrivenNodes, frameChainNodes } = nodes;
  const levelClock = sceneLevelClockFor(scene);
  if (levelClock === null) {
    return { inspection: { driven: false, timeDrivenNodes, frameChainNodes, reasons: [actorMaterialLevelClockUnprovidedReason], detail: null }, bindRenderedFrame: null };
  }
  const texModifierStates = sceneTexModifierStates(scene);
  return {
    inspection: { driven: true, timeDrivenNodes, frameChainNodes, reasons: drivenReasons(nodes), detail: frameChainNodes.length > 0 ? actorMaterialFrameChainRealTimeDetail : null },
    bindRenderedFrame: () => {
      const evaluated = evaluateMaterialFrame(slot.program, slot.plan, levelInfoTimeSeconds(levelClock), texModifierStates);
      if (evaluated.status === "unported") throw new Error(`Actor slot material ${slot.plan.root}: ${evaluated.reason} appeared after creation.`);
      slot.nativeMaterial.bindFrame(evaluated);
    },
  };
}
