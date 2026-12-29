export const waitPoseRw2Citation = "rea-deliveries/20261228-run-wait-rw2 (manifest e03ef9fe) pose-sequence.json 1b0bf2a4 from rw2-pose.jsonl de646388";

export interface WaitPoseRw2Play {
  readonly poseSequenceEvent: number;
  readonly rw2PoseActionRow: number;
  readonly clip: string;
  readonly rate: number;
  readonly tweenSeconds: number;
  readonly loop: boolean;
  readonly updateType: number;
}

const transitionPlay = (poseSequenceEvent: number, rw2PoseActionRow: number, clip: string, rate: number): WaitPoseRw2Play =>
  ({ poseSequenceEvent, rw2PoseActionRow, clip, rate, tweenSeconds: 0.1, loop: false, updateType: 1 });
const playWaitingLoop = (poseSequenceEvent: number, rw2PoseActionRow: number, clip: string): WaitPoseRw2Play =>
  ({ poseSequenceEvent, rw2PoseActionRow, clip, rate: 1, tweenSeconds: 0.2, loop: true, updateType: 0 });

export const waitPoseRw2 = {
  sit: transitionPlay(1, 10, "Sit_MFighter", 1.2745),
  sitWait: playWaitingLoop(4, 10, "SitWait_MFighter"),
  stand: transitionPlay(6, 21, "Stand_MFighter", 1.0131),
  standWait: playWaitingLoop(9, 21, "Wait_Hand_MFighter"),
  moveFromSittingWait: { poseSequenceEvent: 16, rw2PoseActionRow: 44, clip: "Wait_Hand_MFighter", rate: 1, tweenSeconds: 0.2, loop: true, updateType: 0 },
  moveFromSittingWalk: { poseSequenceEvent: 18, rw2PoseActionRow: 44, clip: "Walk_Hand_MFighter", rate: 1, tweenSeconds: 0.1, loop: true, updateType: 0 },
  die: transitionPlay(24, 55, "Death_MFighter", 1),
  deathWait: playWaitingLoop(27, 55, "DeathWait_MFighter"),
  revive: transitionPlay(29, 75, "Rebirth_MFighter", 1),
  reviveWait: playWaitingLoop(32, 75, "Wait_Hand_MFighter"),
  fakeDeath: transitionPlay(34, 90, "Death_MFighter", 1),
  fakeDeathWait: playWaitingLoop(37, 90, "DeathWait_MFighter"),
  fakeDeathEnd: transitionPlay(39, 105, "Rebirth_MFighter", 1),
  fakeDeathEndWait: playWaitingLoop(42, 105, "Wait_Hand_MFighter"),
} as const satisfies Readonly<Record<string, WaitPoseRw2Play>>;
