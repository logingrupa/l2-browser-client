import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { CELESTIAL_BILLBOARD_LAYOUT, type CelestialBillboardCorners } from "../../environment/model/celestialBillboard";
import { createNativeMaterial, type LoadedNativeMaterial, type NativeMaterial, type NativeMaterialUniforms } from "../../materials/ue2/babylon/material";
import { compileMaterialStagePlan } from "../../materials/ue2/model/stagePlan";
import {
  MOON_BILLBOARD_COLOUR_MODIFIER, MOON_BILLBOARD_FINAL_BLEND, SUN_BILLBOARD_FINAL_BLEND, wrapProgramInTransientColourModifier, wrapProgramInTransientFinalBlend,
} from "../../materials/ue2/model/transientFinalBlend";
import type { MaterialProgram } from "../../materials/ue2/model/materialProgram";
import { setSubMeshQueueRank } from "../../runtime/transparentRenderingOrder";
import type { Vector3 } from "../../shared/math/vector3";
import { sourcePositionToWorld } from "../../world/sourceFrame";
import { locateZone } from "./bspVisibility/core/locateZone";
import type { SkyLevelVisibilityModel } from "./bspVisibility/core/skyLevelVisibilityFrame";
import { celestialBillboardFrame, celestialBillboardOrderBasis, celestialCameraAxesOfScene, type CelestialBillboardReading } from "./celestialBillboardFrame";
import type { TileLightingZone } from "./lighting/tileLightingRecords";
import type { NativeCelestialActor, NativeCelestialRoster } from "./nativeCelestialActors";
import { joinNativeSkySurface } from "./nativeSkyLibraryMaterials";
import type { NativeSkyFrameState } from "./nativeSkyVisibility";
import { inspectSunLensFlarePasses, type SunLensFlarePassInspection } from "./sunLensFlareInspection";
import { tileSkyZoneSunLensFlareSlots, type SharedSkySunLensFlare } from "./sunLensFlareSlots";
import type { RunningWorldTimeOfDay, CelestialTickRoster } from "./worldTimeOfDay";

export interface NativeCelestialSources {
  readonly timeOfDay: RunningWorldTimeOfDay;
  readonly rootLevelZones: () => readonly TileLightingZone[] | null;
}

export interface NativeCelestialBillboardSettings {
  readonly scene: Scene;
  readonly root: TransformNode;
  readonly roster: NativeCelestialRoster;
  readonly sunLensFlare: SharedSkySunLensFlare;
  readonly skyLocation: Vector3;
  readonly model: SkyLevelVisibilityModel;
  readonly sources: NativeCelestialSources;
  readonly materialUniforms: (() => NativeMaterialUniforms) | null;
  readonly loadProgram: (materialId: string, signal: AbortSignal) => Promise<LoadedNativeMaterial>;
  readonly signal: AbortSignal;
}

export interface CelestialBillboardInspection {
  readonly actor: string;
  readonly body: NativeCelestialActor["body"];
  readonly skin: string;
  readonly environmentType: number | null;
  readonly materialStatus: "compiled" | "gap";
  readonly location: Vector3;
  readonly rotation: readonly [pitch: number, yaw: number, roll: number];
  readonly managerDirection: Vector3;
  readonly drawScale: number | null;
  readonly gate: CelestialBillboardReading["gate"] | "sky-not-drawn";
  readonly diffuseArgb: number | null;
  readonly colourModifierArgb: number | null;
  readonly sunColourSampleHour: number | null;
  readonly queueRank: number | null;
  readonly reasons: readonly string[];
}

export interface NativeCelestialInspection {
  readonly billboards: readonly CelestialBillboardInspection[];
  readonly orderBasis: string;
  readonly managerDirectionReasons: readonly string[];
  readonly sunLensFlare: readonly SunLensFlarePassInspection[];
}

export interface NativeCelestialBillboards {
  readonly meshes: readonly Mesh[];
  readonly actorSlotRankCount: number;
  step(state: NativeSkyFrameState | null): void;
  inspection(): NativeCelestialInspection;
  dispose(): void;
}

interface CelestialActorDraw {
  readonly actor: NativeCelestialActor;
  readonly mesh: Mesh;
  readonly native: NativeMaterial | null;
  readonly reasons: readonly string[];
}

