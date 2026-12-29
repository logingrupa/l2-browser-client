import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadNativeWindowFonts } from "../../src/ui/nativeWindows/nativeWindowFonts";

const nativeStoreDoubles = vi.hoisted(() => ({ fetchVerifiedNativeResource: vi.fn() }));

vi.mock("../../src/assets/native/fetchVerifiedNativeResource", () => ({ fetchVerifiedNativeResource: nativeStoreDoubles.fetchVerifiedNativeResource }));

const syntheticFontTypes = [10, 11];
const syntheticDigitSlots = "0123456789";
const syntheticAtlasWidth = 80;
const syntheticAtlasHeight = 8;
const syntheticPngBytes = new Uint8Array([137, 80, 78, 71]);

function fontManifestSha256(fontType: number): string {
  return fontType.toString(16).padStart(64, "0");
}

function fontManifestPath(fontType: number): string {
  return `/l2/fonts/${fontManifestSha256(fontType)}/font.json`;
}

function atlasImagePath(fontType: number): string {
  return `/l2/${"c".repeat(64)}/atlas-${fontType}.png`;
}

function fontCatalogRecord(fontType: number): Record<string, unknown> {
  return { id: `ui-font:${fontType}`, manifest: fontManifestPath(fontType), manifestSha256: fontManifestSha256(fontType), manifestBytes: 1 };
}

function fontManifestDocument(fontType: number): Record<string, unknown> {
  return { kind: "native-ui-font", schemaVersion: 1, fontType, route: "digit-atlas",
    atlas: { width: syntheticAtlasWidth, height: syntheticAtlasHeight, image: atlasImagePath(fontType), imageSha256: "d".repeat(64), imageBytes: syntheticPngBytes.length },
    digitCells: { cellWidth: 8, cellHeight: syntheticAtlasHeight, slotCharacters: syntheticDigitSlots } };
}

class SyntheticOffscreenCanvas {
  getContext() {
    return { drawImage: () => undefined, getImageData: (_left: number, _top: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }) };
  }
}

describe("loadNativeWindowFonts", () => {
  beforeEach(() => {
    nativeStoreDoubles.fetchVerifiedNativeResource.mockReset();
    vi.stubGlobal("OffscreenCanvas", SyntheticOffscreenCanvas);
    vi.stubGlobal("createImageBitmap", async () => ({ width: syntheticAtlasWidth, height: syntheticAtlasHeight, close: () => undefined }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches every font manifest at once instead of one font after another and keys each font by its fontType", async () => {
    let manifestsInFlight = 0;
    let mostManifestsInFlight = 0;
    nativeStoreDoubles.fetchVerifiedNativeResource.mockImplementation(async (url: string) => {
      const fontType = syntheticFontTypes.find(candidate => fontManifestPath(candidate) === url);
      if (fontType === undefined) return syntheticPngBytes;
      manifestsInFlight += 1;
      mostManifestsInFlight = Math.max(mostManifestsInFlight, manifestsInFlight);
      await Promise.resolve();
      manifestsInFlight -= 1;
      return new TextEncoder().encode(JSON.stringify(fontManifestDocument(fontType)));
    });
    const fonts = await loadNativeWindowFonts({ fonts: syntheticFontTypes.map(fontCatalogRecord) }, new AbortController().signal);
    expect(mostManifestsInFlight).toBe(syntheticFontTypes.length);
    expect([...fonts.keys()]).toEqual(syntheticFontTypes);
    expect(syntheticFontTypes.map(fontType => fonts.get(fontType)?.manifest.atlas.image)).toEqual(syntheticFontTypes.map(atlasImagePath));
    expect(fonts.get(11)?.atlasPixels).toMatchObject({ width: syntheticAtlasWidth, height: syntheticAtlasHeight });
  });

  it("refuses a catalog that lists a fontType twice before it fetches any font", async () => {
    await expect(loadNativeWindowFonts({ fonts: [fontCatalogRecord(10), fontCatalogRecord(10)] }, new AbortController().signal))
      .rejects.toThrow("Native catalog fonts lists ui-font:10 twice.");
    expect(nativeStoreDoubles.fetchVerifiedNativeResource).not.toHaveBeenCalled();
  });
});
