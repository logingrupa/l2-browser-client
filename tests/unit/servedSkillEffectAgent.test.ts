import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  skillCastAgentFlyingTimeUnservedGap, skillCastHitOffsetOf, type SkillCastHitOffsetAgent, type SkillCastHitOffsetAgentRead,
} from "../../src/animation/skillCastHitOffset";
import { scheduleSkillCast, skillCastTypeZeroWithoutAgentSpawnTransientEffectUnportedGap, skillMagicTypeOfCastStyle } from "../../src/animation/skillCastSchedule";
import type { SkillDescriptionRead } from "../../src/assets/native/skillgrpCastColumns";
import { readCastSkillIndex, type CastSkillIndexRead } from "../../src/effects/castSkillIndex";
import {
  exactQualifiedEffectAgentResolution, servedSkillCastHitOffsetAgents, skillEffectAgentAbsentFromSkillUskReasonPrefix,
  skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix, skillEffectAgentFlyingTimeUeZeroReasonPrefix, skillEffectAgentFlyingTimeUndeclaredReasonPrefix,
  uniquePackageLeafReferenceEffectAgentResolution,
} from "../../src/effects/servedSkillEffectAgent";
import {
  rw7CastTimingCases, rw7CastTimingCasesSource, rw7Q9PseudocodeZeroOffsetAgentMagicType, rw7Q9PseudocodeZeroOffsetSeconds, type Rw7CastTimingCaseRow,
} from "./support/rw7CastTimingCases";
import {
  rw8NpcCastSlices, rw8Q1AgentsAbsentFromSkillUsk, rw8Q2NoAgentNpcCasts, rw8Q3IceBoltCast, rw8Q4AgentsLoadedFromAnotherGroup, rw8SkillAgentsSource,
  type Rw8AgentAbsentFromSkillUsk,
} from "./support/rw8SkillAgentCases";
import { servedIceBoltRow } from "./support/servedSkillgrpFixture";
import {
  absentFromSkillUskEffectAgentRecord, reaSkillAgentsSource, servedDescriptionActionRecordId, servedSkillEffectAgentRecord,
} from "./support/servedSkillEffectAgentFixture";

const skillAgentFlyingTimePythonPath = "scripts/actors/skill_agent_flying_time.py";
const packageResolverPythonPath = "scripts/native_catalog/unreal_class_sources.py";
const castSkill = { skillId: servedIceBoltRow.skill_id, level: servedIceBoltRow.skill_level };
const iceBoltDescription = servedIceBoltRow.description;
const skillAgentClassObject = "Engine.SkillVisualEffect";
const ueZeroFlyingTime = { status: "absent", reason: `${skillEffectAgentFlyingTimeUeZeroReasonPrefix}${skillAgentClassObject}` };
const noAgent: SkillCastHitOffsetAgent = { status: "no-agent" };
const absentIceBoltAgent = absentFromSkillUskEffectAgentRecord(castSkill.skillId, castSkill.level, iceBoltDescription).effectAgent;
const f32Digits = 6;
const typeZeroPacketHandlerMagicType = 0;
const rw8Q1SkillLevel = 1;

interface CastSkillKey {
  readonly skillId: number;
  readonly level: number;
}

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

function hitOffsetAgentOf(description: string | null, castSkillIndex: CastSkillIndexRead, skill: CastSkillKey = castSkill): Promise<SkillCastHitOffsetAgentRead> {
  return servedSkillCastHitOffsetAgents(descriptionRead(description), castSkillIndex)(skill.skillId, skill.level);
}

function hitOffsetAgentOfRecords(description: string, records: readonly unknown[], skill: CastSkillKey = castSkill): Promise<SkillCastHitOffsetAgentRead> {
  return hitOffsetAgentOf(description, readCastSkillIndex(records), skill);
}

