export const privatePreviewHostname = 'l2.kingdom.lv';
export const privatePreviewOrigin = `https://${privatePreviewHostname}`;
export const privatePreviewWorldPath = '/';
export const privatePreviewCatalogPath = '/l2/catalog.json';
export const privatePreviewStartTileId = '20_20';

const sha256Pattern = /^[a-f0-9]{64}$/;
const nativeStorePathPattern = /^\/l2\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

function hashAddressedManifestPath(record, label) {
  const manifestSha256 = record?.manifestSha256, manifest = record?.manifest;
  if (typeof manifestSha256 !== 'string' || !sha256Pattern.test(manifestSha256)) throw Error(`${label} has no valid manifest hash.`);
  if (typeof manifest !== 'string' || !nativeStorePathPattern.test(manifest) || manifest.split('/').some(segment => segment === '.' || segment === '..') ||
    !manifest.includes(manifestSha256)) throw Error(`${label} manifest path is not hash-addressed.`);
  return manifest;
}

export function nativeTileManifestPath(catalog, tileId) {
  if (!Array.isArray(catalog?.tiles)) throw Error('The served native catalog lists no tiles.');
  const tileRecords = catalog.tiles.filter(tileRecord => tileRecord?.id === tileId);
  if (tileRecords.length !== 1) throw Error(`The served native catalog must list tile ${tileId} once.`);
  return hashAddressedManifestPath(tileRecords[0], `Native catalog tile ${tileId}`);
}

export function nativeTileResourcePaths(tileId, tileManifestPath, tileManifest) {
  if (tileManifest?.tileId !== tileId) throw Error(`Native tile manifest does not name tile ${tileId}.`);
  if (!Array.isArray(tileManifest.chunks) || !Array.isArray(tileManifest.resources)) throw Error(`Native tile manifest ${tileId} has no chunk or resource list.`);
  return [...new Set([
    tileManifestPath,
    ...tileManifest.chunks.map(chunkRecord => hashAddressedManifestPath(chunkRecord, `Native tile ${tileId} chunk`)),
    ...tileManifest.resources.map(resourceRecord => hashAddressedManifestPath(resourceRecord, `Native tile ${tileId} resource`)),
  ])];
}
