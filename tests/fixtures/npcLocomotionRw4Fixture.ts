export type NpcFamilySlotNames = Readonly<Record<string, readonly string[]>>;

export const npcLocomotionRw4 = {
  delivery: "rea-deliveries/20261230-npc-locomotion-rw4",
  manifestSha256Prefix: "29b39aa9",
  typesRowsSha256Prefix: "bfd796a2",
} as const;

export const traderNpcId = 30001;
export const gremlinNpcId = 20001;

export const traderSlotsRw4: NpcFamilySlotNames = {
  WaitAnimName: ["Wait_Hand", "wait_1HS", "wait_1HS", "None", "None", "None", "None", "None"],
  AtkWaitAnimName: ["AtkWait_Hand", "AtkWait_1HS", "AtkWait_1HS", "None", "None", "None", "None", "None"],
  WalkAnimName: ["walk_hand", "Walk_1HS", "Walk_1HS", "None", "None", "None", "None", "None"],
  RunAnimName: ["Run_Hand", "Run_1HS", "Run_1HS", "None", "None", "None", "None", "None"],
  DeathAnimName: ["Death_Hand", "Death_Hand", "Death_Hand", "None", "None", "None", "None", "None"],
  DeathWaitAnimName: ["deathwait_Hand", "deathwait_Hand", "deathwait_Hand", "None", "None", "None", "None", "None"],
};

export const gremlinSlotsRw4: NpcFamilySlotNames = {
  WaitAnimName: ["Wait", "None", "None", "None", "None", "None", "None", "None"],
  AtkWaitAnimName: ["atkwait", "None", "None", "None", "None", "None", "None", "None"],
  WalkAnimName: ["Walk", "None", "None", "None", "None", "None", "None", "None"],
  RunAnimName: ["run", "None", "None", "None", "None", "None", "None", "None"],
  DeathAnimName: ["death", "None", "None", "None", "None", "None", "None", "None"],
  DeathWaitAnimName: ["deathwait", "None", "None", "None", "None", "None", "None", "None"],
};

export const rw2NpcLiveMovementClips = {
  source: "rea-deliveries/20261228-run-wait-rw2 rw2-npc.jsonl ba8c14ef rows 3 (20001 baseline) and 9 (30001 right 1HS), run and walk arrays",
  [gremlinNpcId]: { run: ["run", "None", "None", "None", "None", "None", "None", "None"], walk: ["Walk", "None", "None", "None", "None", "None", "None", "None"] },
  [traderNpcId]: { run: ["Run_Hand", "Run_1HS", "Run_1HS", "None", "None", "None", "None", "None"],
    walk: ["walk_hand", "Walk_1HS", "Walk_1HS", "None", "None", "None", "None", "None"] },
} as const;

export const gremlinMeshClipNames = {
  source: "docs/parts/npcs/EVIDENCE.md, the 8 clips of LineageMonsters.gremlin_anim in the converted gremlin mesh package",
  clips: ["atk01", "atkwait", "run", "Wait", "Walk", "death", "deathwait", "SpWait01"],
} as const;

export const npcFamiliesKeyAbsentRw4 = ["TurnAnimName", "DeathStandAnimName"] as const;

export const npcSpeedRw4: Readonly<Record<number, number>> = { [traderNpcId]: Math.fround(1.2), [gremlinNpcId]: 1 };

export const traderPlayRatesRw4 = {
  standingWaitSwitch: { clip: "wait_1HS", rate: 1, tweenSeconds: 0.2 },
  runStart: { clip: "Run_Hand", rate: 1.2, tweenSeconds: 0.1 },
  runningSwitch: { clip: "Run_1HS", rate: 1.2, tweenSeconds: 0.1 },
} as const;

export const autoAttackClipsRw4 = {
  [gremlinNpcId]: { start: ["atkwait"], stop: ["Wait"], startWhileMoving: ["run", "atkwait"], startWhenDead: ["deathwait"] },
  [traderNpcId]: { start: ["AtkWait_Hand"], swordDuring: ["AtkWait_1HS"], stop: ["Wait_Hand"], startWhileMoving: ["Run_Hand", "AtkWait_Hand"],
    startWhenDead: ["deathwait_Hand"] },
} as const;

export const deadMoveClipsRw4 = {
  [gremlinNpcId]: { moveWhenDead: ["deathwait"], rawMoveWhenDead: ["run", "deathwait"] },
  [traderNpcId]: { moveWhenDead: ["deathwait_Hand"], rawMoveWhenDead: ["Run_Hand", "deathwait_Hand"] },
} as const;
