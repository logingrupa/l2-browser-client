import type { Page } from "@playwright/test";
import { parseActorClipEvents } from "../../../src/assets/native/actorClipEvents";
import { readServedLocalPlayerPackage } from "./servedLocalPlayerPackage";

const animationFamiliesFileName = "animation-families.json";
const gaitAnimationFields = ["WalkAnimName", "RunAnimName"] as const;
const notifySoundType = "AnimNotify_Sound";
const unnamedNotifySounds: ReadonlySet<string | null> = new Set([null, "", "None"]);

interface ServedAnimationFamily { readonly fields?: Readonly<Record<string, { readonly value?: unknown }>> }

function gaitClipNamesOfFamilies(familiesDocument: unknown): ReadonlySet<string> {
  const families = (familiesDocument as { families?: readonly ServedAnimationFamily[] }).families;
  if (!Array.isArray(families)) throw new Error(`The served ${animationFamiliesFileName} has no families list.`);
  return new Set(families.flatMap(family => gaitAnimationFields.flatMap(field => {
    const value = family.fields?.[field]?.value;
    return typeof value === "string" ? [value.toLowerCase()] : [];
  })));
}

export async function servedLocalPlayerGaitClipsCarryingFootstepNotifies(page: Page): Promise<readonly string[]> {
  const archive = await readServedLocalPlayerPackage(page);
  const familiesFile = archive.files.get(animationFamiliesFileName);
  if (familiesFile === undefined) throw new Error(`The served archive of ${archive.manifest.id} has no ${animationFamiliesFileName}.`);
  const gaitClipNames = gaitClipNamesOfFamilies(JSON.parse(new TextDecoder().decode(familiesFile)));
  const footstepClips = parseActorClipEvents(archive.manifest.animationEvents)
    .filter(event => event.type === notifySoundType && unnamedNotifySounds.has(event.sound) && gaitClipNames.has(event.clip.toLowerCase()))
    .map(event => event.clip);
  return [...new Set(footstepClips)].sort();
}
