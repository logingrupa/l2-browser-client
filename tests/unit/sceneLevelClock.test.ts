import { afterEach, describe, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { provideSceneLevelClock, sceneLevelClockFor } from "../../src/scene/world/sceneLevelClock";

const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); });

function renderedScene() {
  const engine = new NullEngine(), scene = new Scene(engine);
  new FreeCamera("level clock camera", Vector3.Zero(), scene);
  const frameMilliseconds = vi.spyOn(engine, "getDeltaTime");
  releases.push(() => { scene.dispose(); engine.dispose(); });
  return { scene, frameMilliseconds };
}

describe("scene level clock", () => {
  it("advances once per rendered frame by the engine frame delta, holds while paused and is one owner per scene", () => {
    const { scene, frameMilliseconds } = renderedScene();
    expect(sceneLevelClockFor(scene)).toBeNull();
    const release = provideSceneLevelClock(scene);
    const levelClock = sceneLevelClockFor(scene)!;
    expect(() => provideSceneLevelClock(scene)).toThrow("already has a scene level clock provider");
    frameMilliseconds.mockReturnValue(250);
    scene.render();
    scene.render();
    expect(levelClock.levelSeconds).toBe(0.5);
    levelClock.pause();
    scene.render();
    expect(levelClock.levelSeconds).toBe(0.5);
    levelClock.resume();
    release();
    scene.render();
    expect(levelClock.levelSeconds).toBe(0.5);
    expect(sceneLevelClockFor(scene)).toBeNull();
  });
});