export const celestialMaterialDiagnosticReason = "celestial-material-diagnostic";
export const celestialTileLocalTickUnstagedReason = "celestial-tile-local-tick-unstaged";
export const celestialSunVectorReachUnresolvedReason = "celestial-sun-vector-reach-unresolved";
const colourByteScale = 255;
const colourModifierNode = MOON_BILLBOARD_COLOUR_MODIFIER.value.wrapperNode;
const skyRenderingGroup = 0;

function wrappedCelestialProgram(actor: NativeCelestialActor, program: MaterialProgram): MaterialProgram {
  if (actor.body === "sun") return wrapProgramInTransientFinalBlend(program, SUN_BILLBOARD_FINAL_BLEND);
  return wrapProgramInTransientColourModifier(wrapProgramInTransientFinalBlend(program, MOON_BILLBOARD_FINAL_BLEND), MOON_BILLBOARD_COLOUR_MODIFIER);
}

async function celestialMaterial(settings: NativeCelestialBillboardSettings, actor: NativeCelestialActor): Promise<Pick<CelestialActorDraw, "native" | "reasons">> {
  const join = joinNativeSkySurface(settings.roster.materials, actor.drawnSkin);
  if (join.kind === "gap") return { native: null, reasons: join.reasons };
  const loaded = await settings.loadProgram(join.programMaterialId, settings.signal);
  settings.signal.throwIfAborted();
  const program = wrappedCelestialProgram(actor, loaded.program), plan = compileMaterialStagePlan(program);
  if (plan.status !== "compiled") return { native: null, reasons: [`${celestialMaterialDiagnosticReason}:${plan.reasons.join("|")}`] };
  const native = createNativeMaterial(settings.scene, { ...loaded, program, plan }, { lighting: "unlit", firstStageVertexDiffuse: true });
  const inspection = native.inspect();
  if (inspection.status !== "compiled") { native.dispose(); return { native: null, reasons: [`${celestialMaterialDiagnosticReason}:${inspection.reasons.join("|")}`] }; }
  native.material.fogEnabled = false;
  return { native, reasons: [] };
}

function billboardMesh(settings: NativeCelestialBillboardSettings, actor: NativeCelestialActor, native: NativeMaterial | null): Mesh {
  const mesh = new Mesh(`Native celestial billboard · ${actor.object}`, settings.scene);
  mesh.setVerticesData(VertexBuffer.PositionKind, new Float32Array(12), true);
  mesh.setVerticesData(VertexBuffer.UVKind, Float32Array.from(CELESTIAL_BILLBOARD_LAYOUT.textureCoordinates.flat()), false);
  mesh.setIndices([...CELESTIAL_BILLBOARD_LAYOUT.fanIndices]);
  mesh.parent = settings.root;
  mesh.renderingGroupId = skyRenderingGroup;
  mesh.isPickable = false;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.isVisible = false;
  if (native !== null) mesh.material = native.material;
  return mesh;
}

function skyRelativePositions(corners: CelestialBillboardCorners, skyLocation: Vector3): Float32Array {
  return Float32Array.from(corners.flatMap(corner => {
    const world = sourcePositionToWorld({ x: corner.x - skyLocation.x, y: corner.y - skyLocation.y, z: corner.z - skyLocation.z });
    return [world.x, world.y, world.z];
  }));
}

function argbUnits(argb: number): readonly [number, number, number, number] {
  return [((argb >>> 16) & 0xff) / colourByteScale, ((argb >>> 8) & 0xff) / colourByteScale, (argb & 0xff) / colourByteScale, (argb >>> 24) / colourByteScale];
}

function drawReading(draw: CelestialActorDraw, reading: CelestialBillboardReading, skyLocation: Vector3, uniforms: NativeMaterialUniforms | null): void {
  const { billboard } = reading;
  draw.mesh.isVisible = billboard !== null && draw.native !== null;
  if (billboard === null || draw.native === null) return;
  draw.mesh.updateVerticesData(VertexBuffer.PositionKind, skyRelativePositions(billboard.corners, skyLocation));
  setSubMeshQueueRank(draw.mesh.subMeshes[0]!, reading.queueRank!);
  draw.native.setVertexDiffuse(argbUnits(billboard.diffuseArgb));
  if (billboard.colourModifierArgb !== null) draw.native.overrideColourSourceAlpha(colourModifierNode, argbUnits(billboard.colourModifierArgb)[3]);
  if (uniforms !== null) draw.native.update(uniforms);
}

