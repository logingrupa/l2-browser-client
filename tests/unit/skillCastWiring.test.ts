import { describe, expect, it, vi } from "vitest";
import { readSkillSoundRowCatalog } from "../../src/audio/skillSoundRowSelection";
import { wireSkillCast } from "../../src/runtime/skillCastWiring";
import type { SkillCastInspection } from "../../src/effects/skillCastPresentation";
import type { WorldEvent } from "../../src/world/worldTypes";
import { animationFamiliesDocument, packageWithAnimationFamilies } from "./support/nativeAnimationFamiliesFixture";
import { powerStrikeRowJoin, servedPowerStrikeRowEntityKey, skillSoundRowCatalogIndex } from "./support/servedPowerStrikeSkillSoundRowFixture";

const powerStrikeCast: WorldEvent = { type: "skill-cast", casterId: "local-player", skillId: 3, level: 1, hitTimeMilliseconds: 1080 };

function wireWithAdapter() {
  const listeners: ((event: WorldEvent) => void)[] = [];
  const present = vi.fn(() => Promise.resolve({} as SkillCastInspection));
  const animationTokenOfSkill = vi.fn(() => Promise.resolve({ status: "resolved" as const, token: "S" }));
  const loadRowBundle = vi.fn(() => new Promise<never>(() => undefined));
  const stopOwner = vi.fn();
  const wiring = wireSkillCast({
    adapter: { subscribe: listener => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } },
    casterId: "local-player", casterPackage: packageWithAnimationFamilies(animationFamiliesDocument()), casterEquipment: () => undefined,
    tables: { animationTokenOfSkill, handnessOfItem: () => Promise.resolve({ status: "listed", record: { tag: 0, handness: 1 } }) },
    clips: { play: () => null, actorClipListing: () => null, previewClock: () => null },
    presentation: { present }, presentationFailure: null,
    sound: { rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey, join: powerStrikeRowJoin }])),
      loadRowBundle, mixer: { register: () => undefined, prepare: () => Promise.resolve(true), startVoice: () => null, stopOwner },
      casterLocation: () => null, listener: () => null, nowSeconds: () => 0 },
  });
  return { wiring, listeners, present, animationTokenOfSkill, loadRowBundle, stopOwner,
    emit: (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); } };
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

  it("releases the presentation, animation and sound subscriptions", async () => {
    const { wiring, listeners, present, animationTokenOfSkill, loadRowBundle, stopOwner, emit } = wireWithAdapter();
    const outcomes = vi.fn();
    wiring.presentations.subscribe(outcomes);
    wiring.release();
    expect(listeners).toHaveLength(0);
    emit(powerStrikeCast);
    await Promise.resolve();
    expect(present).not.toHaveBeenCalled();
    expect(animationTokenOfSkill).not.toHaveBeenCalled();
    expect(loadRowBundle).not.toHaveBeenCalled();
    expect(outcomes).not.toHaveBeenCalled();
    expect(stopOwner).toHaveBeenCalledWith("skill-sound-stages:local-player");
    expect(wiring.animation.inspection().casts).toBe(0);
  });
});
