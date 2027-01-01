import { describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { registryRightHandBone } from "../../src/runtime/createNativeSliceEffects";

function registryWithRightHands() {
  const engine = new NullEngine(), scene = new Scene(engine);
  const anchors = new Map(["local-player", "native-musveren"].map(entityId => {
    const root = new TransformNode(`${entityId} right hand`, scene);
    return [entityId, { root, isValid: () => !root.isDisposed(), ownerLastDrawnFrameId: () => null }] as const;
  }));
  const attachmentAnchor = vi.fn((entityId: string, anchorId: string) => anchorId === "right-hand" ? anchors.get(entityId) ?? null : null);
  return { anchors, attachmentAnchor, release: () => { scene.dispose(); engine.dispose(); } };
}

describe("registry right hand bone", () => {
  it("names the bound bone only for the caster whose visual carries the binding", () => {
    const { anchors, attachmentAnchor, release } = registryWithRightHands();
    const rightHandBone = registryRightHandBone({ attachmentAnchor }, { entityId: "local-player", boneName: "Weapon_R_Bone" });
    expect(rightHandBone("local-player")).toEqual({ boneName: "Weapon_R_Bone", anchor: anchors.get("local-player") });
    expect(rightHandBone("native-musveren")).toBeNull();
    expect(attachmentAnchor).not.toHaveBeenCalledWith("native-musveren", "right-hand");
    release();
  });

  it("leaves every caster without a right hand bone when no binding was resolved", () => {
    const { attachmentAnchor, release } = registryWithRightHands();
    expect(registryRightHandBone({ attachmentAnchor }, null)("local-player")).toBeNull();
    release();
  });
});
