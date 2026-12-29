import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { VariableInfo } from "../ui/devSheet/types";
import { lastPlayedLocomotionClipText } from "./pawnLocomotionClipText";
import { waitClipVariable, waitTypeVariable, type PawnWaitPoseRead } from "./pawnWaitPoseVariables";
import type { SpawnedPawnLocomotion, SpawnedPawnLocomotionInspection } from "./spawnedPawnLocomotion";

type SpawnedCharacterInspection = Extract<SpawnedPawnLocomotionInspection, { readonly pawn: "character" }>;

const characterLocomotionSource = "The local player's UpdateMovementAnimation owner, one per spawned character: CurWeaponType from the character's served "
  + "equipment (direct class-id mode, CharInfo), clips from the package of its served characterTemplateIndex, combat stance from its own attacks.";

function weaponTypeText(weaponType: WeaponAnimTypeRead | null): string {
  if (weaponType === null) return "unread";
  return weaponType.status === "resolved" ? `CurWeaponType ${weaponType.weaponType}` : weaponType.reason;
}

function standingWaitText(character: SpawnedCharacterInspection): string {
  const { locomotion } = character;
  return locomotion === null ? "model loading" : lastPlayedLocomotionClipText(locomotion.lastPlayed.standingWait, locomotion.standingWait);
}

function runText(character: SpawnedCharacterInspection): string {
  const { locomotion } = character;
  return locomotion === null ? "model loading" : lastPlayedLocomotionClipText(locomotion.lastPlayed.run, locomotion.run);
}

function spawnedPawnText(inspection: SpawnedPawnLocomotionInspection): string {
  if (inspection.pawn === "npc") return `${inspection.entityId}: ${inspection.namedGaps.map(gap => gap.name).join(", ")}`;
  return `${inspection.entityId}: ${weaponTypeText(inspection.weaponType)}; wait ${standingWaitText(inspection)}; run ${runText(inspection)}`;
}

export function readSpawnedCharacterWaitPose(spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "inspection">, entityId: string): PawnWaitPoseRead {
  const inspection = spawnedPawnLocomotion.inspection().find(spawned => spawned.entityId === entityId);
  if (inspection === undefined) return "despawned";
  if (inspection.pawn === "npc") return "NPC wait poses are out of scope";
  return inspection.locomotion ?? "model loading";
}

export function spawnedPawnLocomotionSummary(spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "inspection">): string {
  const inspections = spawnedPawnLocomotion.inspection();
  return inspections.length === 0 ? "no spawned pawns" : inspections.map(spawnedPawnText).join(" | ");
}

export function spawnedPawnLocomotionVariables(spawnedPawnLocomotion: Pick<SpawnedPawnLocomotion, "inspection">): VariableInfo[] {
  const inspectionOf = (entityId: string) => spawnedPawnLocomotion.inspection().find(inspection => inspection.entityId === entityId);
  return spawnedPawnLocomotion.inspection().flatMap(({ entityId, pawn }): VariableInfo[] => {
    const namedGaps: VariableInfo = { name: `${entityId}.namedGaps`, value: () => inspectionOf(entityId)?.namedGaps.map(gap => gap.name).join(", ") ?? "despawned",
      values: "open gaps", source: pawn === "npc" ? "Spawned NPCs keep their profile clips." : characterLocomotionSource, status: "unverified" };
    if (pawn === "npc") return [namedGaps];
    const characterText = (text: (character: SpawnedCharacterInspection) => string) => () => {
      const inspection = inspectionOf(entityId);
      return inspection?.pawn === "character" ? text(inspection) : "despawned";
    };
    const readWaitPose = () => readSpawnedCharacterWaitPose(spawnedPawnLocomotion, entityId);
    return [
      { name: `${entityId}.weaponType`, value: characterText(character => weaponTypeText(character.weaponType)), values: "CurWeaponType | gap reason",
        source: characterLocomotionSource, status: "native" },
      waitTypeVariable(entityId, readWaitPose),
      waitClipVariable(entityId, readWaitPose),
      { name: `${entityId}.runClip`, value: characterText(runText), values: "original clip name", source: "RunAnimName[CurWeaponType] (0x10341640)", status: "native" },
      namedGaps,
    ];
  });
}
