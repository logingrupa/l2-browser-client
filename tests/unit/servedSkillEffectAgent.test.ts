import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { skillCastAgentFlyingTimeUnservedGap, skillCastHitOffsetOf, type SkillCastHitOffsetAgentRead } from "../../src/animation/skillCastHitOffset";
import type { SkillDescriptionRead } from "../../src/assets/native/skillgrpCastColumns";
import { readCastSkillIndex, type CastSkillIndexRead } from "../../src/effects/castSkillIndex";
import {
  servedSkillCastHitOffsetAgents, skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix, skillEffectAgentFlyingTimeUeZeroReasonPrefix,
  skillEffectAgentFlyingTimeUndeclaredReasonPrefix, skillEffectAgentNotExactQualifiedReasonPrefix, skillEffectAgentUnresolvedReasonPrefix,
} from "../../src/effects/servedSkillEffectAgent";
import {
  rw7CastTimingCases, rw7CastTimingCasesSource, rw7Q9PseudocodeZeroOffsetAgentMagicType, rw7Q9PseudocodeZeroOffsetSeconds, type Rw7CastTimingCaseRow,
} from "./support/rw7CastTimingCases";
import { servedIceBoltRow } from "./support/servedSkillgrpFixture";
import {
  reaSkillAgentsSource, servedDescriptionActionRecordId, servedSkillEffectAgentRecord, unresolvedSkillEffectAgentRecord,
} from "./support/servedSkillEffectAgentFixture";

const skillAgentFlyingTimePythonPath = "scripts/actors/skill_agent_flying_time.py";
const castSkill = { skillId: servedIceBoltRow.skill_id, level: servedIceBoltRow.skill_level };
const iceBoltDescription = servedIceBoltRow.description;
const skillAgentClassObject = "Engine.SkillVisualEffect";
const leafReferenceResolution = "unique-package-leaf-reference";
const syntheticUnresolvedAgentReference = "skill.synthetic.unresolved";
const f32Digits = 6;

function pythonStringConstant(source: string, name: string): string {
  const match = new RegExp(`^${name} = '([^']*)'$`, "m").exec(source);
  if (!match) throw new Error(`${skillAgentFlyingTimePythonPath} has no ${name} string constant.`);
  return match[1]!;
}

function agentNameOf(rowName: Rw7CastTimingCaseRow): string {
  const { agent } = rw7CastTimingCases[rowName];
  if (agent === null) throw new Error(`Case row ${rowName} has no agent.`);
  return agent.name.split(" ").at(-1)!;
}

function descriptionRead(description: string | null): () => Promise<SkillDescriptionRead> {
  return () => Promise.resolve({ status: "resolved", description });
}

function hitOffsetAgentOf(description: string | null, castSkillIndex: CastSkillIndexRead): Promise<SkillCastHitOffsetAgentRead> {
  return servedSkillCastHitOffsetAgents(descriptionRead(description), castSkillIndex)(castSkill.skillId, castSkill.level);
}

function hitOffsetAgentOfRecords(description: string, records: readonly unknown[]): Promise<SkillCastHitOffsetAgentRead> {
  return hitOffsetAgentOf(description, readCastSkillIndex(records));
}

function recordServing(reference: string, flyingTime: Readonly<Record<string, unknown>>, resolution?: string) {
  return servedSkillEffectAgentRecord({ ...castSkill, reference, flyingTime, ...resolution === undefined ? {} : { resolution } });
}

async function hitOffsetSecondsOf(magicType: number, description: string, records: readonly unknown[]): Promise<number> {
  const read = await hitOffsetAgentOfRecords(description, records);
  if (read.status !== "resolved") throw new Error(read.reason);
  const hitOffset = skillCastHitOffsetOf(magicType, read.agent);
  if (hitOffset.status !== "resolved") throw new Error(hitOffset.reason);
  return hitOffset.hitOffsetSeconds;
}

type RefusedEffectAgentCase = [label: string, effectAgent: unknown, problem: string];

const notExactQualifiedFlyingTime ={ status: "absent", reason: `${skillEffectAgentNotExactQualifiedReasonPrefix}${iceBoltDescription}` };

