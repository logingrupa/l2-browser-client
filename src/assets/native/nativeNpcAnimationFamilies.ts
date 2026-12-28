import { foldAsciiCase } from "../../shared/foldAsciiCase";
import { hasExactKeys } from "../../scene/world/nativeManifestRecordGuards";
import {
  parseNativeAnimationRateArrays, parseNativeAnimationRateReaders, requireAnimationRateAbsentValueReadAsOne, servedAnimationRateArrayNames,
  unreadAnimationRateRowReasons, type NativeAnimationRateReader, type NativeAnimationRates,
} from "./nativeProfileAnimationRates";

export const characterAnimationFamilyRecipePath = "recipes/actors/character-animation-families.json";
export const characterAnimationFamilyWeaponTypes = ["WT_HAND", "WT_1HS", "WT_2HS", "WT_DUAL", "WT_POLE", "WT_BOW", "WT_THROW", "WT_DUALFIST"] as const;
export const maximumServedAnimationFamilies = 64;
export const npcAnimationFamiliesUnservedGap = "npc-animation-families-unserved";

export const animationFamilyKeyAbsentReason = "animation-family-key-absent";
export const animationFamilySectionMissingReason = "animation-family-section-missing";
export const animationFamilyLocalizationAbsentReason = "animation-family-localization-absent";
const animationFamilySectionRefusedReasonPrefix = "animation-family-section-refused:";
const unreadSectionRowReasons: ReadonlySet<string> = new Set(["section-row-outside-family-recipe", "animation-family-row-past-weapon-types",
  "animation-family-row-without-index", "animation-family-row-empty", ...unreadAnimationRateRowReasons]);
const localizationFooterDecisions: ReadonlySet<string> = new Set(["stripped-crc-match", "kept-as-text"]);

const sha256Pattern = /^[a-f0-9]{64}$/;
const familyNamePattern = /^[A-Za-z][A-Za-z0-9_]*$/;

interface NativeAnimationFamilyRecipeIdentity {
  readonly recipe: string;
  readonly recipeSha256: string;
  readonly weaponTypes: readonly string[];
  readonly families: readonly string[];
  readonly rateReaders: readonly NativeAnimationRateReader[];
}

interface NativeClassLocalizationSource {
  readonly path: string;
  readonly sha256: string;
}

interface NativeAnimationFamilySlot {
  readonly index: number;
  readonly value: string;
  readonly line: number;
}

interface NativeAnimationFamilyGap {
  readonly family: string;
  readonly reason: string;
}

interface NativeUnreadSectionRow {
  readonly key: string;
  readonly line: number;
  readonly reason: string;
}

export interface NativeNpcAnimationFamilies {
  readonly source: NativeClassLocalizationSource | null;
  readonly section: string;
  readonly families: Readonly<Record<string, readonly NativeAnimationFamilySlot[]>>;
  readonly gaps: readonly NativeAnimationFamilyGap[];
  readonly unreadRows: readonly NativeUnreadSectionRow[];
}

export interface NativeServedClassLocalizations {
  readonly recipe: NativeAnimationFamilyRecipeIdentity;
  readonly footerDecisionOfSource: ReadonlyMap<string, string>;
}

function refuse(message: string): never {
  throw new Error(`Native NPC animation families ${message}.`);
}

function exactRecord(value: unknown, fields: readonly string[], optionalFields: readonly string[], label: string): Record<string, unknown> {
  if (!hasExactKeys(value, fields, optionalFields)) refuse(`${label} must be an object holding exactly ${[...fields, ...optionalFields].join(", ")}`);
  return value;
}

function sameNameIgnoringAsciiCase(served: unknown, expected: string): served is string {
  return typeof served === "string" && foldAsciiCase(served) === foldAsciiCase(expected);
}

function nonEmptyText(value: unknown, label: string, maximumLength = 512): string {
  if (typeof value !== "string" || !value || value.length > maximumLength) refuse(`${label} is not a non-empty string`);
  return value;
}

function positiveLine(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0 || (value as number) > 2 ** 31 - 1) refuse(`${label} line is invalid`);
  return value as number;
}

export function parseNativeAnimationFamilyRecipeIdentity(value: unknown): NativeAnimationFamilyRecipeIdentity {
  const header = exactRecord(value, ["recipe", "recipeSha256", "weaponTypes", "families", "rates", "absentRate"], [], "recipe identity");
  if (header.recipe !== characterAnimationFamilyRecipePath) refuse(`recipe must be ${characterAnimationFamilyRecipePath}`);
  if (typeof header.recipeSha256 !== "string" || !sha256Pattern.test(header.recipeSha256)) refuse("recipe sha256 is invalid");
  const weaponTypes = header.weaponTypes;
  if (!Array.isArray(weaponTypes) || weaponTypes.length !== characterAnimationFamilyWeaponTypes.length ||
    weaponTypes.some((weaponType, index) => weaponType !== characterAnimationFamilyWeaponTypes[index])) {
    refuse(`weapon types must be ${characterAnimationFamilyWeaponTypes.join(", ")}`);
  }
  const families = header.families;
  if (!Array.isArray(families) || !families.length || families.length > maximumServedAnimationFamilies ||
    families.some(family => typeof family !== "string" || !familyNamePattern.test(family)) || new Set(families).size !== families.length) {
    refuse(`families must be 1 to ${maximumServedAnimationFamilies} unique names`);
  }
  requireAnimationRateAbsentValueReadAsOne(header.absentRate, "Native NPC");
  return { recipe: characterAnimationFamilyRecipePath, recipeSha256: header.recipeSha256, weaponTypes: [...characterAnimationFamilyWeaponTypes],
    families: families as string[], rateReaders: parseNativeAnimationRateReaders(header.rates, "Native NPC") };
}

