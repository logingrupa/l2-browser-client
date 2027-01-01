import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { nativeClipStartOf, nativeLastPosition, nativeUpdateAnimationClipOf } from "../../src/assets/package/nativeClipStart";
import { runUpdateAnimationRounds } from "../../src/assets/package/nativeUpdateAnimationRounds";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { exPlayAnimationTweenSeconds } from "../../src/animation/pawnPlayAnimationEvent";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClipTiming, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { bareHandedMeleeAttack, localPlayerAnimationOwnersOf } from "./support/nativeVisualPawnLocomotionFixture";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";

const rw18ManifestSha256 = "8af7a4344e72d00ee37abc2cac6b7edf3a8455422c2d14a5d215e76e78a43009";

interface PawnTickState { readonly clip: string; readonly gate70c: number; readonly type710: number }
interface ClipEndTick { readonly tickFromEnd: number; readonly dt: number; readonly before: PawnTickState; readonly after: PawnTickState }
interface ClipEndCase { readonly ticks: readonly ClipEndTick[] }

function pinnedClipEndCases(): Record<string, ClipEndCase> {
  const fixtureBytes = (fileName: string) => readFileSync(new URL(`../fixtures/rw18-clip-end-tick/${fileName}`, import.meta.url));
  const manifestBytes = fixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(rw18ManifestSha256);
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files["clip-end-ticks.json"];
  const bytes = fixtureBytes("clip-end-ticks.json");
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return (JSON.parse(bytes.toString("utf8")) as { cases: Record<string, ClipEndCase> }).cases;
}

const nodClip = "Social_nod_MFighter";
const handClipOfNativeClip: Readonly<Record<string, string>> = { [nodClip]: nodClip, AtkWait_1HS_MFighter: "AtkWait_Hand_MFighter",
  Run_1HS_MFighter: "Run_Hand_MFighter" };
const servedClips = ["Wait_Hand_MFighter", "AtkWait_Hand_MFighter", "Walk_Hand_MFighter", "Run_Hand_MFighter", nodClip];
const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences]));
const localPlayer: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const exPlayAnimationStart = nativeClipStartOf("once", nativeVisualClipTiming.frameCount, exPlayAnimationTweenSeconds);

describe("ExPlayAnimation on a native character (RW16-4 q4.json de0d3bf2, RW-18 rea-deliveries/20261231-clip-end-tick-rw18 manifest 8af7a434)", () => {
  let engine: NullEngine, scene: Scene, visual: CharacterVisual, locomotion: PawnLocomotionAnimation;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); });
  afterEach(() => { visual.dispose(); scene.dispose(); engine.dispose(); });

  async function standingPawn(whileModelLoads: () => void = () => undefined) {
    locomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedFamiliesPackage),
      weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick });
    const meleeAttack = bareHandedMeleeAttack(memoizedAnimationFamilyClipsOrFailure(servedFamiliesPackage), undefined, () => locomotion.currentWaitAnimation());
    const fixture = await nativeVisualFixture({ additionalClipNames: servedClips });
    visual = nativeCharacterFactory(new Map([["fixture", { asset: fixture, localPlayerAnimationOwners: localPlayerAnimationOwnersOf(locomotion, meleeAttack) }]]),
      itemlessEquippedItemSource, unlistedActorMaterialPrograms)(scene, localPlayer);
    whileModelLoads();
    await visual.ready;
    visual.animation.update(0); visual.animation.update(.3);
    expect(visual.animation.playback?.activeClip).toBe("Wait_Hand_MFighter");
  }

  it("RW16-4 starts the clip before the next animation update, so that update already advances it past its 0.3 tween (live tick 1 frame -0.0409 after -0.0417)", async () => {
    await standingPawn();
    const deltaSeconds = exPlayAnimationTweenSeconds + .004;
    locomotion.playAnimation(0, nodClip);
    visual.animation.update(deltaSeconds);
    const advanced = runUpdateAnimationRounds({ position: exPlayAnimationStart.position, completedLoops: 0 },
      nativeUpdateAnimationClipOf(nativeVisualClipTiming, "once", exPlayAnimationStart, 1, []), deltaSeconds);
    expect(visual.sourceClock()).toMatchObject({ clip: nodClip, mode: "once", elapsedSeconds: advanced.position * nativeVisualClipTiming.durationSeconds });
    expect(advanced.position).toBeGreaterThan(0);
    expect(locomotion.inspection().waitPose.updateMovementAnimType).toBe(2);
  });

  it("drops a play that reaches the local player before its model loads, so the loaded model keeps its wait and a clear gate", async () => {
    await standingPawn(() => locomotion.playAnimation(0, nodClip));
    visual.animation.update(.1);
    expect([visual.animation.playback?.activeClip, locomotion.inspection().waitPose.updateMovementAnimType]).toEqual(["Wait_Hand_MFighter", 0]);
    expect(locomotion.inspection().playAnimation.lastEvent?.outcome).toBe("model-unloaded");
  });

  for (const [caseName, moves] of [["type 2 nod, standing", false], ["type 2 nod, then a move", true]] as const) {
    it(`RW18-1 holds the type 2 clip, then plays the current wait or the run clip in its AnimEnd tick with the gate clear: ${caseName}`, async () => {
      const endCase = pinnedClipEndCases()[caseName]!;
      await standingPawn();
      locomotion.setCombatStance(true);
      locomotion.playAnimation(0, nodClip);
      if (moves) visual.animation.setState("run");
      const [beforeEnd, clipEnd] = [endCase.ticks.find(tick => tick.tickFromEnd === -1)!, endCase.ticks.find(tick => tick.tickFromEnd === 0)!];
      const secondsToLastPosition = exPlayAnimationTweenSeconds + nativeLastPosition(nativeVisualClipTiming) * nativeVisualClipTiming.durationSeconds;
      visual.animation.update(secondsToLastPosition - beforeEnd.dt - clipEnd.dt / 2);
      expect([visual.animation.playback?.activeClip, locomotion.inspection().elapsedMoveSeconds]).toEqual([nodClip, 0]);
      for (const tick of endCase.ticks) {
        visual.animation.update(tick.dt);
        expect(visual.animation.playback?.activeClip).toBe(handClipOfNativeClip[tick.after.clip]);
        expect(locomotion.inspection().waitPose.updateMovementAnimType).toBe(tick.after.type710);
        if (tick.tickFromEnd === 0 && moves) expect(locomotion.inspection().elapsedMoveSeconds).toBe(Math.fround(tick.dt));
        if (tick.tickFromEnd < 0) expect(locomotion.inspection().elapsedMoveSeconds).toBe(0);
      }
    });
  }
});
