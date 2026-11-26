import { afterEach, describe, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { parseMaterialProgram, programNode } from "../../src/materials/ue2/model/materialProgram";
import { texPannerMatrix } from "../../src/materials/ue2/model/modifiers";
import { levelInfoTimeSeconds, provideSceneLevelClock, sceneLevelClockFor } from "../../src/scene/world/sceneLevelClock";
import { field, nodeReference, programOf, rawStruct, reviewedNode, swatchTextureNode, swatchTexturePng, textureImageFor } from "../support/materialProgramFixture";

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

  it("stores each frame delta as float32 and publishes LevelInfo.TimeSeconds as the float32 of the level double, as Engine 0x105d9dbd does", () => {
    const { scene, frameMilliseconds } = renderedScene();
    releases.push(provideSceneLevelClock(scene));
    const levelClock = sceneLevelClockFor(scene)!;
    frameMilliseconds.mockReturnValue(16.7);
    scene.render();
    expect(levelClock.levelSeconds).toBe(Math.fround(0.0167));
    const pannerId = "Synthetic.Panner", textureId = "Synthetic.Texture";
    const program = parseMaterialProgram(JSON.parse(JSON.stringify(programOf(pannerId, [
      reviewedNode(pannerId, "Engine.TexPanner", [field("Material", nodeReference(textureId)), field("PanRate", 1),
        field("PanDirection", rawStruct("Rotator", "000000000000000000000000"), "authored", "raw")]),
      swatchTextureNode(textureId, textureImageFor(swatchTexturePng()))]))));
    const lateLevelSeconds = 100000.123;
    levelClock.seek(lateLevelSeconds);
    expect(levelInfoTimeSeconds(levelClock)).toBe(100000.125);
    const panner = programNode(program, pannerId);
    expect(texPannerMatrix(panner, levelInfoTimeSeconds(levelClock))).toEqual(texPannerMatrix(panner, Math.fround(lateLevelSeconds)));
    expect(texPannerMatrix(panner, levelInfoTimeSeconds(levelClock))[2]).not.toBe(texPannerMatrix(panner, lateLevelSeconds)[2]);
  });
});
