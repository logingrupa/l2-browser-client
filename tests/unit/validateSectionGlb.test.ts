import { describe, expect, it } from "vitest";
import { validateSectionGlb } from "../../src/scene/world/nativeWorldGeometry";

function glbBytesOfDocument(document: object) {
  const text = new TextEncoder().encode(JSON.stringify(document));
  const size = (text.byteLength + 3) & ~3, bytes = new Uint8Array(20 + size), view = new DataView(bytes.buffer);
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, bytes.length, true);
  view.setUint32(12, size, true); view.setUint32(16, 0x4e4f534a, true);
  bytes.fill(32, 20); bytes.set(text, 20); return bytes;
}

describe("native section GLB validation", () => {
  it("returns the document of a self-contained GLB", () => {
    expect(validateSectionGlb(glbBytesOfDocument({ asset: { version: "2.0" }, images: [{ bufferView: 0 }] }))).toEqual({ asset: { version: "2.0" }, images: [{ bufferView: 0 }] });
  });

  it("rejects an image or buffer that points outside the GLB", () => {
    expect(() => validateSectionGlb(glbBytesOfDocument({ asset: { version: "2.0" }, images: [{ uri: "https://elsewhere/texture.png" }] }))).toThrow("unpinned external dependency");
    expect(() => validateSectionGlb(glbBytesOfDocument({ asset: { version: "2.0" }, buffers: [{ uri: "elsewhere.bin", byteLength: 4 }] }))).toThrow("unpinned external dependency");
  });
});
