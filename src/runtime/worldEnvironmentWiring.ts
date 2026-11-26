import type { Color4 } from "@babylonjs/core/Maths/math.color";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import { inspectWorldTimeOfDay, type WorldTimeOfDay, type WorldTimeOfDayInspection } from "../scene/world/worldTimeOfDay";
import type { WorldEvent } from "../world/worldTypes";
import type { NativeEnvironmentManager } from "../environment/model/nativeEnvironmentManager";
import type { SceneViewFog } from "../scene/world/sceneViewFog";
import type { ViewClearColour } from "../scene/world/viewFogScene";
import { DIAGNOSTIC_CONSTANTS } from "../materials/ue2/model/constants/diagnosticConstants";
import { confirmedInterludeConstantRow } from "../shared/referenceConstant";
import { sourceDistanceToWorld } from "../world/sourceFrame";

export type CameraPerspectiveSource = "presentation" | "native-perspective";

export interface CameraPerspective {
  readonly minZ: number;
  readonly maxZ: number;
  readonly source: CameraPerspectiveSource;
}

export interface WorldEnvironmentOptions {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly camera: { minZ: number; maxZ: number };
  readonly scene: { readonly clearColor: Color4 };
  readonly timeOfDay: WorldTimeOfDay;
  readonly viewFog: SceneViewFog | null;
  readonly nativeSectionLoaded: boolean;
}

export interface WorldEnvironmentInspection {
  readonly timeOfDay: WorldTimeOfDayInspection;
  readonly serverPacket: typeof serverPacketGap;
  readonly perspective: CameraPerspective;
  readonly clearColour: ViewClearColour;
  readonly appliedEventCount: number;
  readonly ignoredEventCount: number;
  readonly lastIgnoredEvent: string | null;
  readonly rejectedEventCount: number;
  readonly lastRejectedEvent: string | null;
}

export interface WorldEnvironment {
  inspection(): WorldEnvironmentInspection;
  release(): void;
}

const perspectiveAnswer = "RM-41 bsp-tile-visibility-rm41 4ff7ef84 rm41.json ff6f2d0a q3, verified-bsp-show-flag-rm41.md: the stock perspective 0x10651c21..0x10651c9f takes 10 and 65536 UU as near and far forward depths";
export const NATIVE_VIEW_PERSPECTIVE = {
  nearSourceUnits: confirmedInterludeConstantRow("view.perspective-near", 10, perspectiveAnswer),
  farSourceUnits: confirmedInterludeConstantRow("view.perspective-far", 65536, perspectiveAnswer),
} as const;

const serverPacketGap = { producer: "sandbox-command", status: "unresolved", reason: "server-packet-unresolved" } as const;
const byteMaximum = 255;
export const viewClearSceneViewFogAbsentReason = "view-clear-scene-view-fog-absent";
const sceneViewFogAbsentClear: ViewClearColour = { status: "unresolved", reason: viewClearSceneViewFogAbsentReason };
const [unresolvedClearRed, unresolvedClearGreen, unresolvedClearBlue] = DIAGNOSTIC_CONSTANTS.magenta.runtimeDefault;

function nativeCameraPerspective(): CameraPerspective {
  return { minZ: sourceDistanceToWorld(NATIVE_VIEW_PERSPECTIVE.nearSourceUnits.value), maxZ: sourceDistanceToWorld(NATIVE_VIEW_PERSPECTIVE.farSourceUnits.value),
    source: "native-perspective" };
}

function writeClearColour(clearColor: Color4, clearColour: ViewClearColour): void {
  if (clearColour.status === "zone-fog-colour") {
    const [red, green, blue] = clearColour.rgbBytes;
    clearColor.set(red / byteMaximum, green / byteMaximum, blue / byteMaximum, clearColor.a);
  } else clearColor.set(unresolvedClearRed, unresolvedClearGreen, unresolvedClearBlue, clearColor.a);
}

type EnvironmentWorldEvent = Extract<WorldEvent, { readonly type: "server-time" | "environment-ssq-info" | "environment-red-sky" }>;

type EnvironmentEventDelivery =
  | { readonly outcome: "applied" }
  | { readonly outcome: "ignored" | "rejected"; readonly reason: string };

function receiveEnvironmentEvent(manager: NativeEnvironmentManager, event: EnvironmentWorldEvent): EnvironmentEventDelivery {
  if (event.type === "server-time") {
    manager.receiveServerTime(event.gameMinutes);
    return { outcome: "applied" };
  }
  const change = event.type === "environment-ssq-info" ? manager.receiveSsqInfo(event.first, event.second) : manager.receiveRedSky(event.timeoutSeconds);
  return change === "changed" ? { outcome: "applied" } : { outcome: "ignored", reason: `${event.type}: ChangeEnv ${change}` };
}

function deliverEnvironmentEvent(timeOfDay: WorldTimeOfDay, event: WorldEvent): EnvironmentEventDelivery | null {
  if (event.type !== "server-time" && event.type !== "environment-ssq-info" && event.type !== "environment-red-sky") return null;
  if (timeOfDay.status === "gap") return { outcome: "rejected", reason: timeOfDay.reason };
  try {
    return receiveEnvironmentEvent(timeOfDay.manager, event);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { outcome: "rejected", reason: error.message };
  }
}

export function wireWorldEnvironment(options: WorldEnvironmentOptions): WorldEnvironment {
  const { adapter, camera, scene, timeOfDay, viewFog, nativeSectionLoaded } = options;
  let appliedEventCount = 0, ignoredEventCount = 0, rejectedEventCount = 0;
  let lastIgnoredEvent: string | null = null, lastRejectedEvent: string | null = null, clearColour = sceneViewFogAbsentClear;
  const perspective: CameraPerspective = nativeSectionLoaded ? nativeCameraPerspective() : { minZ: camera.minZ, maxZ: camera.maxZ, source: "presentation" };
  if (nativeSectionLoaded) { camera.minZ = perspective.minZ; camera.maxZ = perspective.maxZ; }
  const unsubscribe = adapter.subscribe(event => {
    const delivery = deliverEnvironmentEvent(timeOfDay, event);
    if (delivery === null) return;
    if (delivery.outcome === "applied") appliedEventCount += 1;
    else if (delivery.outcome === "ignored") { ignoredEventCount += 1; lastIgnoredEvent = delivery.reason; }
    else { rejectedEventCount += 1; lastRejectedEvent = delivery.reason; }
  });
  const releaseClearColour = viewFog?.observeClearColour(next => { clearColour = next; writeClearColour(scene.clearColor, next); }) ?? null;
  return {
    inspection: () => ({ timeOfDay: inspectWorldTimeOfDay(timeOfDay), serverPacket: serverPacketGap, perspective, clearColour, appliedEventCount, ignoredEventCount,
      lastIgnoredEvent, rejectedEventCount, lastRejectedEvent }),
    release() {
      unsubscribe();
      releaseClearColour?.();
    },
  };
}
