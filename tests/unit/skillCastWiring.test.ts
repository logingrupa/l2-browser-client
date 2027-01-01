import { afterEach, describe, expect, it, vi } from "vitest";
import { buildNativeCatalogIndex } from "../../src/assets/native/nativeCatalogIndex";
import { readSkillSoundRowCatalog } from "../../src/audio/skillSoundRowSelection";
import { wireSkillCastAnimation } from "../../src/animation/skillCastAnimationWiring";
import { servedSkillSoundRows, skillEffectPreloadTriggerSandboxPickerGap, wireSkillCast } from "../../src/runtime/skillCastWiring";
import type { SkillEffectDispatchPath } from "../../src/effects/castSkillIndex";
import type { SkillCastInspection } from "../../src/effects/skillCastPresentation";
import { pendingSkillEffectActorSpawn } from "../../src/effects/skillDispatchEffectActor";
import type { WorldEvent } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies } from "./support/nativeAnimationFamiliesFixture";
import { catalogWith, serveFiles } from "../support/nativeCatalogIndexFixtures";
import { powerStrikeRowJoin, servedPowerStrikeRowBundleKey, servedPowerStrikeRowEntityKey, skillSoundRowCatalogIndex } from "./support/servedPowerStrikeSkillSoundRowFixture";
import { sandboxCasterContext, servedSkillWithoutHitOffsetAgent } from "./support/skillCastCasterFixture";

const combatAudioManifestPin = { manifest: `/l2/combat-audio/${"a".repeat(64)}/manifest.json`, manifestSha256: "a".repeat(64), manifestBytes: 1 };
const powerStrikeCast: WorldEvent = { type: "skill-cast", casterId: "local-player", skillId: 3, level: 1, hitTimeMilliseconds: 1080, magicSkillUseFirstShortList: [] };

function wireWithAdapter(presentationAvailable = true, betweenAnimationAndCastWiring: (emit: (event: WorldEvent) => void) => void = () => undefined) {
  const listeners: ((event: WorldEvent) => void)[] = [];
  const present = vi.fn(() => Promise.resolve({} as SkillCastInspection));
  const observeStage = vi.fn(), advance = vi.fn(), prepare = vi.fn(), listener = vi.fn(() => null);
  const animationTokenOfSkill = vi.fn(() => Promise.resolve({ status: "resolved" as const, token: "S" }));
  const loadRowBundle = vi.fn(() => new Promise<never>(() => undefined));
  const stopOwner = vi.fn();
  const effectDispatchPath = vi.fn((): SkillEffectDispatchPath => ({ status: "legacy", evidence: "fixture legacy SkillEffectInit route" }));
  const adapter = { subscribe: (listener: (event: WorldEvent) => void) => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } };
  const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
  const animation = wireSkillCastAnimation({
    casterId: "local-player", casterPackage: packageWithAnimationFamilies(animationFamiliesDocument()), casterEquipment: () => undefined,
    tables: { animationTokenOfSkill, magicTypeOfSkill: () => Promise.resolve({ status: "resolved", magicType: 3 }),
      loadedMagicTypeOfSkill: () => ({ status: "resolved", magicType: 3 }),
      hitOffsetAgentOfSkill: servedSkillWithoutHitOffsetAgent, handnessOfItem: () => Promise.resolve({ status: "listed", record: { tag: 0, handness: 1, addBone: 0 } }) },
    clips: { play: () => null, actorClipListing: () => null, previewClock: () => null, releaseChannelZeroToMovementUpdate: () => undefined }, ...sandboxCasterContext() });
  betweenAnimationAndCastWiring(emit);
  const wiring = wireSkillCast({ adapter, casterId: "local-player", animation,
    presentation: presentationAvailable ? { prepare, present, observeStage, initEffectActorFollower: () => () => pendingSkillEffectActorSpawn, effectDispatchPath,
      effectsInspection: () => ({ casts: 0, liveActors: 0, supersededCastsAwaitingTheirEnd: 0, preparedActorPlaybacks: [], playbackPreparationFailures: [], bundlePreloadFailures: [], lastCast: null }),
      advance } : null,
    presentationFailure: presentationAvailable ? null : "the effect components could not be prepared", packetKeepsRunningCast: () => false,
    sound: { rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey, join: powerStrikeRowJoin }])),
      loadRowBundle, mixer: { register: () => undefined, release: () => undefined, prepare: () => Promise.resolve(true), decodedDurationSeconds: () => null, startVoice: () => null, stopOwner },
      casterLocation: () => null, casterMeshClass: null, listener, nowSeconds: () => 0 },
    triggerShotActionAttack: () => undefined,
  });
  return { wiring, animation, listeners, prepare, present, observeStage, advance, listener, animationTokenOfSkill, loadRowBundle, stopOwner, effectDispatchPath, emit };
}

