import { afterEach, vi } from "vitest";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { bindSkeletalSlotMaterials, type SkeletalSlotLighting } from "../../src/assets/native/nativeSkeletalMaterials";
import type { ActorMaterialPrograms, ActorModelSlotSourceObjects, ActorSlotProgramJoin } from "../../src/assets/native/actorMaterialPrograms";
import type { ActorSectionKind } from "../../src/assets/native/nativeSectionKinds";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { alphaTestedHairFinalBlendProgram, alphaTestedHairFinalBlendRoot, enumValue, field, nodeReference, rawStruct, reviewedNode,
  swatchTexturePng, syntheticSwatchProgram, syntheticUnportedProgram, textureImageFor, type FixtureProgram } from "./materialProgramFixture";
import { loadedNativeMaterialOf } from "./loadedNativeMaterialFixture";

export const compiledProgramId = "ab".repeat(32), unportedProgramId = "cd".repeat(32), hairProgramId = "ef".repeat(32), pannedProgramId = "12".repeat(32);
export const jitterProgramId = "34".repeat(32);
export const compiledObject = "Npc.Body.Compiled", unportedObject = "Npc.Body.Unported", gapObject = "Npc.Body.Gap", pannedObject = "Npc.Body.Panned";
export const jitterObject = "Npc.Body.Jitter";
export const pannerNode = "SyntheticSwatch.Panner", jitterNode = "SyntheticSwatch.Jitter";

export const swatchImage = textureImageFor(swatchTexturePng());

function swatchProgramWithDiffuseModifier(modifier: ReturnType<typeof reviewedNode>): FixtureProgram {
  const program = syntheticSwatchProgram(swatchImage);
  program.nodes[1]!.fields[0] = field("Diffuse", nodeReference(modifier.id));
  program.nodes.push(modifier);
  return program;
}

export function pannedSwatchProgram(panRate = 2): FixtureProgram {
  return swatchProgramWithDiffuseModifier(reviewedNode(pannerNode, "Engine.TexPanner", [field("Material", nodeReference("SyntheticSwatch.SwatchTexture")),
    field("PanRate", panRate), field("PanDirection", rawStruct("Rotator", "000000000000000000000000"), "authored", "raw")]));
}

export function jitterSwatchProgram(jitterRate = 0): FixtureProgram {
  return swatchProgramWithDiffuseModifier(reviewedNode(jitterNode, "Engine.TexOscillator", [field("Material", nodeReference("SyntheticSwatch.SwatchTexture")),
    field("UOscillationType", enumValue(3, "OT_Jitter")), field("UOscillationAmplitude", 0.3), field("UOscillationRate", jitterRate), field("UOscillationPhase", 0),
    field("VOscillationType", enumValue(0, "OT_Pan")), field("VOscillationAmplitude", 0), field("VOscillationRate", 0), field("VOscillationPhase", 0)]));
}
const unlitSlotLighting: SkeletalSlotLighting = { kind: "unlit" };
export const smoothSection: ActorSectionKind = { kind: "smooth" }, rigidSection: ActorSectionKind = { kind: "rigid" };

export const loadedProgram = (materialId: string, program: FixtureProgram) => loadedNativeMaterialOf(materialId, program, swatchImage);

const joins: Readonly<Record<string, ActorSlotProgramJoin>> = {
  [compiledObject]: { kind: "program", sourceObject: compiledObject, programMaterialId: compiledProgramId },
  [unportedObject]: { kind: "program", sourceObject: unportedObject, programMaterialId: unportedProgramId },
  [gapObject]: { kind: "gap", sourceObject: gapObject, reasons: ["material-class-unported:Engine.GlowModifier"] },
  [alphaTestedHairFinalBlendRoot]: { kind: "program", sourceObject: alphaTestedHairFinalBlendRoot, programMaterialId: hairProgramId },
  [pannedObject]: { kind: "program", sourceObject: pannedObject, programMaterialId: pannedProgramId },
  [jitterObject]: { kind: "program", sourceObject: jitterObject, programMaterialId: jitterProgramId },
};

export const materialPrograms: ActorMaterialPrograms = {
  async joinSlot(sourceObject) {
    return sourceObject === null ? { kind: "gap", sourceObject, reasons: ["actor-slot-material-none"] } : joins[sourceObject]!;
  },
};

export function skinnedBox(name: string, scene: Scene) {
  const mesh = MeshBuilder.CreateBox(name, { size: 1 }, scene);
  const skeleton = new Skeleton(`${name} skeleton`, `${name} skeleton`, scene);
  new Bone("root", skeleton, null, Matrix.Identity());
  const vertices = mesh.getTotalVertices();
  mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, new Array<number>(vertices * 4).fill(0), false, 4);
  mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, Array.from({ length: vertices * 4 }, (_, index) => index % 4 === 0 ? 1 : 0), false, 4);
  mesh.numBoneInfluencers = 4;
  mesh.skeleton = skeleton;
  return mesh;
}

function createSkeletalSlotContainer(releases: (() => void)[], slots: readonly { name: string; skinned?: boolean; pointer?: string | null; section?: ActorSectionKind }[],
  replacedPrograms: Readonly<Record<string, FixtureProgram>> = {}) {
  const engine = new NullEngine(), scene = new Scene(engine), container = new AssetContainer(scene);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const sectionByMesh = new Map<AbstractMesh, ActorSectionKind>();
  const meshes = slots.map((slot, index) => {
    const material = new PBRMaterial(slot.name, scene);
    if (slot.pointer !== null) material._internalMetadata = { gltf: { pointers: [slot.pointer ?? `/materials/${index}`] } };
    const mesh = slot.skinned ? skinnedBox(`${slot.name} mesh`, scene) : MeshBuilder.CreateBox(`${slot.name} mesh`, { size: 1 }, scene);
    mesh.material = material;
    sectionByMesh.set(mesh, slot.section ?? smoothSection);
    container.materials.push(material); container.meshes.push(mesh);
    return mesh;
  });
  const programsById: Readonly<Record<string, FixtureProgram>> = { [compiledProgramId]: syntheticSwatchProgram(swatchImage),
    [unportedProgramId]: syntheticUnportedProgram(), [hairProgramId]: alphaTestedHairFinalBlendProgram(swatchImage), [pannedProgramId]: pannedSwatchProgram(),
    [jitterProgramId]: jitterSwatchProgram(), ...replacedPrograms };
  const loadProgram = vi.fn(async (materialId: string) => loadedProgram(materialId, programsById[materialId]!));
  const sectionKindOf = (mesh: AbstractMesh) => sectionByMesh.get(mesh) ?? smoothSection;
  const bind = (slotSourceObjects: ActorModelSlotSourceObjects, lighting: SkeletalSlotLighting = unlitSlotLighting) =>
    bindSkeletalSlotMaterials(scene, container, { lighting, sectionKindOf, loadProgram, slotSourceObjects, materialPrograms }, new AbortController().signal);
  return { scene, meshes, loadProgram, sectionKindOf, bind };
}

export type SkeletalSlotContainer = ReturnType<typeof createSkeletalSlotContainer>;

export function useSkeletalSlotContainers() {
  const releases: (() => void)[] = [];
  afterEach(() => { releases.splice(0).reverse().forEach(release => release()); });
  return {
    releases,
    slotContainer: (slots: Parameters<typeof createSkeletalSlotContainer>[1], replacedPrograms?: Readonly<Record<string, FixtureProgram>>) =>
      createSkeletalSlotContainer(releases, slots, replacedPrograms),
  };
}
