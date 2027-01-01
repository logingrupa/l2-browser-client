import { createMeleeAttackAnimation, type MeleeAttackAnimation, type MeleeAttackAnimationInspection } from "../animation/meleeAttackAnimation";
import type { PawnNativeActionState } from "../animation/meleeAttackAction";
import { privateStoreActionOf, runPrivateStoreReader } from "../animation/privateStoreAction";
import type { PawnWaitPose } from "../animation/pawnWaitTypeAnimation";
import {
  createPawnLocomotionAnimation, type NpcSpeedInput, type PawnAnimationFamiliesOrFailure, type PawnLocomotionAnimation,
  type PawnLocomotionAnimationInspection,
} from "../animation/pawnLocomotionAnimation";
import { requireServedPawnSpeedRate } from "../animation/servedPawnSpeedRate";
import { npcStopMoveControllerTurnUnverifiedGap, npcTeleportUnservedGap } from "../animation/pawnWaitTypeNamedGaps";
import {
  characterSpawnMoveTypeUnservedGap, npcAnimationFamiliesUnservedNamedGap, npcSpawnMoveTypeUnservedGap,
  spawnedPawnMoveRecordUnservedGap, type PawnLocomotionNamedGap,
} from "../animation/pawnLocomotionNamedGaps";
import type { PawnMovementInputs, SpawnedPawnAnimationInputs } from "../assets/native/NativeCharacterVisual";
import type { NpcSpeedOfNpc, NpcSpeedRead } from "../assets/native/npcgrpNpcSpeed";
import { createMeleeHeldPawnEquipmentApplyQueue, type PawnEquipmentApplyQueue } from "../assets/native/pawnEquipmentApplyQueue";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { WeaponHandnessOfItem } from "../assets/native/weapongrpHandness";
import type { PawnRunStart, PawnWalkSequenceLookup } from "../scene/world/movement/core/pawnRunStart";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { LocomotionMode, WorldEvent } from "../world/worldTypes";
import { followServedAttackSpeedRate } from "./servedSpeedRateServerInputs";
import { createEquippedWeaponAnimTypeFollower, followEntityEquippedWeaponAnimType, type EquippedWeaponAnimTypeFollower } from "./equippedWeaponAnimTypeFollower";
import { followPawnLocomotionServerInputs, type PawnHandlerStops, type PawnPrivateStoreReader } from "./pawnLocomotionServerInputs";
import { failureText } from "./settledTasks";

const spawnedPawnWeaponTypeFailedReason = "spawned-pawn-weapon-type-failed";
const spawnedNpcSpeedFailedReason = "spawned-npc-speed-failed";

export type SpawnedPawnKind = "character" | "npc";

export type SpawnedPawnNpcSpeed = NpcSpeedInput | { readonly status: "player-pawn" };

export type SpawnedPawnGaitSource = "spawn-move-type" | "change-move-type";

export interface SpawnedPawnLocomotionInspection {
  readonly entityId: string;
  readonly pawn: SpawnedPawnKind;
  readonly weaponType: WeaponAnimTypeRead | null;
  readonly gait: LocomotionMode | null;
  readonly gaitSource: SpawnedPawnGaitSource | null;
  readonly npcSpeed: SpawnedPawnNpcSpeed;
  readonly locomotion: PawnLocomotionAnimationInspection | null;
  readonly meleeAttack: MeleeAttackAnimationInspection | null;
  readonly namedGaps: readonly PawnLocomotionNamedGap[];
}

export interface SpawnedPawnLocomotion extends SpawnedPawnAnimationInputs {
  inspection(): readonly SpawnedPawnLocomotionInspection[];
  meleeAttackActionOf(entityId: string): PawnNativeActionState | null;
  walkSequenceOf(entityId: string): PawnWalkSequenceLookup;
  waitPoseOf(entityId: string): PawnWaitPose | null;
  dispose(): void;
}

