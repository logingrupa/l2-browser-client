import { readTableCatalogRecord, type NativeTableCatalogRecord } from "./nativeCatalogRecords";
import { tableCatalogKey } from "./nativeCatalogIndex";
import { readNativeCatalog } from "./readNativeCatalog";
import { fetchVerifiedNativeResource } from "./fetchVerifiedNativeResource";

export type ServedNativeTableRead =
  | { readonly status: "converted"; readonly key: string; readonly record: NativeTableCatalogRecord; readonly bytes: Uint8Array }
  | { readonly status: "not-in-catalog"; readonly key: string; readonly reason: string };

export type ServedNativeTableReader = (recordId: string, signal: AbortSignal) => Promise<ServedNativeTableRead>;

export async function fetchServedNativeTable(recordId: string, signal: AbortSignal): Promise<ServedNativeTableRead> {
  const key = tableCatalogKey(recordId);
  const catalog = await readNativeCatalog(signal);
  const record = catalog.tables.map(readTableCatalogRecord).find(tableRecord => tableRecord.table === recordId);
  if (record === undefined) return { status: "not-in-catalog", key, reason: `${recordId} has no tables record in the served catalog` };
  const bytes = await fetchVerifiedNativeResource(record.manifest, record.manifestSha256, signal, record.manifestBytes);
  signal.throwIfAborted();
  return { status: "converted", key, record, bytes };
}
