const configIdentifier = /^[A-Za-z_][A-Za-z_0-9]{0,63}$/;
const pinnedConfigTables = new Set(["alaudio"]);
const configRecordLimit = 64;

export type NativeCombatConfigNumbers = ReadonlyMap<string, number>;

function refuseConfig(message: string): never {
  throw new Error(`Invalid combat-audio config: ${message}`);
}

function plainRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) refuseConfig(`${label} is not a record`);
  return value as Record<string, unknown>;
}

function configIdentifierOf(value: unknown, label: string): string {
  if (typeof value !== "string" || !configIdentifier.test(value)) refuseConfig(`${label} is not a config identifier`);
  return value;
}

export function nativeCombatConfigNumberName(section: string, key: string): string {
  return `${section}.${key}`.toLowerCase();
}

export function parseNativeCombatConfigNumbers(rawConfig: unknown): NativeCombatConfigNumbers {
  const numbers = new Map<string, number>();
  if (rawConfig === undefined) return numbers;
  const seenNames = new Set<string>();
  for (const [table, rawTable] of Object.entries(plainRecord(rawConfig, "config"))) {
    if (!pinnedConfigTables.has(table)) refuseConfig(`unsupported config table ${table}`);
    const records = plainRecord(rawTable, `config.${table}`).records;
    if (!Array.isArray(records) || records.length === 0 || records.length > configRecordLimit) refuseConfig(`config.${table}.records is not a short list`);
    for (const rawRecord of records) {
      const record = plainRecord(rawRecord, `config.${table} record`);
      const section = configIdentifierOf(record.section, "section"), key = configIdentifierOf(record.key, "key");
      const name = `${section}.${key}`, foldedName = nativeCombatConfigNumberName(section, key);
      if (seenNames.has(foldedName)) refuseConfig(`duplicated key ${name}`);
      seenNames.add(foldedName);
      if (typeof record.value !== "string") refuseConfig(`${name} has no source value`);
      if (record.number === undefined) continue;
      if (typeof record.number !== "number" || !Number.isFinite(record.number)) refuseConfig(`${name} has no finite number`);
      numbers.set(foldedName, record.number);
    }
  }
  return numbers;
}
