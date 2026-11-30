import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { copyNextRenderedFrame } from "../../src/runtime/renderedFrameCopy";

class StubHtmlCanvas {
  readonly clientWidth = 932;
  readonly clientHeight = 430;
}

class StubOffscreenCanvas {
  readonly drawn: unknown[][] = [];
  constructor(readonly width: number, readonly height: number) {}
  getContext() { return { drawImage: (...drawArguments: unknown[]) => { this.drawn.push(drawArguments); } }; }
}

describe("rendered frame copy", () => {
  let engine: NullEngine, scene: Scene;
  const renderFrame = () => { engine.beginFrame(); scene.render(); engine.endFrame(); };
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); scene.activeCamera = new FreeCamera("copy camera", new Vector3(0, 0, -10), scene); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); scene.dispose(); engine.dispose(); });

  it("copies the rendering canvas at its client size inside the end-frame event of the next frame", async () => {
    vi.stubGlobal("HTMLCanvasElement", StubHtmlCanvas);
    vi.stubGlobal("OffscreenCanvas", StubOffscreenCanvas);
    const canvas = new StubHtmlCanvas();
    vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(canvas as unknown as HTMLCanvasElement);
    let copied: StubOffscreenCanvas | null = null;
    const copy = copyNextRenderedFrame(scene).then(frame => { copied = frame as unknown as StubOffscreenCanvas; });
    engine.beginFrame(); scene.render();
    await Promise.resolve();
    expect(copied).toBeNull();
    engine.endFrame();
    await copy;
    expect(copied).toMatchObject({ width: 932, height: 430, drawn: [[canvas, 0, 0, 932, 430]] });
  });

  it("rejects at the end of the next frame when the engine renders to no HTML canvas", async () => {
    vi.stubGlobal("HTMLCanvasElement", StubHtmlCanvas);
    const copy = copyNextRenderedFrame(scene);
    renderFrame();
    await expect(copy).rejects.toThrow("The engine renders to no HTML canvas to copy.");
  });
});
