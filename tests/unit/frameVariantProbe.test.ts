import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createNativeMaterial, type NativeMaterial } from "../../src/materials/ue2/babylon/material";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { captureFrameVariants } from "../../src/runtime/frameVariantProbe";
import { programOf, swatchTextureNode, swatchTexturePng, textureImageFor } from "../support/materialProgramFixture";

const image = textureImageFor(swatchTexturePng());
const program = parseMaterialProgram(JSON.parse(JSON.stringify(programOf("Synthetic.Texture", [swatchTextureNode("Synthetic.Texture", image)]))));
const loaded = { materialId: "synthetic-texture", program, plan: compileMaterialStagePlan(program),
  texturePixels: new Map([[image.sha256, { width: 1, height: 1, rgba: new Uint8Array(4) }]]), textureMipChains: new Map() };
const cullCodes = { clockwise: 1, "counter-clockwise": 2, none: 3 } as const;
const initActorObject = "lineageeffect.s_u002_a", shotActorObject = "lineageeffect.p_u004_a";

function skillEffectActorMesh(scene: Scene, actorObject: string): Mesh {
  const root = new TransformNode(`${actorObject} playback root`, scene), mesh = MeshBuilder.CreatePlane(`${actorObject} particles`, {}, scene);
  root.metadata = { skillEffectActorObject: actorObject };
  mesh.parent = root;
  return mesh;
}

describe("frame variant probe", () => {
  let engine: NullEngine, scene: Scene, sky: NativeMaterial, world: NativeMaterial, initParticles: Mesh, shotParticles: Mesh, hiddenInitParticles: Mesh;
  beforeEach(() => {
    engine = new NullEngine(); scene = new Scene(engine);
    scene.activeCamera = new FreeCamera("probe camera", new Vector3(0, 0, -10), scene);
    const skyRoot = new TransformNode("sky root", scene);
    skyRoot.metadata = { nativeSharedSky: { schemaVersion: 1 } };
    sky = createNativeMaterial(scene, loaded, { lighting: "unlit", bspDraw: { cull: "clockwise",
      colourModifierStage: { modulation: "modulate", sunZoneAmbient: false } } });
    world = createNativeMaterial(scene, loaded, { lighting: "unlit", bspDraw: { cull: "clockwise",
      colourModifierStage: { modulation: "modulate2x", sunZoneAmbient: true } } });
    world.setBspAmbient([120, 120, 120]);
    const skyMesh = MeshBuilder.CreateBox("sky part", {}, scene), worldMesh = MeshBuilder.CreateBox("world section", {}, scene);
    skyMesh.parent = skyRoot;
    skyMesh.material = sky.material;
    worldMesh.material = world.material;
    initParticles = skillEffectActorMesh(scene, initActorObject); shotParticles = skillEffectActorMesh(scene, shotActorObject);
    hiddenInitParticles = skillEffectActorMesh(scene, initActorObject); hiddenInitParticles.isVisible = false;
    const drawnState = () => Uint8Array.of(cullCodes[sky.inspect().bspDraw!.cull], cullCodes[world.inspect().bspDraw!.cull],
      world.inspect().bspDraw!.ambientRgb === null ? 0 : 1, (initParticles.isVisible ? 1 : 0) + (shotParticles.isVisible ? 2 : 0) + (hiddenInitParticles.isVisible ? 4 : 0));
    const renderedState = new Map<RenderTargetTexture, Uint8Array>();
    vi.spyOn(RenderTargetTexture.prototype, "render").mockImplementation(function recordDrawnState(this: RenderTargetTexture) { renderedState.set(this, drawnState()); });
    vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(function readRecordedState(this: RenderTargetTexture) {
      return Promise.resolve(renderedState.get(this)!);
    });
  });
  afterEach(() => { vi.restoreAllMocks(); scene.dispose(); engine.dispose(); });

  it("draws each variant in one frame, forcing only the sky cull or only the world BSPAmbient, and restores the drawn state after", async () => {
    const capture = captureFrameVariants(scene, [{ kind: "as-drawn" }, { kind: "sky-draw-cull", cull: "none" }, { kind: "bsp-ambient-off" },
      { kind: "sky-draw-cull", cull: "clockwise" }]);
    await Promise.resolve();
    scene.render();
    const captures = await capture;
    expect(captures.map(entry => entry.pixelsDifferingFromFirst)).toEqual([0, 1, 1, 0]);
    expect(captures[3]!.sha256).toBe(captures[0]!.sha256);
    expect(captures[1]!.sha256).not.toBe(captures[0]!.sha256);
    expect([sky.inspect().bspDraw, world.inspect().bspDraw]).toMatchObject([{ cull: "clockwise" }, { cull: "clockwise", ambientRgb: [120, 120, 120] }]);
    expect(scene.textures.some(texture => texture.name.startsWith("Frame variant"))).toBe(false);
  });

  it("hides only the visible meshes of one skill effect actor for its variant and shows them again after", async () => {
    const capture = captureFrameVariants(scene, [{ kind: "as-drawn" }, { kind: "skill-effect-actor-hidden", actorObject: initActorObject },
      { kind: "skill-effect-actor-hidden", actorObject: shotActorObject }, { kind: "skill-effect-actor-hidden", actorObject: "lineageeffect.absent" }]);
    await Promise.resolve();
    scene.render();
    const captures = await capture;
    expect(captures.map(entry => entry.pixelsDifferingFromFirst)).toEqual([0, 1, 1, 0]);
    expect(captures[1]!.sha256).not.toBe(captures[2]!.sha256);
    expect([initParticles.isVisible, shotParticles.isVisible, hiddenInitParticles.isVisible]).toEqual([true, true, false]);
  });

  it("refuses an empty variant list", async () => {
    await expect(captureFrameVariants(scene, [])).rejects.toThrow(/at least one frame variant/);
  });
});
