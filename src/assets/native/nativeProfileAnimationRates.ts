import { hasExactKeys } from "../../scene/world/nativeManifestRecordGuards";

export const servedAnimationRateArrayNames = ["Atk01AnimRate", "Atk02AnimRate", "Atk03AnimRate", "RunAnimRate", "WalkAnimRate"] as const;
type ServedAnimationRateArrayName = (typeof servedAnimationRateArrayNames)[number];
const servedAnimationRateWeaponTypeCount = 8;
const animationRateRowAbsentReason = "animation-rate-row-absent";
export const animationRateValueUnparsedReason = "animation-rate-value-unparsed";
export const profileAnimationRatesUnservedGap = "profile-animation-rates-unserved";
export const unreadAnimationRateRowReasons: readonly string[] = ["animation-rate-row-without-index", "animation-rate-row-past-weapon-types",
  animationRateValueUnparsedReason];

const sha256Pattern = /^[a-f0-9]{64}$/;
const plainDecimalPattern = /^[0-9]+(?:\.[0-9]+)?$/;
const hexAddressPattern = /^0x[0-9a-f]+$/;
const answerOfRateArray: Readonly<Record<ServedAnimationRateArrayName, string>> = {
  Atk01AnimRate: "AR-1 q1", Atk02AnimRate: "AR-1 q1", Atk03AnimRate: "AR-1 q1", RunAnimRate: "RW-2 q4", WalkAnimRate: "RW-2 q4",
};

interface NativeAnimationRateSource {
  readonly path: string;
  readonly sha256: string;
}

interface NativeAnimationRateRow {
  readonly index: number;
  readonly key: string;
  readonly text: string;
  readonly line: number;
  readonly reason?: typeof animationRateValueUnparsedReason;
}

interface NativeAnimationRateArray {
  readonly values: readonly (number | null)[];
  readonly rows: readonly NativeAnimationRateRow[];
  readonly absent: { readonly indexes: readonly number[]; readonly reason: typeof animationRateRowAbsentReason };
}

export interface NativeAnimationRates {
  readonly source: NativeAnimationRateSource;
  readonly section: string;
  readonly arrays: Readonly<Record<ServedAnimationRateArrayName, NativeAnimationRateArray>>;
}

export interface NativeAnimationRateReader {
  readonly array: ServedAnimationRateArrayName;
  readonly answer: string;
  readonly getter: string;
  readonly address: string;
  readonly offset: string;
  readonly selectorOffset: string;
}

function refuse(owner: string, message: string): never {
  throw new Error(`${owner} animation rates ${message}.`);
}

function exactRecord(value: unknown, fields: readonly string[], optionalFields: readonly string[], owner: string, label: string): Record<string, unknown> {
  if (!hasExactKeys(value, fields, optionalFields)) refuse(owner, `${label} must be an object holding exactly ${[...fields, ...optionalFields].join(", ")}`);
  return value;
}

function parseNativeAnimationRateSource(value: unknown, owner: string): NativeAnimationRateSource {
  const { path, sha256 } = exactRecord(value, ["path", "sha256"], [], owner, "source");
  if (typeof path !== "string" || !path || path.length > 512 || typeof sha256 !== "string" || !sha256Pattern.test(sha256)) {
    refuse(owner, "source must name a path and its sha256");
  }
  return { path, sha256 };
}

function parseRateRow(value: unknown, values: readonly unknown[], owner: string, array: string): NativeAnimationRateRow {
  const row = exactRecord(value, ["index", "key", "text", "line"], ["reason"], owner, `${array} row`);
  const { index, key, text, line, reason } = row;
  if (!Number.isSafeInteger(index) || (index as number) < 0 || (index as number) >= servedAnimationRateWeaponTypeCount) refuse(owner, `${array} row index is outside the weapon types`);
  if (typeof key !== "string" || !key || key.length > 128 || typeof text !== "string") refuse(owner, `${array} row key or text is invalid`);
  if (!Number.isSafeInteger(line) || (line as number) <= 0 || (line as number) > 2 ** 31 - 1) refuse(owner, `${array} row line is invalid`);
  const slotValue = values[index as number];
  if (reason === undefined) {
    if (!plainDecimalPattern.test(text) || slotValue !== Number(text)) refuse(owner, `${array}[${String(index)}] value differs from its row text`);
    return { index: index as number, key, text, line: line as number };
  }
  if (reason !== animationRateValueUnparsedReason || plainDecimalPattern.test(text) || slotValue !== null) {
    refuse(owner, `${array}[${String(index)}] unparsed row disagrees with its value`);
  }
  return { index: index as number, key, text, line: line as number, reason: animationRateValueUnparsedReason };
}