export function servedClassLocalizationFooterDecisions(sourceFiles: unknown): ReadonlyMap<string, string> {
  if (!Array.isArray(sourceFiles)) refuse("manifest sourceFiles are missing");
  const decisions = new Map<string, string>();
  for (const sourceFile of sourceFiles as unknown[]) {
    if (!sourceFile || typeof sourceFile !== "object" || Array.isArray(sourceFile)) refuse("manifest source file is not an object");
    const { path, sha256, footer } = sourceFile as Record<string, unknown>;
    if (footer === undefined) continue;
    if (typeof path !== "string" || typeof sha256 !== "string" || !sha256Pattern.test(sha256)) refuse("class localization source file is invalid");
    const { decision, reason } = exactRecord(footer, ["decision", "reason"], ["bytes", "computedCrc32Hex", "hex", "nativeFooterTextJoinsLastLine",
      "offset", "storedCrc32Hex"], `footer of ${path}`);
    if (typeof decision !== "string" || !localizationFooterDecisions.has(decision)) refuse(`footer decision of ${path} is unknown`);
    if (decision === "kept-as-text" ? typeof reason !== "string" || !reason : reason !== null) refuse(`footer reason of ${path} disagrees with its decision`);
    decisions.set(`${path}\n${sha256}`, decision);
  }
  return decisions;
}

function parseLocalizationSource(value: unknown, actorClass: string, localizations: NativeServedClassLocalizations): NativeClassLocalizationSource | null {
  if (value === null) return null;
  const { path, sha256 } = exactRecord(value, ["path", "sha256"], [], "source");
  const expectedPath = `system/${actorClass.slice(0, actorClass.indexOf("."))}.int`;
  if (!sameNameIgnoringAsciiCase(path, expectedPath)) refuse(`source of ${actorClass} must be ${expectedPath} ignoring ASCII case`);
  if (typeof sha256 !== "string" || !sha256Pattern.test(sha256)) refuse(`source sha256 of ${actorClass} is invalid`);
  if (!localizations.footerDecisionOfSource.has(`${path}\n${sha256}`)) refuse(`source ${path} of ${actorClass} has no served footer decision`);
  return { path, sha256 };
}

function parseFamilySlots(value: unknown, family: string, weaponTypeCount: number): readonly NativeAnimationFamilySlot[] {
  if (!Array.isArray(value) || !value.length || value.length > weaponTypeCount) refuse(`family ${family} slots are invalid`);
  let previousIndex = -1;
  return (value as unknown[]).map(slotValue => {
    const slot = exactRecord(slotValue, ["index", "value", "line"], [], `family ${family} slot`);
    if (!Number.isSafeInteger(slot.index) || (slot.index as number) <= previousIndex || (slot.index as number) >= weaponTypeCount) {
      refuse(`family ${family} slot index is outside the weapon types or out of order`);
    }
    previousIndex = slot.index as number;
    return { index: previousIndex, value: nonEmptyText(slot.value, `family ${family} value`, 128), line: positiveLine(slot.line, `family ${family}`) };
  });
}

function isFamilyGapReason(reason: string): boolean {
  return reason === animationFamilyKeyAbsentReason || reason === animationFamilySectionMissingReason ||
    reason === animationFamilyLocalizationAbsentReason || (reason.startsWith(animationFamilySectionRefusedReasonPrefix) &&
      reason.length > animationFamilySectionRefusedReasonPrefix.length);
}

function parseFamilyGaps(value: unknown, families: Readonly<Record<string, unknown>>, source: NativeClassLocalizationSource | null,
  recipe: NativeAnimationFamilyRecipeIdentity): readonly NativeAnimationFamilyGap[] {
  if (!Array.isArray(value)) refuse("gaps are not a list");
  const gaps = (value as unknown[]).map(gapValue => {
    const gap = exactRecord(gapValue, ["family", "reason"], [], "gap");
    const reason = nonEmptyText(gap.reason, "gap reason");
    if (!isFamilyGapReason(reason)) refuse(`gap reason ${reason} is unknown`);
    return { family: nonEmptyText(gap.family, "gap family", 128), reason };
  });
  const covered = [...Object.keys(families), ...gaps.map(gap => gap.family)];
  if (covered.length !== recipe.families.length || recipe.families.some(family => !covered.includes(family))) {
    refuse("families and gaps must name every recipe family once");
  }
  const servesFamilies = Object.keys(families).length > 0, reasons = new Set(gaps.map(gap => gap.reason));
  if (servesFamilies && [...reasons].some(reason => reason !== animationFamilyKeyAbsentReason)) refuse("a served section names a section gap");
  if (!servesFamilies && reasons.size !== 1) refuse("a section without families must name one gap reason for every family");
  if ((source === null) !== reasons.has(animationFamilyLocalizationAbsentReason)) refuse("the localization gap disagrees with the source");
  return gaps;
}

