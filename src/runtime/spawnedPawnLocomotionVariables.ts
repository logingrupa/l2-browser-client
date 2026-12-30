import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { VariableInfo } from "../ui/devSheet/types";
import { lastPlayedLocomotionClipText } from "./pawnLocomotionClipText";
import { waitClipVariable, waitTypeVariable, type PawnWaitPoseRead } from "./pawnWaitPoseVariables";
import type { SpawnedPawnKind, SpawnedPawnLocomotion, SpawnedPawnLocomotionInspection } from "./spawnedPawnLocomotion";

const pawnLocomotionSourceOfKind: Readonly<Record<SpawnedPawnKind, string>> = {
  character: "The local player's UpdateMovementAnimation owner, one per spawned character: CurWeaponType from the character's served "
    + "equipment (direct class-id mode, CharInfo), clips from the package of its served characterTemplateIndex, combat stance from its own attacks.",
  npc: "The local player's UpdateMovementAnimation owner, one per spawned NPC: CurWeaponType from the NPC's served hands (NpcInfo body parts 7 "
    + "and 8), clips from its served profile animationFamilyClips, combat stance from its own attacks.",
};

function weaponTypeText(weaponType: WeaponAnimTypeRead | null): string {
  if (weaponType === null) return "unread";
  return weaponType.status === "resolved" ? `CurWeaponType ${weaponType.weaponType}` : weaponType.reason;
}

function standingWaitText({ locomotion }: SpawnedPawnLocomotionInspection): string {
  return locomotion === null ? "model loading" : lastPlayedLocomotionClipText(locomotion.lastPlayed.standingWait, locomotion.standingWait);
}

function runText({ locomotion }: SpawnedPawnLocomotionInspection): string {
  return locomotion === null ? "model loading" : lastPlayedLocomotionClipText(locomotion.lastPlayed.run, locomotion.run);
}

function spawnedPawnText(inspection: SpawnedPawnLocomotionInspection): string {
  return `${inspection.entityId}: ${weaponTypeText(inspection.weaponType)}; wait ${standingWaitText(inspection)}; run ${runText(inspection)}`;
}

export function readSpawnedPawnWaitPose(spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "inspection">, entityId: string): PawnWaitPoseRead {
  const inspection = spawnedPawnLocomotion.inspection().find(spawned => spawned.entityId === entityId);
  if (inspection === undefined) return "despawned";
  return inspection.locomotion ?? "model loading";
}

export function spawnedPawnLocomotionSummary(spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "inspection">): string {
  const inspections = spawnedPawnLocomotion.inspection();
  return inspections.length === 0 ? "no spawned pawns" : inspections.map(spawnedPawnText).join(" | ");
}

export function spawnedPawnLocomotionVariables(spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "inspection">): VariableInfo[] {
  const inspectionOf = (entityId: string) => spawnedPawnLocomotion.inspection().find(inspection => inspection.entityId === entityId);
  return spawnedPawnLocomotion.inspection().flatMap(({ entityId, pawn }): VariableInfo[] => {
    const source = pawnLocomotionSourceOfKind[pawn];
    const pawnText = (text: (inspection: SpawnedPawnLocomotionInspection) => string) => () => {
      const inspection = inspectionOf(entityId);
      return inspection === undefined ? "despawned" : text(inspection);
    };
    const readWaitPose = () => readSpawnedPawnWaitPose(spawnedPawnLocomotion, entityId);
    return [
      { name: `${entityId}.weaponType`, value: pawnText(inspection => weaponTypeText(inspection.weaponType)), values: "CurWeaponType | gap reason",
        source, status: "native" },
      waitTypeVariable(entityId, readWaitPose),
      waitClipVariable(entityId, readWaitPose),
      { name: `${entityId}.runClip`, value: pawnText(runText), values: "original clip name", source: "RunAnimName[CurWeaponType] (0x10341640)", status: "native" },
      { name: `${entityId}.namedGaps`, value: pawnText(inspection => inspection.namedGaps.map(gap => gap.name).join(", ")), values: "open gaps",
        source, status: "unverified" },
    ];
  });
}
