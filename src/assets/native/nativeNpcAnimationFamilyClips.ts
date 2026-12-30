import { foldAsciiCase } from "../../shared/foldAsciiCase";
import {
  animationFamilyClipsOfDocument, readAnimationFamilyClipsDocument, type NativeAnimationFamilyClips, type NativeFamilyClipRead,
} from "./nativeAnimationFamilyClips";
import { characterAnimationFamilyWeaponTypes, type NativeNpcAnimationFamilies } from "./nativeNpcAnimationFamilies";

const familyOfKeyPattern = /^([A-Za-z_][A-Za-z_0-9]*)(?:\[[0-9]+\])?$/;

function familyOfKey(key: string): string {
  return familyOfKeyPattern.exec(key)?.[1] ?? key;
}

function servedSlotKeys(families: NativeNpcAnimationFamilies): ReadonlySet<string> {
  return new Set(Object.entries(families.families).flatMap(([family, slots]) => slots.map(slot => `${family}[${slot.index}]`)));
}

export function parseNativeNpcAnimationFamilyClips(value: unknown, actorClass: string, families: NativeNpcAnimationFamilies): NativeAnimationFamilyClips {
  const invalid = (problem: string) => new Error(`Native NPC profile ${actorClass} animationFamilyClips is invalid: ${problem}.`);
  const document = readAnimationFamilyClipsDocument(value, invalid);
  if (foldAsciiCase(document.section) !== foldAsciiCase(families.section)) {
    throw invalid(`section ${document.section} is not the animation family section ${families.section}`);
  }
  if (document.weaponTypeNames.size !== characterAnimationFamilyWeaponTypes.length ||
    characterAnimationFamilyWeaponTypes.some((weaponType, index) => document.weaponTypeNames.get(index) !== weaponType)) {
    throw invalid(`weaponTypes must index ${characterAnimationFamilyWeaponTypes.join(", ")} from 0`);
  }
  const slotKeys = servedSlotKeys(families);
  const unservedReference = [...document.clipsOfKeys.keys()].find(key => !slotKeys.has(key));
  if (unservedReference !== undefined) throw invalid(`${unservedReference} binds no served animation family slot`);
  const unboundSlot = [...slotKeys].find(key => !document.clipsOfKeys.has(key));
  if (unboundSlot !== undefined) throw invalid(`served animation family slot ${unboundSlot} has no clip reference`);
  const familyGapReasons = new Map(families.gaps.map(gap => [gap.family, gap.reason] as const));
  return animationFamilyClipsOfDocument(document, (key): NativeFamilyClipRead => {
    const reason = familyGapReasons.get(familyOfKey(key));
    return reason === undefined ? { status: "none" } : { status: "unbound", referenceStatus: reason };
  });
}
