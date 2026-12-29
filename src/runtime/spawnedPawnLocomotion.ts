import { createPawnLocomotionAnimation, type PawnLocomotionAnimation, type PawnLocomotionAnimationInspection } from "../animation/pawnLocomotionAnimation";
import { requireServedPawnSpeedRate } from "../animation/servedPawnSpeedRate";
import { npcMoveWhileDeadUntracedGap, spawnedPawnHandlerStopsUnportedGap } from "../animation/pawnWaitTypeNamedGaps";
import { charInfoRunByteUntracedGap, spawnedNpcLocomotionUnportedGap, spawnedPawnMoveRecordUnservedGap, type PawnLocomotionNamedGap } from "../animation/pawnLocomotionNamedGaps";
import type { PawnDeadFlag, SpawnedPawnAnimationInputs } from "../assets/native/NativeCharacterVisual";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { WeaponHandnessOfItem } from "../assets/native/weapongrpHandness";
import type { NativeAnimationRates } from "../assets/native/nativeProfileAnimationRates";
import type { AssetPackage } from "../assets/package/readAssetPackage";
import type { PawnRunStart } from "../scene/world/movement/core/pawnRunStart";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEvent } from "../world/worldTypes";
import { createEquippedWeaponAnimTypeFollower, followEntityEquippedWeaponAnimType, type EquippedWeaponAnimTypeFollower } from "./equippedWeaponAnimTypeFollower";
import { followPawnLocomotionServerInputs, type PawnHandlerStops } from "./pawnLocomotionServerInputs";

export const spawnedCharacterWeaponTypeFailedReason = "spawned-character-weapon-type-failed";

export type SpawnedPawnLocomotionInspection =
  | { readonly entityId: string; readonly pawn: "character"; readonly weaponType: WeaponAnimTypeRead | null;
    readonly locomotion: PawnLocomotionAnimationInspection | null; readonly namedGaps: readonly PawnLocomotionNamedGap[] }
  | { readonly entityId: string; readonly pawn: "npc"; readonly namedGaps: readonly PawnLocomotionNamedGap[] };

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

interface SpawnedCharacterLocomotion {
  readonly weaponType: EquippedWeaponAnimTypeFollower;
  readonly releases: readonly (() => void)[];
  readonly waitPoseInputsBeforeModelLoad: WaitPoseInputBeforeModelLoad[];
  combatStance: boolean;
  moveMultiplier: number | null;
  locomotion: PawnLocomotionAnimation | null;
}

interface SpawnedNpcLifeState {
  dead: boolean;
}

type SpawnedPawn = { readonly pawn: "character"; readonly character: SpawnedCharacterLocomotion } | { readonly pawn: "npc"; readonly npc: SpawnedNpcLifeState };

const spawnedPawnHandlerStopsUnported: PawnHandlerStops = { stopMove() {}, stopNativeAction() {} };

function inspectSpawnedPawn(entityId: string, spawned: SpawnedPawn): SpawnedPawnLocomotionInspection {
  if (spawned.pawn === "npc") return { entityId, pawn: "npc", namedGaps: [spawnedNpcLocomotionUnportedGap,
    spawnedPawnMoveRecordUnservedGap, spawnedPawnHandlerStopsUnportedGap, npcMoveWhileDeadUntracedGap] };
  const locomotion = spawned.character.locomotion?.inspection() ?? null;
  return { entityId, pawn: "character", weaponType: spawned.character.weaponType.current(), locomotion,
    namedGaps: [...(locomotion?.namedGaps ?? []), charInfoRunByteUntracedGap, spawnedPawnMoveRecordUnservedGap, spawnedPawnHandlerStopsUnportedGap] };
}

function applyOrKeepUntilModelLoad(character: SpawnedCharacterLocomotion, input: WaitPoseInputBeforeModelLoad): void {
  if (character.locomotion) input(character.locomotion);
  else character.waitPoseInputsBeforeModelLoad.push(input);
}