function resolvedHitOffsetAgentOfAbsentAgent(reference: string, skill: CastSkillKey): Promise<SkillCastHitOffsetAgentRead> {
  return hitOffsetAgentOfRecords(reference, [absentFromSkillUskEffectAgentRecord(skill.skillId, skill.level, reference)], skill);
}

function agentAbsentFromSkillUskOfSkill(skillId: number): readonly [string, Rw8AgentAbsentFromSkillUsk] {
  const entry = Object.entries(rw8Q1AgentsAbsentFromSkillUsk).find(([, agent]) => agent.skills.some(agentSkillId => agentSkillId === skillId));
  if (entry === undefined) throw new Error(`RW-8 q1 names no agent absent from Skill.usk for skill ${skillId}.`);
  return entry;
}

function recordServing(reference: string, flyingTime: Readonly<Record<string, unknown>>, resolution?: string, object?: string) {
  return servedSkillEffectAgentRecord({ ...castSkill, reference, flyingTime, ...resolution === undefined ? {} : { resolution },
    ...object === undefined ? {} : { object } });
}

function tableHitOffsetSecondsOf(magicType: number): number {
  const hitOffset = skillCastHitOffsetOf(magicType, noAgent);
  if (hitOffset.status !== "resolved") throw new Error(hitOffset.reason);
  return hitOffset.hitOffsetSeconds;
}

async function hitOffsetSecondsOf(magicType: number, description: string, records: readonly unknown[]): Promise<number> {
  const read = await hitOffsetAgentOfRecords(description, records);
  if (read.status !== "resolved") throw new Error(read.reason);
  const hitOffset = skillCastHitOffsetOf(magicType, read.agent);
  if (hitOffset.status !== "resolved") throw new Error(hitOffset.reason);
  return hitOffset.hitOffsetSeconds;
}

type RefusedEffectAgentCase = [label: string, effectAgent: unknown, problem: string];

async function expectRefusedEffectAgent(effectAgent: unknown, problem: string): Promise<void> {
  const id = servedDescriptionActionRecordId(castSkill.skillId, castSkill.level);
  const read = await hitOffsetAgentOfRecords(iceBoltDescription, [{ id, effectAgent }]);
  expect(read).toEqual({ status: "unresolved", reason: expect.stringContaining(`Served effect component record ${id} effectAgent`) });
  expect(read.status === "unresolved" && read.reason).toContain(problem);
}