export interface SpawnedPawnLocomotionOptions {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly initialSpawns: readonly SpawnEvent[];
  readonly handnessOfItem: WeaponHandnessOfItem;
  readonly npcSpeedOfNpc: NpcSpeedOfNpc;
  readonly runStartOf: (entityId: string) => PawnRunStart;
  readonly appRand: () => number;
}

type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;

interface SpawnedPawnModelOwners {
  readonly locomotion: PawnLocomotionAnimation;
  readonly meleeAttack: MeleeAttackAnimation;
  readonly equipmentApply: PawnEquipmentApplyQueue;
}

type PawnInputBeforeModelLoad = (owners: SpawnedPawnModelOwners) => void;

interface SpawnedPawn {
  readonly pawn: SpawnedPawnKind;
  readonly weaponType: EquippedWeaponAnimTypeFollower;
  readonly releases: readonly (() => void)[];
  readonly inputsBeforeModelLoad: PawnInputBeforeModelLoad[];
  gait: LocomotionMode | null;
  gaitSource: SpawnedPawnGaitSource | null;
  npcSpeed: SpawnedPawnNpcSpeed;
  combatStance: boolean;
  moveMultiplier: number | null;
  attackSpeedRate: number | null;
  families: PawnAnimationFamiliesOrFailure | null;
  modelOwners: SpawnedPawnModelOwners | null;
}

function stopNativeActionOf(owners: SpawnedPawnModelOwners): void {
  owners.meleeAttack.stopNativeAction();
  owners.equipmentApply.primeActionEnd();
}

function spawnedPawnHandlerStops(spawned: SpawnedPawn): PawnHandlerStops {
  return { stopMove() {}, stopNativeAction() { applyOrKeepUntilModelLoad(spawned, stopNativeActionOf); } };
}

function spawnedPawnPrivateStoreReader(spawned: SpawnedPawn): PawnPrivateStoreReader {
  return { readPrivateStoreType(storeType) {
    applyOrKeepUntilModelLoad(spawned, owners => runPrivateStoreReader(storeType, owners.meleeAttack, () => stopNativeActionOf(owners)));
  } };
}

function pawnKindNamedGaps(spawned: SpawnedPawn): readonly PawnLocomotionNamedGap[] {
  if (spawned.pawn === "character") return spawned.gait === null ? [characterSpawnMoveTypeUnservedGap] : [];
  const familiesUnserved = spawned.families !== null && typeof spawned.families() === "string";
  return [...(familiesUnserved ? [npcAnimationFamiliesUnservedNamedGap] : []), ...(spawned.gait === null ? [npcSpawnMoveTypeUnservedGap] : []),
    npcTeleportUnservedGap, npcStopMoveControllerTurnUnverifiedGap];
}

function inspectSpawnedPawn(entityId: string, spawned: SpawnedPawn): SpawnedPawnLocomotionInspection {
  const locomotion = spawned.modelOwners?.locomotion.inspection() ?? null, meleeAttack = spawned.modelOwners?.meleeAttack.inspection() ?? null;
  return { entityId, pawn: spawned.pawn, weaponType: spawned.weaponType.current(), gait: spawned.gait, gaitSource: spawned.gaitSource,
    npcSpeed: spawned.npcSpeed, locomotion, meleeAttack,
    namedGaps: [...(locomotion?.namedGaps ?? []), ...(meleeAttack?.namedGaps ?? []), ...pawnKindNamedGaps(spawned), spawnedPawnMoveRecordUnservedGap] };
}

function applyOrKeepUntilModelLoad(spawned: SpawnedPawn, input: PawnInputBeforeModelLoad): void {
  if (spawned.modelOwners) input(spawned.modelOwners);
  else spawned.inputsBeforeModelLoad.push(input);
}

function npcSpeedInputOfNpc(spawned: SpawnedPawn): NpcSpeedInput {
  const { npcSpeed } = spawned;
  if (npcSpeed.status === "player-pawn") throw new Error("A player pawn has no npc_speed input.");
  return npcSpeed;
}

