import {
  createPawnLocomotionAnimation, type PawnAnimationFamiliesOrFailure, type PawnLocomotionAnimation, type PawnLocomotionAnimationInspection,
} from "../animation/pawnLocomotionAnimation";
import { requireServedPawnSpeedRate } from "../animation/servedPawnSpeedRate";
import { npcMoveWhileDeadUntracedGap, spawnedPawnHandlerStopsUnportedGap } from "../animation/pawnWaitTypeNamedGaps";
import {
  charInfoRunByteUntracedGap, npcAnimationFamiliesUnservedNamedGap, spawnedPawnMoveRecordUnservedGap, type PawnLocomotionNamedGap,
} from "../animation/pawnLocomotionNamedGaps";
import type { SpawnedPawnAnimationInputs } from "../assets/native/NativeCharacterVisual";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { WeaponHandnessOfItem } from "../assets/native/weapongrpHandness";
import type { PawnRunStart } from "../scene/world/movement/core/pawnRunStart";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEvent } from "../world/worldTypes";
import { createEquippedWeaponAnimTypeFollower, followEntityEquippedWeaponAnimType, type EquippedWeaponAnimTypeFollower } from "./equippedWeaponAnimTypeFollower";
import { followPawnLocomotionServerInputs, type PawnHandlerStops } from "./pawnLocomotionServerInputs";

export const spawnedPawnWeaponTypeFailedReason = "spawned-pawn-weapon-type-failed";

export type SpawnedPawnKind = "character" | "npc";

export interface SpawnedPawnLocomotionInspection {
  readonly entityId: string;
  readonly pawn: SpawnedPawnKind;
  readonly weaponType: WeaponAnimTypeRead | null;
  readonly locomotion: PawnLocomotionAnimationInspection | null;
  readonly namedGaps: readonly PawnLocomotionNamedGap[];
}

export interface SpawnedPawnLocomotion extends SpawnedPawnAnimationInputs {
  inspection(): readonly SpawnedPawnLocomotionInspection[];
  dispose(): void;
}

export interface SpawnedPawnLocomotionOptions {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly initialSpawns: readonly SpawnEvent[];
  readonly handnessOfItem: WeaponHandnessOfItem;
  readonly runStartOf: (entityId: string) => PawnRunStart;
}

type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;

type WaitPoseInputBeforeModelLoad = (locomotion: PawnLocomotionAnimation) => void;

interface SpawnedPawn {
  readonly pawn: SpawnedPawnKind;
  readonly weaponType: EquippedWeaponAnimTypeFollower;
  readonly releases: readonly (() => void)[];
  readonly waitPoseInputsBeforeModelLoad: WaitPoseInputBeforeModelLoad[];
  combatStance: boolean;
  moveMultiplier: number | null;
  families: PawnAnimationFamiliesOrFailure | null;
  locomotion: PawnLocomotionAnimation | null;
}

const spawnedPawnHandlerStopsUnported: PawnHandlerStops = { stopMove() {}, stopNativeAction() {} };

function pawnKindNamedGaps(spawned: SpawnedPawn): readonly PawnLocomotionNamedGap[] {
  if (spawned.pawn === "character") return [charInfoRunByteUntracedGap];
  const familiesUnserved = spawned.families !== null && typeof spawned.families() === "string";
  return [...(familiesUnserved ? [npcAnimationFamiliesUnservedNamedGap] : []), npcMoveWhileDeadUntracedGap];
}

function inspectSpawnedPawn(entityId: string, spawned: SpawnedPawn): SpawnedPawnLocomotionInspection {
  const locomotion = spawned.locomotion?.inspection() ?? null;
  return { entityId, pawn: spawned.pawn, weaponType: spawned.weaponType.current(), locomotion,
    namedGaps: [...(locomotion?.namedGaps ?? []), ...pawnKindNamedGaps(spawned), spawnedPawnMoveRecordUnservedGap, spawnedPawnHandlerStopsUnportedGap] };
}