describe(`served skill effect agent FlyingTime (${rw7CastTimingCasesSource}, ${reaSkillAgentsSource}, ${rw8SkillAgentsSource})`, () => {
  it("pins the absent reason prefixes to the plan 91 Python constants", () => {
    const pythonSource = readFileSync(skillAgentFlyingTimePythonPath, "utf-8");
    expect([skillEffectAgentAbsentFromSkillUskReasonPrefix, skillEffectAgentFlyingTimeUndeclaredReasonPrefix,
      skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix, skillEffectAgentFlyingTimeUeZeroReasonPrefix]).toEqual([
      "AGENT_ABSENT_FROM_SKILL_USK_REASON_PREFIX", "FLYING_TIME_UNDECLARED_REASON_PREFIX", "FLYING_TIME_DECLARED_TYPE_REASON_PREFIX",
      "FLYING_TIME_UE_ZERO_REASON_PREFIX"].map(name => pythonStringConstant(pythonSource, name)));
  });

  it("pins the two resolutions that serve a FlyingTime to the package resolver the plan 91 agent reader calls", () => {
    const resolverSource = readFileSync(packageResolverPythonPath, "utf-8");
    expect([...resolverSource.matchAll(/^ +resolution = '([^']*)'\r?$/gm)].map(match => match[1]))
      .toEqual([exactQualifiedEffectAgentResolution, uniquePackageLeafReferenceEffectAgentResolution]);
  });

  it.each(["row 345, type 7 with agent 0.4", "row 5073, type 2 with agent"] satisfies Rw7CastTimingCaseRow[])(
    "takes an authored FlyingTime as the offset, case row %s (RW-7 q9)", async rowName => {
      const reference = agentNameOf(rowName), row = rw7CastTimingCases[rowName];
      const seconds = await hitOffsetSecondsOf(row.magicType, reference, [recordServing(reference, { status: "authored", seconds: row.agent!.flyingTimeSeconds })]);
      expect(seconds).toBeCloseTo(row.hitOffsetSeconds, f32Digits);
    });

  it("takes a class-default FlyingTime as the offset, a synthetic class-default provenance with the FlyingTime value of case row row 5073, type 2 with agent (RW-7 q9)", async () => {
    const rowName = "row 5073, type 2 with agent", reference = agentNameOf(rowName), row = rw7CastTimingCases[rowName];
    const seconds = await hitOffsetSecondsOf(row.magicType, reference, [recordServing(reference,
      { status: "class-default", seconds: row.agent!.flyingTimeSeconds, declaringClass: skillAgentClassObject })]);
    expect(seconds).toBeCloseTo(row.hitOffsetSeconds, f32Digits);
  });

  it.each(["row 3167, type 2 with agent 0", "row 1403, type 11"] satisfies Rw7CastTimingCaseRow[])(
    "reads the ue-zero agent as FlyingTime 0, so off is 0.15 and not the MagicType table, case row %s (RW-7 q9)", async rowName => {
      const reference = agentNameOf(rowName);
      const seconds = await hitOffsetSecondsOf(rw7CastTimingCases[rowName].magicType, reference, [recordServing(reference, ueZeroFlyingTime)]);
      expect(seconds).toBeCloseTo(rw7CastTimingCases[rowName].hitOffsetSeconds, f32Digits);
    });

  it("gives MagicType 3 off 0 for a ue-zero agent, as the RW-7 q9 pseudocode reads the agent branch", async () => {
    const seconds = await hitOffsetSecondsOf(rw7Q9PseudocodeZeroOffsetAgentMagicType, iceBoltDescription, [recordServing(iceBoltDescription, ueZeroFlyingTime)]);
    expect(seconds).toBe(rw7Q9PseudocodeZeroOffsetSeconds);
  });

  it("reads the exact Ice Bolt export Skill.el.1184, which stores no FlyingTime, as FlyingTime 0 and off 0.15 (RW-8 q3)", async () => {
    expect(iceBoltDescription.toLowerCase()).toBe(rw8Q3IceBoltCast.agentObject.toLowerCase());
    const records = [recordServing(iceBoltDescription, ueZeroFlyingTime, exactQualifiedEffectAgentResolution, rw8Q3IceBoltCast.agentObject)];
    expect(await hitOffsetAgentOfRecords(iceBoltDescription, records))
      .toEqual({ status: "resolved", agent: { status: "flying-time", flyingTimeSeconds: rw8Q3IceBoltCast.agentFlyingTimeSeconds } });
    expect(await hitOffsetSecondsOf(rw8Q3IceBoltCast.magicType, iceBoltDescription, records)).toBeCloseTo(rw8Q3IceBoltCast.hitOffsetSeconds, f32Digits);
  });

  it.each(Object.entries(rw8Q4AgentsLoadedFromAnotherGroup).filter(([, agent]) => !agent.magicTypes.some(magicType => magicType === typeZeroPacketHandlerMagicType)))(
    "takes the FlyingTime of %s, loaded by its last name part from another group, which gives the table offset of its MagicType (RW-8 q4)",
    async (reference, agent) => {
      const records = [recordServing(reference, ueZeroFlyingTime, uniquePackageLeafReferenceEffectAgentResolution, agent.object)];
      expect(await hitOffsetAgentOfRecords(reference, records))
        .toEqual({ status: "resolved", agent: { status: "flying-time", flyingTimeSeconds: agent.flyingTimeSeconds } });
      for (const magicType of agent.magicTypes) expect(await hitOffsetSecondsOf(magicType, reference, records)).toBe(tableHitOffsetSecondsOf(magicType));
    });

  it.each(Object.entries(rw8Q1AgentsAbsentFromSkillUsk))("serves no agent on each skill of %s, absent from Skill.usk (RW-8 q1)", async (reference, agent) => {
    for (const skillId of agent.skills) {
      expect(await resolvedHitOffsetAgentOfAbsentAgent(reference, { skillId, level: rw8Q1SkillLevel })).toEqual({ status: "resolved", agent: noAgent });
    }
  });

  it.each(Object.entries(rw8Q1AgentsAbsentFromSkillUsk).filter(([, agent]) => agent.magicType === typeZeroPacketHandlerMagicType))(
    "refuses each type 0 skill of %s, absent from Skill.usk, on the unported SpawnNTransientEffect route (RW-8 q1, q2)", async (reference, agent) => {
      for (const skillId of agent.skills) {
        const read = await resolvedHitOffsetAgentOfAbsentAgent(reference, { skillId, level: rw8Q1SkillLevel });
        expect(read.status === "resolved" && skillMagicTypeOfCastStyle(agent.magicType, read.agent))
          .toEqual({ status: "refused", reason: `skill-cast-init-refused:cast-style-0:${skillCastTypeZeroWithoutAgentSpawnTransientEffectUnportedGap}` });
      }
    });

  it.each(Object.entries(rw8Q2NoAgentNpcCasts))(
    "schedules the no-agent cast %s of its q1 agent at the live rate, due and shot due, with off 0.15 from the MagicType table (RW-8 q1, q2)",
    async (_cast, npcCast) => {
      const [reference, agent] = agentAbsentFromSkillUskOfSkill(npcCast.skillId);
      expect(agent.magicType).toBe(npcCast.magicType);
      const read = await resolvedHitOffsetAgentOfAbsentAgent(reference, npcCast);
      if (read.status !== "resolved") throw new Error(read.reason);
      const scheduled = scheduleSkillCast(rw8NpcCastSlices(npcCast.clip), { hitTimeSeconds: npcCast.hitTimeSeconds, magicType: agent.magicType,
        castSpeedRate: npcCast.castSpeedRate, hitOffsetAgent: read.agent });
      expect(scheduled).toMatchObject({ status: "scheduled", schedule: { hitOffsetSeconds: Math.fround(npcCast.hitOffsetSeconds), magicSpeed: npcCast.rate,
        aniDuesSeconds: [npcCast.dueSeconds], shotTimeSeconds: npcCast.shotDueSeconds, lastShotName: `AnimNotify_AttackShot ${npcCast.clip.attackShotObject}` } });
    });

  it.each([
    [skillEffectAgentFlyingTimeUndeclaredReasonPrefix, skillAgentClassObject, exactQualifiedEffectAgentResolution],
    [skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix, "int", exactQualifiedEffectAgentResolution],
    [skillEffectAgentFlyingTimeUndeclaredReasonPrefix, skillAgentClassObject, uniquePackageLeafReferenceEffectAgentResolution],
  ])("keeps the named gap when the agent class leaves FlyingTime unread (%s, %s, %s)", async (prefix, detail, resolution) => {
    const read = await hitOffsetAgentOfRecords(iceBoltDescription, [recordServing(iceBoltDescription, { status: "absent", reason: `${prefix}${detail}` }, resolution)]);
    expect(read).toEqual({ status: "resolved", agent: { status: "unserved", agent: iceBoltDescription } });
    expect(read.status === "resolved" && skillCastHitOffsetOf(servedIceBoltRow.cast_style, read.agent))
      .toEqual({ status: "gap", reason: `${skillCastAgentFlyingTimeUnservedGap}:${iceBoltDescription}` });
  });

  it("keeps the named gap from the skillgrp description when the cast skill has no record or its record has no effectAgent", async () => {
    const unserved = { status: "resolved", agent: { status: "unserved", agent: iceBoltDescription } };
    expect(await hitOffsetAgentOfRecords(iceBoltDescription, [])).toEqual(unserved);
    expect(await hitOffsetAgentOfRecords(iceBoltDescription, [{ id: servedDescriptionActionRecordId(castSkill.skillId, castSkill.level) }])).toEqual(unserved);
  });

  it("reads no record for a skill without a description and refuses an agent skill when the cast skill index is refused", async () => {
    const refusedIndex: CastSkillIndexRead = { status: "refused", reason: "Cast skill index: an effect component record has no string id." };
    expect(await hitOffsetAgentOf(null, refusedIndex)).toEqual({ status: "resolved", agent: noAgent });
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
    ["a deleted unresolved reason", { ...absentIceBoltAgent, flyingTime: { status: "absent", reason: `skill-effect-agent-unresolved:${iceBoltDescription}` } },
      "has no served absent prefix"],
    ["an absent reason naming another agent", { ...absentFromSkillUskEffectAgentRecord(castSkill.skillId, castSkill.level, "skill.el.1177").effectAgent,
      reference: iceBoltDescription }, "does not name"],
    ["a reference other than the skillgrp description", recordServing("skill.el.1177", { status: "authored", seconds: 0.4 }).effectAgent,
      "is not the skillgrp description"],
    ["an exact qualified object other than its reference", recordServing(iceBoltDescription, ueZeroFlyingTime, exactQualifiedEffectAgentResolution,
      "Skill.other.9").effectAgent, "that is not the reference"],
    ["a leaf reference object of another last name part", recordServing(iceBoltDescription, ueZeroFlyingTime, uniquePackageLeafReferenceEffectAgentResolution,
      "Skill.wh.1185").effectAgent, "whose last name part is not that of the reference"],
    ...[skillEffectAgentFlyingTimeUeZeroReasonPrefix, skillEffectAgentFlyingTimeUndeclaredReasonPrefix, skillEffectAgentFlyingTimeDeclaredTypeReasonPrefix]
      .map((prefix): RefusedEffectAgentCase => [`the bare reason ${prefix}`, recordServing(iceBoltDescription, { status: "absent", reason: prefix }).effectAgent,
        "names nothing after its prefix"]),
  ] satisfies RefusedEffectAgentCase[])("refuses a served effectAgent with %s", async (_label, effectAgent, problem) => {
    await expectRefusedEffectAgent(effectAgent, problem);
  });

  it.each([
    ["an authored FlyingTime without a resolution", { ...recordServing(iceBoltDescription, { status: "authored", seconds: 0.4 }).effectAgent, resolution: null }],
    ["an authored FlyingTime of an unknown resolution", recordServing(iceBoltDescription, { status: "authored", seconds: 0.4 }, "package-leaf-guess").effectAgent],
    ["a ue-zero FlyingTime of a leaf reference without an object", { ...recordServing(iceBoltDescription, ueZeroFlyingTime,
      uniquePackageLeafReferenceEffectAgentResolution).effectAgent, object: null }],
    ["an authored FlyingTime without a package", { ...recordServing(iceBoltDescription, { status: "authored", seconds: 0.4 }).effectAgent, package: null }],
    ["an authored FlyingTime without a package hash", { ...recordServing(iceBoltDescription, { status: "authored", seconds: 0.4 }).effectAgent,
      packageSha256: null }],
  ])("refuses %s, as plan 91 serves a FlyingTime only for an agent the resolver loaded", async (_label, effectAgent) => {
    await expectRefusedEffectAgent(effectAgent, "serves a FlyingTime with resolution");
  });

  it.each(["resolution", "object", "package", "packageSha256"])("refuses an agent absent from Skill.usk with a non-null %s", async field => {
    await expectRefusedEffectAgent({ ...absentIceBoltAgent, [field]: uniquePackageLeafReferenceEffectAgentResolution }, "serves an agent absent from Skill.usk with a non-null");
  });
});
