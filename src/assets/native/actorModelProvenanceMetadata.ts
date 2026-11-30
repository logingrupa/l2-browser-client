import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import type { AssetPackage } from "../package/readAssetPackage";
import { decodeUtf8Json } from "./decodeUtf8Json";

const provenanceFileName = "provenance.json";

export function readActorModelProvenanceMetadata(asset: AssetPackage): Record<string, unknown> | null {
  const bytes = asset.files.get(provenanceFileName);
  if (bytes === undefined) return null;
  const provenance = decodeUtf8Json(bytes, () => new Error(`Native actor model ${asset.manifest.id} ${provenanceFileName} is not UTF-8 JSON.`));
  return isPlainRecord(provenance) && isPlainRecord(provenance.metadata) ? provenance.metadata : null;
}