function billboardInspection(draw: CelestialActorDraw, reading: CelestialBillboardReading | null, tick: CelestialBillboardReading["tick"]): CelestialBillboardInspection {
  const { actor } = draw, billboard = reading?.billboard ?? null;
  return { actor: actor.object, body: actor.body, skin: actor.drawnSkin, environmentType: actor.environmentType, materialStatus: draw.native === null ? "gap" : "compiled",
    location: tick.actorLocation, rotation: [tick.rotation.pitch, tick.rotation.yaw, tick.rotation.roll], managerDirection: tick.managerDirection,
    drawScale: tick.drawScale.status === "resolved" ? tick.drawScale.value : null, gate: reading?.gate ?? "sky-not-drawn",
    diffuseArgb: billboard?.diffuseArgb ?? null, colourModifierArgb: billboard?.colourModifierArgb ?? null, sunColourSampleHour: billboard?.sunColourSampleHour ?? null,
    queueRank: reading?.queueRank ?? null, reasons: [...draw.reasons, ...(reading?.reasons ?? [])] };
}

export async function createNativeCelestialBillboards(settings: NativeCelestialBillboardSettings): Promise<NativeCelestialBillboards> {
  const { roster, sources: { timeOfDay }, skyLocation, model } = settings;
  const draws: CelestialActorDraw[] = [];
  try {
    for (const actor of roster.actors) {
      const material = await celestialMaterial(settings, actor);
      draws.push({ actor, ...material, mesh: billboardMesh(settings, actor, material.native) });
    }
  } catch (error) {
    for (const draw of draws) { draw.native?.dispose(); draw.mesh.dispose(); }
    throw error;
  }
  const tickRoster: CelestialTickRoster = { skyZoneLocation: skyLocation, actors: roster.actors };
  let latestState: NativeSkyFrameState | null = null, latestReadings: readonly CelestialBillboardReading[] | null = null;
  const leafOfPoint = (point: Vector3) => locateZone(model, point).leaf;
  return {
    meshes: draws.map(draw => draw.mesh),
    actorSlotRankCount: roster.actors.length,
    step(state) {
      latestState = state;
      if (state === null) { latestReadings = null; for (const draw of draws) draw.mesh.isVisible = false; return; }
      const snapshot = timeOfDay.manager.snapshot(), { frame, skyScene } = state;
      latestReadings = celestialBillboardFrame({ actors: roster.actors, ticks: timeOfDay.celestial(tickRoster).ticks,
        environment: { managerHour: timeOfDay.manager.hour(), dayPart: snapshot.dayPart, persistentOldType: snapshot.persistentOldType,
          persistentTargetType: snapshot.persistentTargetType, transitionStart: snapshot.transitionStart, transitionEnd: snapshot.transitionEnd },
        tables: timeOfDay.tables, blend: timeOfDay.manager.blend(), axes: celestialCameraAxesOfScene(skyScene.matrices), admittedLeaves: frame.admittedLeaves,
        actorSlotRunIndex: frame.actorSlotRunIndex, leafOfPoint });
      const uniforms = settings.materialUniforms?.() ?? null;
      draws.forEach((draw, index) => drawReading(draw, latestReadings![index]!, skyLocation, uniforms));
    },
    inspection() {
      const ticks = timeOfDay.celestial(tickRoster).ticks;
      const billboards = draws.map((draw, index) => billboardInspection(draw, latestReadings?.[index] ?? null, latestReadings?.[index]?.tick ?? ticks[index]!));
      const sunIndex = roster.actors.findIndex(actor => actor.body === "sun"), state = latestState;
      const shared = { billboards, orderBasis: celestialBillboardOrderBasis,
        managerDirectionReasons: [celestialTileLocalTickUnstagedReason, celestialSunVectorReachUnresolvedReason] };
      if (state === null || sunIndex === -1) return { ...shared, sunLensFlare: [] };
      const sunLocation = ticks[sunIndex]!.actorLocation, zones = settings.sources.rootLevelZones();
      const sunLensFlare = inspectSunLensFlarePasses({ dayPart: timeOfDay.manager.snapshot().dayPart, sunLocation,
        sunInAdmittedLeaf: state.frame.admittedLeaves.includes(leafOfPoint(sunLocation)), skyScene: state.skyScene, canvas: state.canvas,
        skySlots: settings.sunLensFlare.slots, rootSlots: tileSkyZoneSunLensFlareSlots(zones ?? [], settings.sunLensFlare.stagedTextures) });
      return { ...shared, sunLensFlare };
    },
    dispose() {
      for (const draw of draws) { draw.native?.dispose(); draw.mesh.dispose(); }
    },
  };
}
