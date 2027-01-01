import type { SourcePosition, WorldPosition } from "./sourceFrame";

export type SettableAnimationState = "idle" | "run";
export type AnimationState = SettableAnimationState | "attack";
export type LocomotionMode = "walk" | "run";
export type SourceActionPreview = "special-attack";
type EntityKind = "local-player" | "remote-player" | "monster" | "npc";
export type BodyPartEquipmentSlot = `body-part:${number}`;

export interface SourceCollisionCylinder {
  readonly radius: number;
  readonly height: number;
}

export interface WorldEntity {
  readonly id: string;
  readonly kind: EntityKind;
  readonly displayName: string;
  readonly position: WorldPosition;
  readonly orientationRadians: number;
  readonly health: number;
  readonly maximumHealth: number;
  readonly animation: AnimationState;
  readonly actionPreview?: SourceActionPreview;
  readonly actionTargetId?: string;
  readonly locomotion?: LocomotionMode;
  readonly appearanceId?: string;
  readonly animationSequence?: number;
  readonly npcId?: number;
  readonly characterTemplateIndex?: number;
  readonly abnormalVisualEffectType?: number;
  readonly requestedClip?: { readonly clipName: string; readonly requestSequence: number };
  readonly equipment?: Readonly<Partial<Record<BodyPartEquipmentSlot, number>>>;
  readonly attackSpeedRate?: number;
  readonly moveMultiplier?: number;
  readonly castSpeedRate?: number;
  readonly privateStoreType?: PrivateStoreType;
}

export interface WorldEntry {
  readonly serverGameMinutes: number | null;
}

export type PawnWaitType = "sit" | "stand" | "fake-death" | "fake-death-end";
export type PrivateStoreType = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type WorldEvent =
  | { readonly type: "spawn"; readonly entity: WorldEntity; readonly collision: SourceCollisionCylinder | null }
  | {
      readonly type: "update";
      readonly entity: WorldEntity;
      readonly shouldSnap?: boolean;
    }
  | { readonly type: "despawn"; readonly entityId: string }
  | {
      readonly type: "skill-cast";
      readonly casterId: string;
      readonly skillId: number;
      readonly level: number;
      readonly hitTimeMilliseconds: number;
      readonly magicSkillUseFirstShortList: readonly number[];
      readonly targetId?: string;
    }
  | { readonly type: "skill-cast-canceled"; readonly casterId: string }
  | { readonly type: "attack"; readonly attackerId: string; readonly targetId: string; readonly flags: number; readonly soulshot: boolean }
  | { readonly type: "auto-attack-start"; readonly entityId: string }
  | { readonly type: "auto-attack-stop"; readonly entityId: string }
  | { readonly type: "change-wait-type"; readonly entityId: string; readonly waitType: PawnWaitType; readonly position: SourcePosition }
  | { readonly type: "die"; readonly entityId: string }
  | { readonly type: "revive"; readonly entityId: string }
  | { readonly type: "change-move-type"; readonly entityId: string; readonly mode: LocomotionMode }
  | { readonly type: "play-animation"; readonly entityId: string; readonly kind: number; readonly clip: string }
  | { readonly type: "command-rejected"; readonly commandType: WorldCommand["type"]; readonly reason: string }
  | { readonly type: "server-time"; readonly gameMinutes: number }
  | { readonly type: "environment-ssq-info"; readonly first: number; readonly second: number }
  | { readonly type: "environment-red-sky"; readonly timeoutSeconds: number }
  | {
      readonly type: "move";
      readonly entityId: string;
      readonly origin: SourcePosition;
      readonly destination: SourcePosition;
      readonly targetId?: string;
      readonly offset?: number;
      readonly moveType: number;
      readonly speeds: Readonly<Record<string, number>>;
      readonly collision: SourceCollisionCylinder;
    }
  | { readonly type: "stop"; readonly entityId: string; readonly position: SourcePosition; readonly heading: number }
  | { readonly type: "correct"; readonly entityId: string; readonly position: SourcePosition; readonly heading: number }
  | { readonly type: "teleport"; readonly entityId: string; readonly position: SourcePosition };

export type WorldCommand =
  | { readonly type: "set-animation"; readonly animation: SettableAnimationState; readonly entityId?: string }
  | { readonly type: "preview-action"; readonly action: SourceActionPreview; readonly targetId?: string }
  | { readonly type: "set-locomotion"; readonly mode: LocomotionMode }
  | { readonly type: "move-local"; readonly position: WorldPosition; readonly origin?: WorldPosition }
  | { readonly type: "spawn-npc"; readonly npcId: number; readonly rightHandItemId?: number; readonly leftHandItemId?: number; readonly locomotion?: LocomotionMode }
  | { readonly type: "spawn-character"; readonly characterTemplateIndex: number; readonly locomotion?: LocomotionMode }
  | { readonly type: "play-clip"; readonly entityId: string; readonly clipName: string }
  | { readonly type: "despawn"; readonly entityId: string }
  | { readonly type: "set-paused"; readonly isPaused: boolean }
  | { readonly type: "equip-item"; readonly slot: BodyPartEquipmentSlot; readonly itemId: number | null; readonly entityId?: string }
  | { readonly type: "cast-skill"; readonly skillId: number; readonly level: number; readonly targetId?: string; readonly magicSkillUseFirstShortList?: readonly number[] }
  | { readonly type: "cancel-skill-cast"; readonly casterId?: string }
  | { readonly type: "set-health"; readonly entityId: string; readonly health: number }
  | { readonly type: "attack"; readonly attackerId?: string; readonly targetId: string; readonly flags: number; readonly soulshot: boolean }
  | { readonly type: "set-auto-attack"; readonly active: boolean }
  | { readonly type: "set-wait-type"; readonly entityId: string; readonly waitType: PawnWaitType }
  | { readonly type: "set-abnormal-visual-effect"; readonly entityId: string; readonly mask: number }
  | { readonly type: "die"; readonly entityId: string }
  | { readonly type: "revive"; readonly entityId: string }
  | { readonly type: "set-move-type"; readonly entityId: string; readonly mode: LocomotionMode }
  | { readonly type: "set-private-store-type"; readonly entityId: string; readonly privateStoreType: PrivateStoreType }
  | { readonly type: "play-animation"; readonly entityId: string; readonly wireKind: number; readonly clip: string }
  | { readonly type: "report-position"; readonly position: SourcePosition; readonly heading: number }
  | { readonly type: "cannot-move"; readonly position: SourcePosition; readonly heading: number }
  | { readonly type: "teleport-local"; readonly position: SourcePosition; readonly heading: number }
  | { readonly type: "set-server-time"; readonly gameMinutes: number }
  | { readonly type: "set-environment-ssq-info"; readonly first: number; readonly second: number }
  | { readonly type: "set-environment-red-sky"; readonly timeoutSeconds: number };
