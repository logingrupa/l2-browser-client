import type { CelestialActorTickResult } from "../../environment/model/celestialActorTick";
import {
  celestialBillboard, type CelestialBillboard, type CelestialBillboardEnvironment, type CelestialBillboardInput, type CelestialCameraAxes,
} from "../../environment/model/celestialBillboard";
import type { NativeEnvironmentBlend } from "../../environment/model/nativeEnvironmentManager";
import type { NativeEnvironmentTables } from "../../environment/model/nativeEnvironmentTypeTables";
import type { Vector3 } from "../../shared/math/vector3";
import { actorSlotQueueRank } from "./bspVisibility/core/skyLevelVisibilityFrame";
import type { NativeSceneMatrices } from "./bspVisibility/core/nativeViewFrustum";
import type { NativeCelestialActor } from "./nativeCelestialActors";

export type CelestialBillboardGate = "drawn" | "hidden" | "leaf-not-admitted" | "draw-scale-unresolved" | "hour-or-environment-type";

export interface CelestialBillboardReading {
  readonly actor: NativeCelestialActor;
  readonly tick: CelestialActorTickResult;
  readonly leaf: number;
  readonly gate: CelestialBillboardGate;
  readonly billboard: CelestialBillboard | null;
  readonly queueRank: number | null;
  readonly reasons: readonly string[];
}

export interface CelestialBillboardFrameInput {
  readonly actors: readonly NativeCelestialActor[];
  readonly ticks: readonly CelestialActorTickResult[];
  readonly environment: CelestialBillboardEnvironment;
  readonly tables: NativeEnvironmentTables;
  readonly blend: NativeEnvironmentBlend;
  readonly axes: CelestialCameraAxes;
  readonly admittedLeaves: Int32Array;
  readonly actorSlotRunIndex: number;
  readonly leafOfPoint: (point: Vector3) => number;
}

export const celestialBillboardOrderBasis = "level order within one admitted leaf (DB-30 sameLeafOrder, assuming the stock actor array order survives enumeration); "
  + "leaves in sky walk order, an assumption across distinct leaves";

export function celestialCameraAxesOfScene({ worldToCamera }: NativeSceneMatrices): CelestialCameraAxes {
  return { sceneRight: { x: worldToCamera[0]!, y: worldToCamera[4]!, z: worldToCamera[8]! }, sceneUp: { x: worldToCamera[1]!, y: worldToCamera[5]!, z: worldToCamera[9]! } };
}

function billboardInput(actor: NativeCelestialActor, tick: CelestialActorTickResult, drawScale: number,
  { environment, tables, blend }: CelestialBillboardFrameInput): CelestialBillboardInput {
  const billboardActor = { actorLocation: tick.actorLocation, drawScale, drawScale3D: actor.drawScale3D, sizingTextureUSize: actor.sizingTextureUSize, hidden: actor.hidden };
  if (actor.body === "sun") return { body: "sun", actor: billboardActor, environment, tables, blend };
  if (actor.environmentType === null) throw new Error(`${actor.object} is a moon without an EnvType.`);
  return { body: "moon", actor: { ...billboardActor, environmentType: actor.environmentType }, environment };
}

function unrankedReading(input: CelestialBillboardFrameInput, actor: NativeCelestialActor, tick: CelestialActorTickResult, leafPositions: ReadonlyMap<number, number>):
  Omit<CelestialBillboardReading, "queueRank"> {
  const leaf = input.leafOfPoint(tick.actorLocation);
  const reading = (gate: CelestialBillboardGate, billboard: CelestialBillboard | null = null, reasons: readonly string[] = []) =>
    ({ actor, tick, leaf, gate, billboard, reasons });
  if (actor.hidden) return reading("hidden");
  if (!leafPositions.has(leaf)) return reading("leaf-not-admitted");
  if (tick.drawScale.status === "unresolved") return reading("draw-scale-unresolved", null, [tick.drawScale.reason]);
  const billboard = celestialBillboard(billboardInput(actor, tick, tick.drawScale.value, input), input.axes);
  return billboard === null ? reading("hour-or-environment-type") : reading("drawn", billboard);
}

export function celestialBillboardFrame(input: CelestialBillboardFrameInput): readonly CelestialBillboardReading[] {
  if (input.ticks.length !== input.actors.length) throw new Error(`${input.ticks.length} celestial ticks for ${input.actors.length} actors.`);
  const leafPositions = new Map(Array.from(input.admittedLeaves, (leaf, position) => [leaf, position] as const));
  const readings = input.actors.map((actor, index) => unrankedReading(input, actor, input.ticks[index]!, leafPositions));
  const drawOrder = readings.filter(reading => reading.gate === "drawn")
    .sort((first, second) => leafPositions.get(first.leaf)! - leafPositions.get(second.leaf)! || first.actor.levelActorIndex - second.actor.levelActorIndex);
  return readings.map(reading => {
    const position = drawOrder.indexOf(reading);
    return { ...reading, queueRank: position === -1 ? null : actorSlotQueueRank(input, position) };
  });
}