function parseUnreadRows(value: unknown, servedLines: ReadonlySet<number>): readonly NativeUnreadSectionRow[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.length) refuse("unreadRows must be a non-empty list when present");
  const lines = new Set<number>();
  return (value as unknown[]).map(rowValue => {
    const row = exactRecord(rowValue, ["key", "line", "reason"], [], "unread row");
    const line = positiveLine(row.line, "unread row");
    if (lines.has(line) || servedLines.has(line)) refuse(`unread row line ${line} is duplicated or served`);
    lines.add(line);
    const reason = nonEmptyText(row.reason, "unread row reason");
    if (!unreadSectionRowReasons.has(reason)) refuse(`unread row reason ${reason} is unknown`);
    return { key: nonEmptyText(row.key, "unread row key", 128), line, reason };
  });
}

export function parseNativeNpcAnimationFamilies(value: unknown, actorClass: string, localizations: NativeServedClassLocalizations): NativeNpcAnimationFamilies {
  const served = exactRecord(value, ["source", "section", "families", "gaps"], ["unreadRows"], `of ${actorClass}`);
  const expectedSection = actorClass.slice(actorClass.indexOf(".") + 1);
  const section = served.section;
  if (!sameNameIgnoringAsciiCase(section, expectedSection)) refuse(`section of ${actorClass} must be ${expectedSection} ignoring ASCII case`);
  const source = parseLocalizationSource(served.source, actorClass, localizations);
  const familyRecord = exactRecord(served.families, [], localizations.recipe.families, `families of ${actorClass}`);
  const families = Object.fromEntries(Object.entries(familyRecord).map(([family, slots]) =>
    [family, parseFamilySlots(slots, family, localizations.recipe.weaponTypes.length)] as const));
  const gaps = parseFamilyGaps(served.gaps, families, source, localizations.recipe);
  const servedLines = new Set(Object.values(families).flatMap(slots => slots.map(slot => slot.line)));
  if (source === null && (Object.keys(families).length || served.unreadRows !== undefined)) refuse(`${actorClass} serves rows without a source`);
  return { source, section, families, gaps, unreadRows: parseUnreadRows(served.unreadRows, servedLines) };
}

type NativeNpcAnimationRatesOrGap =
  | { readonly status: "served"; readonly animationRates: NativeAnimationRates }
  | { readonly status: "gap"; readonly reason: string };

export function parseNativeNpcAnimationRates(value: unknown, actorClass: string, families: NativeNpcAnimationFamilies): NativeNpcAnimationRatesOrGap {
  const servesGaps = value !== null && typeof value === "object" && Object.hasOwn(value, "gaps");
  const served = exactRecord(value, ["source", "section", "arrays"], servesGaps ? ["gaps"] : [], `rates of ${actorClass}`);
  const servedSource = served.source === null ? null : exactRecord(served.source, ["path", "sha256"], [], `rate source of ${actorClass}`);
  const sameSource = servedSource === null ? families.source === null
    : families.source !== null && servedSource.path === families.source.path && servedSource.sha256 === families.source.sha256;
  if (!sameSource || served.section !== families.section) refuse(`rates of ${actorClass} name another source or section than its families`);
  if (!servesGaps) {
    if (families.source === null) refuse(`rates of ${actorClass} serve arrays without a source`);
    return { status: "served", animationRates: { source: families.source, section: families.section,
      arrays: parseNativeAnimationRateArrays(served.arrays, `Native NPC ${actorClass}`) } };
  }
  exactRecord(served.arrays, [], [], `rate arrays of ${actorClass}`);
  if (!Array.isArray(served.gaps) || served.gaps.length !== servedAnimationRateArrayNames.length) refuse(`rate gaps of ${actorClass} must name every rate array`);
  const gaps = (served.gaps as unknown[]).map(gap => exactRecord(gap, ["array", "reason"], [], `rate gap of ${actorClass}`));
  const familyGapReasons = new Set(families.gaps.map(gap => gap.reason));
  const reason = gaps[0]!.reason;
  if (Object.keys(families.families).length || typeof reason !== "string" || familyGapReasons.size !== 1 || !familyGapReasons.has(reason) ||
    gaps.some((gap, position) => gap.array !== servedAnimationRateArrayNames[position] || gap.reason !== reason)) {
    refuse(`rate gaps of ${actorClass} disagree with its section gap`);
  }
  return { status: "gap", reason };
}