export function wireSpawnedPawnLocomotion(options: SpawnedPawnLocomotionOptions): SpawnedPawnLocomotion {
  const spawnedPawns = new Map<string, SpawnedPawn>();
  const release = (entityId: string) => {
    const spawned = spawnedPawns.get(entityId);
    spawnedPawns.delete(entityId);
    if (spawned?.pawn === "character") for (const releaseInput of spawned.character.releases) releaseInput();
  };
  const followSpawnedCharacter = (spawnEvent: SpawnEvent): SpawnedCharacterLocomotion => {
    const entityId = spawnEvent.entity.id;
    const weaponType = createEquippedWeaponAnimTypeFollower(options.handnessOfItem, spawnedCharacterWeaponTypeFailedReason);
    const releases: (() => void)[] = [];
    const character: SpawnedCharacterLocomotion = { weaponType, releases, waitPoseInputsBeforeModelLoad: [], combatStance: false, moveMultiplier: null,
      locomotion: null };
    releases.push(followEntityEquippedWeaponAnimType(options.adapter, [spawnEvent], entityId, weaponType));
    releases.push(followPawnLocomotionServerInputs(options.adapter, [spawnEvent], entityId, {
      setCombatStance(active) { character.combatStance = active; character.locomotion?.setCombatStance(active); },
      setServedMoveMultiplier(served) {
        character.moveMultiplier = requireServedPawnSpeedRate("moveMultiplier", served);
        character.locomotion?.setServedMoveMultiplier(character.moveMultiplier);
      },
      changeWaitType(change) {
        if (character.locomotion) return character.locomotion.changeWaitType(change);
        character.waitPoseInputsBeforeModelLoad.push(locomotion => { locomotion.changeWaitType(change); });
        return "kept-until-model-load";
      },
      die() { character.combatStance = false; applyOrKeepUntilModelLoad(character, locomotion => locomotion.die()); },
      revive() { applyOrKeepUntilModelLoad(character, locomotion => locomotion.revive()); },
      acceptMove() { applyOrKeepUntilModelLoad(character, locomotion => locomotion.acceptMove()); },
    }, spawnedPawnHandlerStopsUnported));
    return character;
  };
  const spawn = (spawnEvent: SpawnEvent) => {
    const { entity } = spawnEvent;
    release(entity.id);
    if (entity.kind === "local-player") return;
    spawnedPawns.set(entity.id, entity.kind === "remote-player" ? { pawn: "character", character: followSpawnedCharacter(spawnEvent) }
      : { pawn: "npc", npc: { dead: false } });
  };
  const followNpcLifeState = (entityId: string, dead: boolean) => {
    const spawned = spawnedPawns.get(entityId);
    if (spawned?.pawn === "npc") spawned.npc.dead = dead;
  };
  const unsubscribe = options.adapter.subscribe(event => {
    if (event.type === "spawn") spawn(event);
    else if (event.type === "despawn") release(event.entityId);
    else if (event.type === "die" || event.type === "revive") followNpcLifeState(event.entityId, event.type === "die");
  });
  for (const initialSpawn of options.initialSpawns) spawn(initialSpawn);
  return {
    locomotionOfPawn(entityId, pawnPackage, animationRates) {
      const spawned = spawnedPawns.get(entityId);
      if (spawned?.pawn !== "character") throw new Error(`${entityId} did not spawn through the adapter as a character, so it has no locomotion inputs.`);
      const { character } = spawned;
      const locomotion = createPawnLocomotionAnimation({ pawnPackage, weaponType: () => character.weaponType.current(),
        runStart: () => options.runStartOf(entityId), animationRates });
      for (const input of character.waitPoseInputsBeforeModelLoad.splice(0)) input(locomotion);
      locomotion.setCombatStance(character.combatStance);
      locomotion.setServedMoveMultiplier(character.moveMultiplier);
      character.locomotion = locomotion;
      return locomotion;
    },
    deadFlagOfPawn(entityId): PawnDeadFlag {
      const spawned = spawnedPawns.get(entityId);
      if (spawned?.pawn !== "npc") throw new Error(`${entityId} did not spawn through the adapter as an NPC, so it has no NPC dead flag.`);
      return { isDead: () => spawned.npc.dead };
    },
    inspection: () => [...spawnedPawns].map(([entityId, spawned]) => inspectSpawnedPawn(entityId, spawned)),
    dispose() {
      unsubscribe();
      for (const entityId of [...spawnedPawns.keys()]) release(entityId);
    },
  };
}