function applyOrKeepUntilModelLoad(spawned: SpawnedPawn, input: WaitPoseInputBeforeModelLoad): void {
  if (spawned.locomotion) input(spawned.locomotion);
  else spawned.waitPoseInputsBeforeModelLoad.push(input);
}

export function wireSpawnedPawnLocomotion(options: SpawnedPawnLocomotionOptions): SpawnedPawnLocomotion {
  const spawnedPawns = new Map<string, SpawnedPawn>();
  const release = (entityId: string) => {
    const spawned = spawnedPawns.get(entityId);
    spawnedPawns.delete(entityId);
    for (const releaseInput of spawned?.releases ?? []) releaseInput();
  };
  const followSpawnedPawn = (spawnEvent: SpawnEvent, pawn: SpawnedPawnKind): SpawnedPawn => {
    const entityId = spawnEvent.entity.id;
    const weaponType = createEquippedWeaponAnimTypeFollower(options.handnessOfItem, spawnedPawnWeaponTypeFailedReason);
    const releases: (() => void)[] = [];
    const spawned: SpawnedPawn = { pawn, weaponType, releases, waitPoseInputsBeforeModelLoad: [], combatStance: false, moveMultiplier: null,
      families: null, locomotion: null };
    releases.push(followEntityEquippedWeaponAnimType(options.adapter, [spawnEvent], entityId, weaponType));
    releases.push(followPawnLocomotionServerInputs(options.adapter, [spawnEvent], entityId, {
      setCombatStance(active) { spawned.combatStance = active; spawned.locomotion?.setCombatStance(active); },
      setServedMoveMultiplier(served) {
        spawned.moveMultiplier = requireServedPawnSpeedRate("moveMultiplier", served);
        spawned.locomotion?.setServedMoveMultiplier(spawned.moveMultiplier);
      },
      changeWaitType(change) {
        if (spawned.locomotion) return spawned.locomotion.changeWaitType(change);
        spawned.waitPoseInputsBeforeModelLoad.push(locomotion => { locomotion.changeWaitType(change); });
        return "kept-until-model-load";
      },
      die() { spawned.combatStance = false; applyOrKeepUntilModelLoad(spawned, locomotion => locomotion.die()); },
      revive() { applyOrKeepUntilModelLoad(spawned, locomotion => locomotion.revive()); },
      acceptMove() { applyOrKeepUntilModelLoad(spawned, locomotion => locomotion.acceptMove()); },
    }, spawnedPawnHandlerStopsUnported));
    return spawned;
  };
  const spawn = (spawnEvent: SpawnEvent) => {
    const { entity } = spawnEvent;
    release(entity.id);
    if (entity.kind === "local-player") return;
    spawnedPawns.set(entity.id, followSpawnedPawn(spawnEvent, entity.kind === "remote-player" ? "character" : "npc"));
  };
  const unsubscribe = options.adapter.subscribe(event => {
    if (event.type === "spawn") spawn(event);
    else if (event.type === "despawn") release(event.entityId);
  });
  for (const initialSpawn of options.initialSpawns) spawn(initialSpawn);
  return {
    locomotionOfPawn(entityId, families, animationRates) {
      const spawned = spawnedPawns.get(entityId);
      if (spawned === undefined) throw new Error(`${entityId} did not spawn through the adapter, so it has no locomotion inputs.`);
      const locomotion = createPawnLocomotionAnimation({ families, weaponType: () => spawned.weaponType.current(),
        runStart: () => options.runStartOf(entityId), animationRates });
      for (const input of spawned.waitPoseInputsBeforeModelLoad.splice(0)) input(locomotion);
      locomotion.setCombatStance(spawned.combatStance);
      locomotion.setServedMoveMultiplier(spawned.moveMultiplier);
      spawned.families = families;
      spawned.locomotion = locomotion;
      return locomotion;
    },
    inspection: () => [...spawnedPawns].map(([entityId, spawned]) => inspectSpawnedPawn(entityId, spawned)),
    dispose() {
      unsubscribe();
      for (const entityId of [...spawnedPawns.keys()]) release(entityId);
    },
  };
}
