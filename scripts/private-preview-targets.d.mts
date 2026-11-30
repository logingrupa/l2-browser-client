export declare const privatePreviewHostname: string;
export declare const privatePreviewOrigin: string;
export declare const privatePreviewWorldPath: string;
export declare const privatePreviewCatalogPath: string;
export declare const privatePreviewStartTileId: string;

export interface PrivatePreviewManifestRecord { manifest: string; manifestSha256: string }
export interface PrivatePreviewCatalog { tiles: (PrivatePreviewManifestRecord & { id: string })[] }
export interface PrivatePreviewTileManifest {
  tileId: string;
  chunks: PrivatePreviewManifestRecord[];
  resources: PrivatePreviewManifestRecord[];
}

export declare function nativeTileManifestPath(catalog: PrivatePreviewCatalog, tileId: string): string;
export declare function nativeTileResourcePaths(tileId: string, tileManifestPath: string, tileManifest: PrivatePreviewTileManifest): string[];