export function wireSpawnedPawnLocomotion(options: SpawnedPawnLocomotionOptions): SpawnedPawnLocomotion {
  const spawnedPawns = new Map<string, SpawnedPawn>();
  const release = (entityId: string) => {
    const spawned = spawnedPawns.get(entityId);
    spawnedPawns.delete(entityId);
    for (const releaseInput of spawned?.releases ?? []) releaseInput();
  };
  const readNpcSpeed = (entityId: string, spawned: SpawnedPawn, npcId: number | undefined) => {
    if (npcId === undefined) { spawned.npcSpeed = { status: "npc-id-absent" }; return; }
    const settle = (read: NpcSpeedRead) => { if (spawnedPawns.get(entityId) === spawned) spawned.npcSpeed = read; };
    void options.npcSpeedOfNpc(npcId).then(settle,
      (error: unknown) => settle({ status: "unserved", reason: `${spawnedNpcSpeedFailedReason}: ${failureText(error, "the npcgrp row could not be read")}` }));
  };
  const followSpawnedPawn = (spawnEvent: SpawnEvent, pawn: SpawnedPawnKind): SpawnedPawn => {
    const { entity } = spawnEvent;
    const weaponType = createEquippedWeaponAnimTypeFollower(options.handnessOfItem, spawnedPawnWeaponTypeFailedReason, pawn === "npc" ? "npc" : "player");
    const releases: (() => void)[] = [];
    const spawned: SpawnedPawn = { pawn, weaponType, releases, inputsBeforeModelLoad: [], gait: entity.locomotion ?? null,
      gaitSource: entity.locomotion === undefined ? null : "spawn-move-type", npcSpeed: pawn === "npc" ? { status: "unread" } : { status: "player-pawn" },
      combatStance: false, moveMultiplier: null, attackSpeedRate: null, families: null, modelOwners: null };
    if (pawn === "npc") readNpcSpeed(entity.id, spawned, entity.npcId);
    releases.push(followEntityEquippedWeaponAnimType(options.adapter, [spawnEvent], entity.id, weaponType));
    releases.push(followPawnLocomotionServerInputs(options.adapter, [spawnEvent], entity.id, {
      setCombatStance(active) { spawned.combatStance = active; spawned.modelOwners?.locomotion.setCombatStance(active); },
      setServedMoveMultiplier(served) {
        spawned.moveMultiplier = requireServedPawnSpeedRate("moveMultiplier", served);
        spawned.modelOwners?.locomotion.setServedMoveMultiplier(spawned.moveMultiplier);
      },
      acceptsWaitTypeChange: change => spawned.modelOwners?.locomotion.acceptsWaitTypeChange(change) ?? false,
      changeWaitType(change) { applyOrKeepUntilModelLoad(spawned, ({ locomotion }) => { locomotion.changeWaitType(change); }); },
      die() { spawned.combatStance = false; applyOrKeepUntilModelLoad(spawned, ({ locomotion }) => locomotion.die()); },
      revive() { applyOrKeepUntilModelLoad(spawned, ({ locomotion }) => locomotion.revive()); },
      acceptMove() { applyOrKeepUntilModelLoad(spawned, ({ locomotion }) => locomotion.acceptMove()); },
      playAnimation(kind, clip) { spawned.modelOwners?.locomotion.playAnimation(kind, clip); },
    }, spawnedPawnHandlerStops(spawned), spawnedPawnPrivateStoreReader(spawned)));
    releases.push(followServedAttackSpeedRate(options.adapter, [spawnEvent], entity.id, {
      setServedAttackSpeedRate(served) {
        spawned.attackSpeedRate = requireServedPawnSpeedRate("attackSpeedRate", served);
        spawned.modelOwners?.meleeAttack.setServedAttackSpeedRate(spawned.attackSpeedRate);
      },
    }));
    return spawned;
  };
  const spawn = (spawnEvent: SpawnEvent) => {
    const { entity } = spawnEvent;
    release(entity.id);
    if (entity.kind === "local-player") return;
    spawnedPawns.set(entity.id, followSpawnedPawn(spawnEvent, entity.kind === "remote-player" ? "character" : "npc"));
  };
  const changeMoveType = (entityId: string, mode: LocomotionMode) => {
    const spawned = spawnedPawns.get(entityId);
    if (!spawned) return;
    spawned.gait = mode;
    spawned.gaitSource = "change-move-type";
  };
  const unsubscribe = options.adapter.subscribe(event => {
    if (event.type === "spawn") spawn(event);
    else if (event.type === "despawn") release(event.entityId);
    else if (event.type === "change-move-type") changeMoveType(event.entityId, event.mode);
  });
  for (const initialSpawn of options.initialSpawns) spawn(initialSpawn);
  return {
    locomotionOfPawn(entityId, families, animationRates): PawnMovementInputs {
      const spawned = spawnedPawns.get(entityId);
      if (spawned === undefined) throw new Error(`${entityId} did not spawn through the adapter, so it has no locomotion inputs.`);
      const waitPoseOfReplacedModel = spawned.modelOwners?.locomotion.currentWaitPose() ?? null;
      const storeActionOfReplacedModel = spawned.modelOwners === null ? null : privateStoreActionOf(spawned.modelOwners.meleeAttack.action());
      const locomotion = createPawnLocomotionAnimation({ families, weaponType: () => spawned.weaponType.current(),
        runStart: () => options.runStartOf(entityId), animationRates,
        ...(spawned.pawn === "npc" ? { npcPawn: { npcSpeed: () => npcSpeedInputOfNpc(spawned) } } : {}) });
      if (waitPoseOfReplacedModel !== null) locomotion.restoreWaitPose(waitPoseOfReplacedModel);
      const meleeAttack = createMeleeAttackAnimation({ families, weaponType: () => spawned.weaponType.current(), appRand: options.appRand, animationRates,
        currentWaitAnimation: () => locomotion.currentWaitAnimation() });
      meleeAttack.setServedAttackSpeedRate(spawned.attackSpeedRate);
      if (storeActionOfReplacedModel !== null) meleeAttack.holdPrivateStoreAction(storeActionOfReplacedModel);
      const equipmentApply = createMeleeHeldPawnEquipmentApplyQueue(spawned.pawn === "npc" ? "npc-pawn" : "user-pawn", meleeAttack);
      const modelOwners: SpawnedPawnModelOwners = { locomotion, meleeAttack, equipmentApply };
      spawned.families = families;
      spawned.modelOwners = modelOwners;
      for (const input of spawned.inputsBeforeModelLoad.splice(0)) input(modelOwners);
      locomotion.setCombatStance(spawned.combatStance);
      locomotion.setServedMoveMultiplier(spawned.moveMultiplier);
      return { ...modelOwners, gait: () => spawned.gait };
    },
    inspection: () => [...spawnedPawns].map(([entityId, spawned]) => inspectSpawnedPawn(entityId, spawned)),
    meleeAttackActionOf: entityId => spawnedPawns.get(entityId)?.modelOwners?.meleeAttack.action() ?? null,
    waitPoseOf: entityId => spawnedPawns.get(entityId)?.modelOwners?.locomotion.currentWaitPose() ?? null,
    walkSequenceOf(entityId) {
      const spawned = spawnedPawns.get(entityId);
      if (spawned === undefined) return { kind: "unresolved", reason: `${entityId}-has-no-spawned-pawn` };
      return spawned.modelOwners?.locomotion.walkSequence() ?? { kind: "unresolved", reason: `${entityId}-model-unloaded` };
    },
    dispose() {
      unsubscribe();
      for (const entityId of [...spawnedPawns.keys()]) release(entityId);
    },
  };
}
