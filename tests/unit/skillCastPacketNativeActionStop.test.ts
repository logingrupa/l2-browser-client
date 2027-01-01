import { describe, expect, it } from "vitest";
import { packetNativeActionStopAtReceipt } from "../../src/animation/skillCastPacketNativeActionStop";
import { supersedingTypeZeroTransientCaseUnportedGap } from "../../src/animation/skillCastNativeActionStopGaps";
import type { SkillMagicTypeRead } from "../../src/assets/native/skillgrpCastColumns";

const iceBoltPacket = { skillId: 1184, level: 1, hitTimeMilliseconds: 3100 };
const loaded = (read: SkillMagicTypeRead) => () => read;

describe("MagicSkillUse NActionStop decided at packet receipt (RW12-1)", () => {
  it("stops for an accepted packet of a type other than 0, names the type 0 case without stopping, and keeps the cast for a missing row or a negative hit time", () => {
    expect(packetNativeActionStopAtReceipt(iceBoltPacket, loaded({ status: "resolved", magicType: 1 }))).toEqual({ stops: true, gap: null });
    expect(packetNativeActionStopAtReceipt(iceBoltPacket, loaded({ status: "resolved", magicType: 0 }))).toEqual({ stops: false, gap: supersedingTypeZeroTransientCaseUnportedGap });
    expect(packetNativeActionStopAtReceipt(iceBoltPacket, loaded({ status: "unresolved", reason: "skill-magic-type-unresolved:1184:1" }))).toEqual({ stops: false, gap: null });
    expect(packetNativeActionStopAtReceipt({ ...iceBoltPacket, hitTimeMilliseconds: -1 }, () => null)).toEqual({ stops: false, gap: null });
  });

  it("refuses a packet that arrives before the skillgrp cast columns loaded, which the runtime loads before it reads any packet", () => {
    expect(() => packetNativeActionStopAtReceipt(iceBoltPacket, () => null)).toThrow("arrived before the skillgrp cast columns loaded");
  });
});
