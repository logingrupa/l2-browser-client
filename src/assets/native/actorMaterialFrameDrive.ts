import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import type { NativeMaterial } from "../../materials/ue2/babylon/material";
import { evaluateMaterialFrame } from "../../materials/ue2/model/materialFrame";
import { programNode, type MaterialProgram } from "../../materials/ue2/model/materialProgram";
import type { CompiledMaterialStagePlan } from "../../materials/ue2/model/stagePlan";
import { sceneLevelClockFor } from "../../scene/world/sceneLevelClock";
import { sharedActorMaterialJitterStream } from "./actorMaterialJitterStreams";

export const actorMaterialLevelClockUnprovidedReason = "actor-material-level-clock-unprovided";
export const actorMaterialFrameChainRealTimeReason = "actor-material-frame-chain-real-time-unported";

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
  release(): void;
}

export interface ActorSlotFrameSource {
  readonly programMaterialId: string;
  readonly program: MaterialProgram;
  readonly plan: CompiledMaterialStagePlan;
  readonly nativeMaterial: NativeMaterial;
  readonly meshes: readonly AbstractMesh[];
}

interface ActorMaterialTimeDrivenNodes {
  readonly timeDrivenNodes: readonly string[];
  readonly frameChainNodes: readonly string[];
}

const levelTimeModifierClasses = new Set(["Engine.TexPanner", "Engine.TexRotator", "Engine.TexOscillator", "Engine.TexOscillatorTriggered"]);

export function actorMaterialTimeDrivenNodes(program: MaterialProgram, plan: CompiledMaterialStagePlan): ActorMaterialTimeDrivenNodes | null {
  const timeDrivenNodes = new Set<string>(), frameChainNodes = new Set<string>();
  for (const sampler of plan.samplers) {
    for (const modifier of sampler.textureCoordinateModifiers) if (levelTimeModifierClasses.has(programNode(program, modifier).class)) timeDrivenNodes.add(modifier);
    if (sampler.frameNodes.length > 1) { timeDrivenNodes.add(sampler.textureNode); frameChainNodes.add(sampler.textureNode); }
  }
  for (const source of plan.colourSources) if (source.kind === "fade-colour") timeDrivenNodes.add(source.node);
  if (timeDrivenNodes.size === 0) return null;
  return { timeDrivenNodes: [...timeDrivenNodes], frameChainNodes: [...frameChainNodes] };
}

const withoutRenderObservers = () => {};

function drawnSlotMesh(mesh: AbstractMesh): Mesh {
  if (!(mesh instanceof Mesh)) throw new Error(`Actor slot mesh ${mesh.name} is not a drawn Mesh, so its material frame has no render observer.`);
  return mesh;
}

export function driveActorSlotMaterialFrame(scene: Scene, slot: ActorSlotFrameSource): ActorSlotMaterialFrame | null {
  const nodes = actorMaterialTimeDrivenNodes(slot.program, slot.plan);
  if (nodes === null) return null;
  const levelClock = sceneLevelClockFor(scene);
  if (levelClock === null) {
    return { inspection: { driven: false, ...nodes, reasons: [actorMaterialLevelClockUnprovidedReason], detail: null }, release: withoutRenderObservers };
  }
  const jitterStream = sharedActorMaterialJitterStream(scene, slot.programMaterialId);
  const bindRenderedFrame = () => {
    const evaluated = evaluateMaterialFrame(slot.program, slot.plan, levelClock.levelSeconds, jitterStream);
    if (evaluated.status === "unported") throw new Error(`Actor slot material ${slot.plan.root}: ${evaluated.reason} appeared after creation.`);
    slot.nativeMaterial.bindFrame(evaluated);
  };
  const renderObservers = slot.meshes.map(drawnSlotMesh).map((mesh): [Mesh, Observer<Mesh>] => [mesh, mesh.onBeforeRenderObservable.add(bindRenderedFrame)]);
  const selectsFrameChain = nodes.frameChainNodes.length > 0;
  return {
    inspection: { driven: true, ...nodes, reasons: selectsFrameChain ? [actorMaterialFrameChainRealTimeReason] : [],
      detail: selectsFrameChain ? actorMaterialFrameChainRealTimeDetail : null },
    release: () => { for (const [mesh, observer] of renderObservers) mesh.onBeforeRenderObservable.remove(observer); },
  };
}
