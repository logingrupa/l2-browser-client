import { readWindowCatalogRecord } from "../../../src/assets/native/nativeCatalogRecords";

export const absentWindowName = "SandboxAbsentWnd";
export const absentWindowOpenNoteText = `window:${absentWindowName} not in catalog: window:${absentWindowName} has no windows record in the served catalog`;

export function servedWindowIds(catalog: unknown): string[] {
  const windowRecords: unknown = typeof catalog === "object" && catalog !== null && "windows" in catalog ? catalog.windows : undefined;
  if (!Array.isArray(windowRecords)) throw new Error("The served catalog has no windows array.");
  return windowRecords.map(readWindowCatalogRecord).map(record => record.window);
}