describe("skill cast wiring", () => {
  it("presents a cast, selects its clip and looks up its sound row through one adapter subscription each", () => {
    const { listeners, present, animationTokenOfSkill, loadRowBundle, emit } = wireWithAdapter();
    expect(listeners).toHaveLength(3);
    emit(powerStrikeCast);
    expect(present).toHaveBeenCalledWith(powerStrikeCast);
    expect(animationTokenOfSkill).toHaveBeenCalledWith(3, 1);
    expect(loadRowBundle).toHaveBeenCalledWith(servedPowerStrikeRowEntityKey);
  });

  it("starts the animation, presentation and sound skill cast subscriptions together, so a cast sent before the cast wiring reaches none of them", async () => {
    const { wiring, listeners, present, animationTokenOfSkill, loadRowBundle, emit } = wireWithAdapter(true, emitBeforeCastWiring => {
      emitBeforeCastWiring(powerStrikeCast);
    });
    await Promise.resolve();
    expect([present.mock.calls.length, animationTokenOfSkill.mock.calls.length, loadRowBundle.mock.calls.length, wiring.animation.inspection().casts])
      .toEqual([0, 0, 0, 0]);
    expect(listeners).toHaveLength(3);
    emit(powerStrikeCast);
    expect([present.mock.calls.length, animationTokenOfSkill.mock.calls.length, loadRowBundle.mock.calls.length, wiring.animation.inspection().casts])
      .toEqual([1, 1, 1, 1]);
  });

  it("releases the presentation, animation and sound subscriptions it started and leaves the animation release to the owner that built it", async () => {
    const { wiring, animation, listeners, present, animationTokenOfSkill, loadRowBundle, stopOwner, emit } = wireWithAdapter();
    const outcomes = vi.fn();
    wiring.presentations.subscribe(outcomes);
    wiring.release();
    expect(listeners).toHaveLength(0);
    emit(powerStrikeCast);
    animation.release();
    await Promise.resolve();
    expect(present).not.toHaveBeenCalled();
    expect(animationTokenOfSkill).not.toHaveBeenCalled();
    expect(loadRowBundle).not.toHaveBeenCalled();
    expect(outcomes).not.toHaveBeenCalled();
    expect(stopOwner).toHaveBeenCalledWith("skill-sound-stages:local-player");
    expect(wiring.animation.inspection().casts).toBe(0);
  });

  it("forwards each stage notice of a cast to the effect presentation and stops forwarding after release", async () => {
    const { wiring, observeStage, emit } = wireWithAdapter();
    emit(powerStrikeCast);
    await new Promise(resolve => { setTimeout(resolve, 0); });
    expect(observeStage).toHaveBeenCalledWith(expect.objectContaining({ event: powerStrikeCast }));
    const forwarded = observeStage.mock.calls.length;
    wiring.release();
    emit({ ...powerStrikeCast });
    await new Promise(resolve => { setTimeout(resolve, 0); });
    expect(observeStage).toHaveBeenCalledTimes(forwarded);
  });

  it("advances the effects by the frame time after the animation and before the sound stages", () => {
    const { wiring, advance, listener } = wireWithAdapter();
    wiring.update(1 / 60);
    expect(advance).toHaveBeenCalledWith(1 / 60);
    expect(advance.mock.invocationCallOrder[0]!).toBeLessThan(listener.mock.invocationCallOrder[0]!);
  });

  it("prepares a skill's effects through the presentation without casting and lists the sandbox picker preload trigger gap", () => {
    const { wiring, prepare, present } = wireWithAdapter();
    wiring.prepareSkill(3, 1);
    expect(prepare).toHaveBeenCalledWith(3, 1);
    expect(present).not.toHaveBeenCalled();
    expect(wiring.effects()).toMatchObject({ preloadTriggerGaps: [skillEffectPreloadTriggerSandboxPickerGap] });
  });

  it("reports the effects as unavailable with the presentation failure when no presentation was prepared", () => {
    const { wiring } = wireWithAdapter(false);
    expect(wiring.effects()).toEqual({ unavailable: "the effect components could not be prepared" });
  });

  it("plays no skill sound and names the unresolved dispatch path when no presentation holds the cast skill index", () => {
    const { wiring, loadRowBundle, emit } = wireWithAdapter(false);
    emit(powerStrikeCast);
    expect(loadRowBundle).not.toHaveBeenCalled();
    expect(wiring.sound.inspection().lastCast).toMatchObject({ route: null, status: "gap",
      gaps: ["skill-effect-dispatch-path-unresolved:no-cast-skill-index:the effect components could not be prepared"] });
  });

  it("takes the skill sound route from the presentation's effect dispatch path of the cast skill", () => {
    const { wiring, effectDispatchPath, emit } = wireWithAdapter();
    emit(powerStrikeCast);
    expect(effectDispatchPath).toHaveBeenCalledWith(powerStrikeCast);
    expect(wiring.sound.inspection().lastCast).toMatchObject({ route: "legacy", status: "loading" });
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([
    ["names the unstaged join for the served catalog whose skill sound rows lack skillId, level and stageByRole",
      [{ id: servedPowerStrikeRowBundleKey, ...combatAudioManifestPin }, { id: "actor-sounds:skill-sound-row:20", ...combatAudioManifestPin }],
      { status: "gap", reason: "skill-sound-row-join-unstaged" }],
    ["selects row 2 for 3:1 once the served skill sound rows carry the join",
      [{ id: servedPowerStrikeRowBundleKey, ...combatAudioManifestPin, ...powerStrikeRowJoin }],
      { status: "selected", levelFallback: false, row: { bundleKey: servedPowerStrikeRowBundleKey, entityCatalogKey: servedPowerStrikeRowEntityKey } }],
  ] as const)("%s through servedSkillSoundRows on the catalog index", async (_label, combatAudio, expected) => {
    serveFiles(new Map());
    const index = await buildNativeCatalogIndex(catalogWith({ combatAudio: [...combatAudio] }), new AbortController().signal);
    expect(servedSkillSoundRows(index, new AbortController().signal).rows.select(3, 1)).toMatchObject(expected);
  });
});
