import { npcLocomotionAnswers } from "../animation/pawnLocomotionNamedGaps";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { VariableInfo } from "../ui/devSheet/types";
import { lastPlayedLocomotionClipText } from "./pawnLocomotionClipText";
import { pawnClipRatesText, pawnClipRateSource } from "./pawnLocomotionVariables";
import { waitClipVariable, waitTypeVariable, type PawnWaitPoseRead } from "./pawnWaitPoseVariables";
import type { SpawnedPawnKind, SpawnedPawnLocomotion, SpawnedPawnLocomotionInspection, SpawnedPawnNpcSpeed } from "./spawnedPawnLocomotion";

const pawnLocomotionSourceOfKind: Readonly<Record<SpawnedPawnKind, string>> = {
  character: "The local player's UpdateMovementAnimation owner, one per spawned character: CurWeaponType from the character's served "
    + "equipment (direct class-id mode, CharInfo), clips from the package of its served characterTemplateIndex, combat stance from its own attacks.",
  npc: "The local player's UpdateMovementAnimation owner, one per spawned NPC: CurWeaponType from the NPC's served hands (NpcInfo body parts 7 "
    + "and 8, GetItemClassID 0x10482100 then GetAnimType 0x10485c10 in class-id mode with the NPC left-slot rule), clips from its served profile "
    + `animationFamilyClips, combat stance from AutoAttackStart and its own attacks (${npcLocomotionAnswers} q3.json eeaaceef, q6.json b4cd98d7, `
    + "q7.json ba9a2e2b).",
};

const gaitSource = "MoveType, the second NpcInfo or CharInfo byte read only when the packet creates the pawn (0x1049547c, 0x1049652a), then "
  + "OnChangeMoveType 0x10489080; an update carrying another locomotion changes nothing.";

const npcSpeedSource = "npcgrp npc_speed (+0x58) of the row keyed by NpcClassID +0x69c, the NpcInfo id minus 1,000,000, a float32; GetRunAnimRate "
  + `0x1061fe20 and GetWalkAnimRate 0x1061fd60 multiply it when it is not 0; wait and AtkWait do not (${npcLocomotionAnswers} q4.json d05dedde, `
  + "q6.json b4cd98d7).";

function npcSpeedText(npcSpeed: SpawnedPawnNpcSpeed): string {
  if (npcSpeed.status === "factor") return `served ${npcSpeed.npcSpeed}`;
  if (npcSpeed.status === "no-factor") return `no factor (${npcSpeed.cause})`;
  if (npcSpeed.status === "unserved") return npcSpeed.reason;
  return npcSpeed.status === "unread" ? "unread" : "not an NPC";
}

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
    const npcRows: VariableInfo[] = pawn === "npc" ? [{ name: `${entityId}.npcSpeed`, value: pawnText(inspection => npcSpeedText(inspection.npcSpeed)),
      values: "served npc_speed | no factor | gap reason", source: npcSpeedSource, status: "native" }] : [];
    return [
      { name: `${entityId}.weaponType`, value: pawnText(inspection => weaponTypeText(inspection.weaponType)), values: "CurWeaponType | gap reason",
        source, status: "native" },
      { name: `${entityId}.gait`, value: pawnText(inspection => inspection.gait ?? "unserved"), values: "run | walk | unserved", source: gaitSource,
        status: "native" },
      ...npcRows,
      { name: `${entityId}.clipRates`, value: pawnText(inspection => inspection.locomotion === null ? "model loading" : pawnClipRatesText(inspection.locomotion)),
        values: "played rate per family | source rate with the missing inputs", source: pawnClipRateSource, status: "native" },
      waitTypeVariable(entityId, readWaitPose),
      waitClipVariable(entityId, readWaitPose),
      { name: `${entityId}.runClip`, value: pawnText(runText), values: "original clip name", source: "RunAnimName[CurWeaponType] (0x10341640)", status: "native" },
      { name: `${entityId}.namedGaps`, value: pawnText(inspection => inspection.namedGaps.map(gap => gap.name).join(", ")), values: "open gaps",
        source, status: "unverified" },
    ];
  });
}