async function expectRefusedEffectAgent(effectAgent: unknown, problem: string): Promise<void> {
  const id = servedDescriptionActionRecordId(castSkill.skillId, castSkill.level);
  const read = await hitOffsetAgentOfRecords(iceBoltDescription, [{ id, effectAgent }]);
  expect(read).toEqual({ status: "unresolved", reason: expect.stringContaining(`Served effect component record ${id} effectAgent`) });
  expect(read.status === "unresolved" && read.reason).toContain(problem);
}

describe(`served skill effect agent FlyingTime (${rw7CastTimingCasesSource}, ${reaSkillAgentsSource})`, () => {
  it("pins the absent reason prefixes to the plan 91 Python constants", () => {
    const pythonSource = readFileSync(skillAgentFlyingTimePythonPath, "utf-8");
    expect([skillEffectAgentUnresolvedReasonPrefix, skillEffectAgentNotExactQualifiedReasonPrefix, skillEffectAgentFlyingTimeUndeclaredReasonPrefix,
      skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix, skillEffectAgentFlyingTimeUeZeroReasonPrefix]).toEqual([
      "AGENT_UNRESOLVED_REASON_PREFIX", "AGENT_NOT_EXACT_QUALIFIED_REASON_PREFIX", "FLYING_TIME_UNDECLARED_REASON_PREFIX",
      "FLYING_TIME_DECLARED_TYPE_REASON_PREFIX", "FLYING_TIME_UE_ZERO_REASON_PREFIX"].map(name => pythonStringConstant(pythonSource, name)));
  });

  it.each(["row 345, type 7 with agent 0.4", "row 5073, type 2 with agent"] satisfies Rw7CastTimingCaseRow[])(
    "takes an authored FlyingTime as the offset, case row %s (q9)", async rowName => {
      const reference = agentNameOf(rowName), row = rw7CastTimingCases[rowName];
      const seconds = await hitOffsetSecondsOf(row.magicType, reference, [recordServing(reference, { status: "authored", seconds: row.agent!.flyingTimeSeconds })]);
      expect(seconds).toBeCloseTo(row.hitOffsetSeconds, f32Digits);
    });

  it("takes a class-default FlyingTime as the offset, a synthetic class-default provenance with the FlyingTime value of case row row 5073, type 2 with agent (q9)", async () => {
    const rowName = "row 5073, type 2 with agent", reference = agentNameOf(rowName), row = rw7CastTimingCases[rowName];
    const seconds = await hitOffsetSecondsOf(row.magicType, reference, [recordServing(reference,
      { status: "class-default", seconds: row.agent!.flyingTimeSeconds, declaringClass: skillAgentClassObject })]);
    expect(seconds).toBeCloseTo(row.hitOffsetSeconds, f32Digits);
  });

  it.each(["row 3167, type 2 with agent 0", "row 1403, type 11"] satisfies Rw7CastTimingCaseRow[])(
    "reads the ue-zero agent as FlyingTime 0, so off is 0.15 and not the MagicType table, case row %s (q9)", async rowName => {
      const reference = agentNameOf(rowName);
      const seconds = await hitOffsetSecondsOf(rw7CastTimingCases[rowName].magicType, reference, [recordServing(reference,
        { status: "absent", reason: `${skillEffectAgentFlyingTimeUeZeroReasonPrefix}${skillAgentClassObject}` })]);
      expect(seconds).toBeCloseTo(rw7CastTimingCases[rowName].hitOffsetSeconds, f32Digits);
    });

  it("gives MagicType 3 off 0 for a ue-zero agent, as the q9 pseudocode reads the agent branch", async () => {
    const seconds = await hitOffsetSecondsOf(rw7Q9PseudocodeZeroOffsetAgentMagicType, iceBoltDescription, [recordServing(iceBoltDescription,
      { status: "absent", reason: `${skillEffectAgentFlyingTimeUeZeroReasonPrefix}${skillAgentClassObject}` })]);
    expect(seconds).toBe(rw7Q9PseudocodeZeroOffsetSeconds);
  });

  it("reads the MagicType table for an agent that is not an exact qualified object, case row type 2, one slice (q9 unresolved[1])", async () => {
    const records = [recordServing(iceBoltDescription, { status: "absent", reason: `${skillEffectAgentNotExactQualifiedReasonPrefix}${iceBoltDescription}` },
      leafReferenceResolution)];
    expect(await hitOffsetAgentOfRecords(iceBoltDescription, records)).toEqual({ status: "resolved", agent: { status: "no-agent" } });
    expect(await hitOffsetSecondsOf(rw7CastTimingCases["type 2, one slice"].magicType, iceBoltDescription, records)).toBeCloseTo(rw7CastTimingCases["type 2, one slice"].hitOffsetSeconds, f32Digits);
  });

  it("keeps the named agent FlyingTime gap for a synthetic unresolved agent reference (q9)", async () => {
    const reference = syntheticUnresolvedAgentReference;
    const read = await hitOffsetAgentOfRecords(reference, [unresolvedSkillEffectAgentRecord(castSkill.skillId, castSkill.level, reference)]);
    expect(read).toEqual({ status: "resolved", agent: { status: "unserved", agent: reference } });
    expect(read.status === "resolved" && skillCastHitOffsetOf(servedIceBoltRow.cast_style, read.agent))
      .toEqual({ status: "gap", reason: `${skillCastAgentFlyingTimeUnservedGap}:${reference}` });
  });

  it.each([
    [skillEffectAgentFlyingTimeUndeclaredReasonPrefix, skillAgentClassObject], [skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix, "int"],
  ])("keeps the named gap when the agent class leaves FlyingTime unread (%s)", async (prefix, detail) => {
    expect(await hitOffsetAgentOfRecords(iceBoltDescription, [recordServing(iceBoltDescription, { status: "absent", reason: `${prefix}${detail}` })]))
      .toEqual({ status: "resolved", agent: { status: "unserved", agent: iceBoltDescription } });
  });

  it("keeps the named gap from the skillgrp description when the cast skill has no record or its record has no effectAgent", async () => {
    const unserved = { status: "resolved", agent: { status: "unserved", agent: iceBoltDescription } };
    expect(await hitOffsetAgentOfRecords(iceBoltDescription, [])).toEqual(unserved);
    expect(await hitOffsetAgentOfRecords(iceBoltDescription, [{ id: servedDescriptionActionRecordId(castSkill.skillId, castSkill.level) }])).toEqual(unserved);
  });

  it("reads no record for a skill without a description and refuses an agent skill when the cast skill index is refused", async () => {
    const refusedIndex: CastSkillIndexRead = { status: "refused", reason: "Cast skill index: an effect component record has no string id." };
    expect(await hitOffsetAgentOf(null, refusedIndex)).toEqual({ status: "resolved", agent: { status: "no-agent" } });
    expect(await hitOffsetAgentOf(iceBoltDescription, refusedIndex)).toEqual({ status: "unresolved", reason: refusedIndex.reason });
    expect(await servedSkillCastHitOffsetAgents(() => Promise.resolve({ status: "unresolved", reason: "skillgrp-not-in-catalog" }), refusedIndex)(1, 1))
      .toEqual({ status: "unresolved", reason: "skillgrp-not-in-catalog" });
  });

  it.each([
    ["an extra key", { ...recordServing(iceBoltDescription, { status: "authored", seconds: 0.4 }).effectAgent, rate: 1 }, "does not carry exactly"],
    ["a missing key", { reference: iceBoltDescription, flyingTime: { status: "authored", seconds: 0.4 } }, "does not carry exactly"],
    ["non-finite seconds", recordServing(iceBoltDescription, { status: "authored", seconds: Number.NaN }).effectAgent, "seconds is not a finite number"],
    ["text seconds", recordServing(iceBoltDescription, { status: "class-default", seconds: "0.4", declaringClass: skillAgentClassObject }).effectAgent,
      "seconds is not a finite number"],
    ["an unknown status", recordServing(iceBoltDescription, { status: "served", seconds: 0.4 }).effectAgent, "is not an authored, class-default or absent"],
    ["an extra flyingTime key", recordServing(iceBoltDescription, { status: "authored", seconds: 0.4, declaringClass: skillAgentClassObject }).effectAgent,
      "is not an authored, class-default or absent"],
    ["an unknown absent reason", recordServing(iceBoltDescription, { status: "absent", reason: "skill-effect-agent-flying-time-zero" }).effectAgent,
      "has no served absent prefix"],
    ["a reason naming another agent", recordServing(iceBoltDescription,
      { status: "absent", reason: `${skillEffectAgentNotExactQualifiedReasonPrefix}skill.el.1177` }).effectAgent, "does not name"],
    ["a reference other than the skillgrp description", recordServing("skill.el.1177", { status: "authored", seconds: 0.4 }).effectAgent,
      "is not the skillgrp description"],
    ...[skillEffectAgentFlyingTimeUeZeroReasonPrefix, skillEffectAgentFlyingTimeUndeclaredReasonPrefix, skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix]
      .map((prefix): RefusedEffectAgentCase => [`the bare reason ${prefix}`, recordServing(iceBoltDescription, { status: "absent", reason: prefix }).effectAgent,
        "names nothing after its prefix"]),
  ] satisfies RefusedEffectAgentCase[])("refuses a served effectAgent with %s", async (_label, effectAgent, problem) => {
    await expectRefusedEffectAgent(effectAgent, problem);
  });

  it.each([
    ["an authored FlyingTime of a leaf reference", recordServing(iceBoltDescription, { status: "authored", seconds: 0.4 }, leafReferenceResolution).effectAgent],
    ["a class-default FlyingTime of a leaf reference", recordServing(iceBoltDescription,
      { status: "class-default", seconds: 0.4, declaringClass: skillAgentClassObject }, leafReferenceResolution).effectAgent],
    ["a ue-zero FlyingTime of a leaf reference", recordServing(iceBoltDescription,
      { status: "absent", reason: `${skillEffectAgentFlyingTimeUeZeroReasonPrefix}${skillAgentClassObject}` }, leafReferenceResolution).effectAgent],
    ["an undeclared FlyingTime of a leaf reference", recordServing(iceBoltDescription,
      { status: "absent", reason: `${skillEffectAgentFlyingTimeUndeclaredReasonPrefix}${skillAgentClassObject}` }, leafReferenceResolution).effectAgent],
    ["a declared-type FlyingTime of a leaf reference", recordServing(iceBoltDescription,
      { status: "absent", reason: `${skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix}int` }, leafReferenceResolution).effectAgent],
    ["an authored FlyingTime without an object", { ...recordServing(iceBoltDescription, { status: "authored", seconds: 0.4 }).effectAgent, object: null }],
    ["an authored FlyingTime without a package", { ...recordServing(iceBoltDescription, { status: "authored", seconds: 0.4 }).effectAgent, package: null }],
    ["an authored FlyingTime without a package hash", { ...recordServing(iceBoltDescription, { status: "authored", seconds: 0.4 }).effectAgent,
      packageSha256: null }],
  ])("refuses %s, as plan 91 serves a FlyingTime only for an exact qualified object", async (_label, effectAgent) => {
    await expectRefusedEffectAgent(effectAgent, "serves a FlyingTime with resolution");
  });

  it.each([
    ["the exact qualified resolution", recordServing(iceBoltDescription, notExactQualifiedFlyingTime).effectAgent],
    ["a null resolution", { ...recordServing(iceBoltDescription, notExactQualifiedFlyingTime, leafReferenceResolution).effectAgent, resolution: null }],
  ])("refuses a not exact qualified agent with %s", async (_label, effectAgent) => {
    await expectRefusedEffectAgent(effectAgent, "serves a not exact qualified agent with resolution");
  });

  it.each(["resolution", "object", "package", "packageSha256"])("refuses an unresolved agent with a non-null %s", async field => {
    const { effectAgent } = unresolvedSkillEffectAgentRecord(castSkill.skillId, castSkill.level, iceBoltDescription);
    await expectRefusedEffectAgent({ ...effectAgent, [field]: leafReferenceResolution }, "serves an unresolved agent with a non-null");
  });
});
