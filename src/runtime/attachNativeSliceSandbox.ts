import type { NativeCatalogIndex } from "../assets/native/nativeCatalogIndex";
import type { DevSection } from "../ui/devSheet/DevSheet";
import { readNativeTableNameIndex } from "../ui/nativeTables/readNativeTableNameIndex";
import { selectedNativeTileIdentity } from "../scene/world/selectedNativeTile";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import { attachSandboxCommandSheet, type SandboxCommandSheetContext } from "./attachSandboxCommandSheet";
import { mountSandboxWindowLayer, type SandboxWindowEntitySource } from "./mountSandboxWindowLayer";
import { createSandboxRuntimeActions, type SandboxRuntimeActionsOptions } from "./sandboxRuntimeActions";
import type { SandboxTargetSpawn } from "./sandboxTargetNpc";
import { createSandboxSpawnedNpcs } from "./sandboxSpawnedNpcs";
import { createSandboxWaitPoseActors, type SandboxLocalPlayerWaitPose } from "./sandboxWaitPoseActors";
import type { SpawnedPawnLocomotion } from "./spawnedPawnLocomotion";
import { spawnedPawnLocomotionSummary, spawnedPawnLocomotionVariables } from "./spawnedPawnLocomotionVariables";
import { describeSandboxWorldSourceGap, type SandboxWorldSourceGap } from "./sandboxWorldSourceGaps";

export interface NativeSliceSandboxContext {
  readonly interfaceRoot: HTMLElement;
  readonly section: DevSection;
  readonly adapter: Pick<GameWorldAdapter, "subscribe" | "dispatch">;
  readonly registry: SandboxWindowEntitySource & { readonly selectedEntityId: string | null };
  readonly catalogIndex: NativeCatalogIndex;
  readonly indexFailure: string | null;
  readonly skillCastPresentations: SandboxCommandSheetContext["skillCastPresentations"];
  readonly actorSounds: SandboxCommandSheetContext["actorSounds"];
  readonly spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "inspection">;
  readonly localPlayerWaitPose: SandboxLocalPlayerWaitPose;
  readonly clipListings: SandboxRuntimeActionsOptions["clipListings"];
  readonly prepareSkillEffects: SandboxCommandSheetContext["pickerContext"]["prepareSkillEffects"];
  readonly sandboxTarget: SandboxTargetSpawn;
  readonly worldSourceGaps: readonly SandboxWorldSourceGap[];
}

export function attachNativeSliceSandbox(context: NativeSliceSandboxContext): () => void {
  const { adapter, registry } = context;
  const sandboxLifetime = new AbortController();
  if (context.sandboxTarget.status === "gap") {
    context.section.group("sandbox-target", "Sandbox target").note(`${context.sandboxTarget.gap}: ${context.sandboxTarget.reason}`,
      { tone: "warning", testId: "sandbox-target-gap" });
  }
  if (context.worldSourceGaps.length > 0) {
    const worldSourceGapGroup = context.section.group("sandbox-world-source-gaps", "World source gaps");
    for (const sourceGap of context.worldSourceGaps) {
      worldSourceGapGroup.note(describeSandboxWorldSourceGap(sourceGap), { tone: "warning", testId: `sandbox-world-source-gap-${sourceGap.gap}` });
    }
  }
  const { spawnedPawnLocomotion } = context;
  context.section.group("spawned-pawn-locomotion", "Spawned pawn locomotion").readout({ label: "Locomotion", testId: "sandbox-spawned-pawn-locomotion",
    value: () => spawnedPawnLocomotionSummary(spawnedPawnLocomotion),
    hint: "Each spawned character's and NPC's UpdateMovementAnimation selection: CurWeaponType, the last wait and run clips, and its open gaps.",
    variables: () => spawnedPawnLocomotionVariables(spawnedPawnLocomotion) });
  const sandboxWindows = mountSandboxWindowLayer(context.interfaceRoot, adapter, registry);
  const detachCommandSheet = attachSandboxCommandSheet({ section: context.section, indexFailure: context.indexFailure,
    skillCastPresentations: context.skillCastPresentations, actorSounds: context.actorSounds, pickerContext: {
      host: createSandboxRuntimeActions({ adapter, windowLayer: sandboxWindows.layer, location: window.location, signal: sandboxLifetime.signal,
        clipListings: context.clipListings }),
      catalogIndex: context.catalogIndex, readNameIndex: readNativeTableNameIndex, selectedEntityId: () => registry.selectedEntityId,
      currentTileId: () => selectedNativeTileIdentity(window.location), prepareSkillEffects: context.prepareSkillEffects, signal: sandboxLifetime.signal,
      waitPoseActors: createSandboxWaitPoseActors(context.localPlayerWaitPose, spawnedPawnLocomotion),
      spawnedNpcs: createSandboxSpawnedNpcs(spawnedPawnLocomotion),
    } });
  return () => {
    detachCommandSheet();
    sandboxWindows.release();
    sandboxLifetime.abort();
  };
}
