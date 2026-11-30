import type { Scene } from "@babylonjs/core/scene";

export function copyRenderingCanvas(scene: Scene): OffscreenCanvas {
  const canvas = scene.getEngine().getRenderingCanvas();
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error("The engine renders to no HTML canvas to copy.");
  const width = canvas.clientWidth, height = canvas.clientHeight, copy = new OffscreenCanvas(width, height);
  const context = copy.getContext("2d");
  if (context === null) throw new Error("The frame copy has no 2D context.");
  context.drawImage(canvas, 0, 0, width, height);
  return copy;
}

export function copyNextRenderedFrame(scene: Scene): Promise<OffscreenCanvas> {
  return new Promise((resolve, reject) => scene.getEngine().onEndFrameObservable.addOnce(() => {
    try { resolve(copyRenderingCanvas(scene)); } catch (failure) { reject(failure); }
  }));
}