function parseRateArray(value: unknown, owner: string, array: ServedAnimationRateArrayName): NativeAnimationRateArray {
  const served = exactRecord(value, ["values", "rows", "absent"], [], owner, array);
  const values = served.values;
  if (!Array.isArray(values) || values.length !== servedAnimationRateWeaponTypeCount ||
    values.some(rate => rate !== null && (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0))) {
    refuse(owner, `${array} must hold ${servedAnimationRateWeaponTypeCount} finite non-negative values or null`);
  }
  if (!Array.isArray(served.rows)) refuse(owner, `${array} rows are not a list`);
  const rows = (served.rows as unknown[]).map(row => parseRateRow(row, values, owner, array));
  const absent = exactRecord(served.absent, ["indexes", "reason"], [], owner, `${array} absent slots`);
  if (absent.reason !== animationRateRowAbsentReason || !Array.isArray(absent.indexes)) refuse(owner, `${array} absent slots must name ${animationRateRowAbsentReason}`);
  const absentIndexes = absent.indexes as unknown[];
  if (absentIndexes.some(index => !Number.isSafeInteger(index) || values[index as number] !== 0)) refuse(owner, `${array} absent slot is not a served 0`);
  const slots = [...rows.map(row => row.index), ...(absentIndexes as number[])].sort((first, second) => first - second);
  if (slots.length !== servedAnimationRateWeaponTypeCount || slots.some((slot, position) => slot !== position)) {
    refuse(owner, `${array} rows and absent slots must cover each weapon type once`);
  }
  return { values: values as (number | null)[], rows, absent: { indexes: absentIndexes as number[], reason: animationRateRowAbsentReason } };
}

export function parseNativeAnimationRateArrays(value: unknown, owner: string): NativeAnimationRates["arrays"] {
  const arrays = exactRecord(value, servedAnimationRateArrayNames, [], owner, "arrays");
  return Object.fromEntries(servedAnimationRateArrayNames.map(array => [array, parseRateArray(arrays[array], owner, array)] as const)) as
    NativeAnimationRates["arrays"];
}

export function parseNativeAnimationRates(value: unknown, owner: string): NativeAnimationRates {
  const served = exactRecord(value, ["source", "section", "arrays"], [], owner, "record");
  if (typeof served.section !== "string" || !served.section || served.section.length > 128) refuse(owner, "section is invalid");
  return { source: parseNativeAnimationRateSource(served.source, owner), section: served.section, arrays: parseNativeAnimationRateArrays(served.arrays, owner) };
}

export function parseNativeAnimationRateReaders(value: unknown, owner: string): readonly NativeAnimationRateReader[] {
  if (!Array.isArray(value) || value.length !== servedAnimationRateArrayNames.length) refuse(owner, `readers must be ${servedAnimationRateArrayNames.join(", ")}`);
  return servedAnimationRateArrayNames.map((array, position) => {
    const reader = exactRecord(value[position], ["array", "answer", "getter", "address", "offset", "selectorOffset"], [], owner, `${array} reader`);
    if (reader.array !== array || reader.answer !== answerOfRateArray[array] || reader.getter !== `APawn::Get${array}` ||
      [reader.address, reader.offset, reader.selectorOffset].some(address => typeof address !== "string" || !hexAddressPattern.test(address))) {
      refuse(owner, `${array} reader must be APawn::Get${array} of ${answerOfRateArray[array]} with hex addresses`);
    }
    return { array, answer: answerOfRateArray[array], getter: `APawn::Get${array}`, address: reader.address as string,
      offset: reader.offset as string, selectorOffset: reader.selectorOffset as string };
  });
}

export function requireAnimationRateAbsentValueReadAsOne(value: unknown, owner: string): void {
  const absentRate = exactRecord(value, ["value", "readAs", "reason"], [], owner, "absent rate");
  if (absentRate.value !== 0 || absentRate.readAs !== 1 || absentRate.reason !== animationRateRowAbsentReason) {
    refuse(owner, `absent rate must be 0 read as 1 with ${animationRateRowAbsentReason}`);
  }
}

const attackFamilyKeyPattern = /^(Atk0[123])AnimName\[([0-9])\]$/;

export function animationRateReadByGetter(authoredRate: number): number {
  return authoredRate === 0 ? 1 : authoredRate;
}

export function authoredAnimationRateOfWeaponType(rates: NativeAnimationRates | undefined, array: ServedAnimationRateArrayName,
  weaponType: number | null): number | null {
  if (rates === undefined || weaponType === null || !Number.isSafeInteger(weaponType) || weaponType < 0 || weaponType >= servedAnimationRateWeaponTypeCount) return null;
  const authoredRate = rates.arrays[array].values[weaponType];
  return authoredRate === null || authoredRate === undefined ? null : Math.fround(authoredRate);
}

export function authoredAttackAnimationRateOfFamilyKey(rates: NativeAnimationRates | undefined, attackFamilyKey: string): number | null {
  const parsed = attackFamilyKeyPattern.exec(attackFamilyKey);
  if (parsed === null) throw new Error(`Attack family key ${attackFamilyKey} names no Atk01, Atk02 or Atk03AnimName weapon type slot.`);
  return authoredAnimationRateOfWeaponType(rates, `${parsed[1] as "Atk01" | "Atk02" | "Atk03"}AnimRate`, Number(parsed[2]));
}
