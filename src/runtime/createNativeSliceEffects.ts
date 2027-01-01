import type { Scene } from "@babylonjs/core/scene";
import type { EntityRegistry } from "../entities/EntityRegistry";
import type { NativeCatalogIndex } from "../assets/native/nativeCatalogIndex";
import type { NativePawnSkeletalOwner } from "../assets/native/nativePawnSkeletalOwner";
import type { CastSkillIndexRead } from "../effects/castSkillIndex";
import { createSkillCastPresentation, type SkillCastPresentation, type SkillCastPresentationContext } from "../effects/skillCastPresentation";
import type { SkillDispatchEffectSources } from "../effects/skillDispatchEffectCast";
import { loadNativeEffectComponents } from "../effects/nativeEffectComponents";
import { createNativeEffectComponentPreview, type NativeEffectComponentPreview } from "../effects/nativeEffectComponentPreview";
import { createNativeEffectInitPreview, type NativeEffectInitPreview } from "../effects/nativeEffectInitPreview";
import { failureText } from "./settledTasks";
import type { MovementSourceCylinder } from "../scene/world/movement/movementPresenter";

export interface NativeSliceEffects {
  effectComponents: NativeEffectComponentPreview | null;
  effectComponentFailure: string | null;
  initEffect: NativeEffectInitPreview | null;
  skillCast: SkillCastPresentation | null;
  skillCastFailure: string | null;
}

export interface NativeSliceEffectInputs {
  scene: Scene;
  registry: EntityRegistry;
  catalogIndex: NativeCatalogIndex;
  castSkillIndex: CastSkillIndexRead;
  casterRightHandBone: CasterRightHandBoneBinding | null;
  pawnCylinder: (entityId: string) => MovementSourceCylinder | null;
  pawnSkeletalOwner: (entityId: string) => NativePawnSkeletalOwner;
  packetKeepsRunningCast: SkillCastPresentationContext["packetKeepsRunningCast"];
  specialAttackClip: string | null;
  signal: AbortSignal;
  validateLifetime: () => void;
  addRelease: (release: () => void) => void;
}

export interface CasterRightHandBoneBinding {
  readonly entityId: string;
  readonly boneName: string;
}

export const casterRightHandAnchorId = "right-hand";

export function registryRightHandBone(registry: Pick<EntityRegistry, "attachmentAnchor">,
  binding: CasterRightHandBoneBinding | null): SkillDispatchEffectSources["rightHandBone"] {
  return casterId => {
    if (binding === null || casterId !== binding.entityId) return null;
    const anchor = registry.attachmentAnchor(casterId, casterRightHandAnchorId);
    return anchor === null ? null : { boneName: binding.boneName, anchor };
  };
}

const localPlayerAlive = (registry: EntityRegistry) => () => (registry.localPlayer?.health ?? 0) > 0;

function createRegistrySkillCastPresentation(inputs: NativeSliceEffectInputs): Pick<NativeSliceEffects, "skillCast" | "skillCastFailure"> {
  const { scene, registry, catalogIndex, castSkillIndex, signal, casterRightHandBone, pawnCylinder, pawnSkeletalOwner, packetKeepsRunningCast } = inputs;
  if (castSkillIndex.status === "refused") return { skillCast: null, skillCastFailure: castSkillIndex.reason };
  try {
    const skillCast = createSkillCastPresentation({ scene, catalogIndex, castSkillIndex: castSkillIndex.index, signal, packetKeepsRunningCast,
      dispatch: { pawnCylinder, pawnSkeletalOwner, rightHandBone: registryRightHandBone(registry, casterRightHandBone) } });
    inputs.addRelease(() => skillCast.dispose());
    return { skillCast, skillCastFailure: null };
  } catch (error) {
    return { skillCast: null, skillCastFailure: failureText(error, "The skill cast presentation could not be prepared.") };
  }
}

export async function createNativeSliceEffects(inputs: NativeSliceEffectInputs): Promise<NativeSliceEffects> {
  const { scene, registry, specialAttackClip, signal, addRelease } = inputs;
  const effects: NativeSliceEffects = { effectComponents: null, effectComponentFailure: null, initEffect: null, ...createRegistrySkillCastPresentation(inputs) };
  try {
    const effectBundle = await loadNativeEffectComponents(signal);
    inputs.validateLifetime();
    if (!effectBundle) return effects;
    const effectComponents = createNativeEffectComponentPreview(scene, effectBundle,
      () => registry.attachmentAnchor("local-player", casterRightHandAnchorId), localPlayerAlive(registry), signal);
    effects.effectComponents = effectComponents;
    addRelease(() => effectComponents.dispose());
    if (specialAttackClip) {
      const initEffect = createNativeEffectInitPreview(scene, effectBundle, specialAttackClip, () => {
        const player = registry.localPlayer;
        return { anchor: registry.attachmentAnchor("local-player", casterRightHandAnchorId), clock: registry.sourceClock("local-player"),
          sequence: player?.animationSequence ?? 0, action: player?.actionPreview ?? null,
          animation: player?.animation ?? "idle", alive: (player?.health ?? 0) > 0 };
      }, signal);
      effects.initEffect = initEffect;
      addRelease(() => initEffect.dispose());
      addRelease(effectComponents.subscribe(() => {
        if (effectComponents.snapshot().selection.component !== null) void initEffect.setEnabled(false);
      }));
    }
  } catch (error) {
    inputs.validateLifetime();
    effects.effectComponentFailure = failureText(error, "Original skill components could not be prepared.");
  }
  return effects;
}
