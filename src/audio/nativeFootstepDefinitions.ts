import type { AssetPackage } from "../assets/package/readAssetPackage";
import { parseActorClipEvents, type ActorClipEvent } from "../assets/native/actorClipEvents";
import { admitFootstepNotifyRow, footstepNotifyBankProperties, type FootstepNotifyRow } from "./nativeFootstepNotifyRule";
import type { NativeFootstepDefinition, NativeFootstepEvent } from "./nativeFootstepPreview";
import type { FootstepGait } from "./footstepSurfaces";

export interface NativeFootstepGaitClips {
  readonly profileWalkFirstWalks: readonly string[];
  readonly profileRunFirstRuns: readonly string[];
}

const notifySoundType = "AnimNotify_Sound";

function readNotifyRow(event: ActorClipEvent): FootstepNotifyRow {
  const { Volume: volume, Radius: radius, Random: random } = event.properties;
  return admitFootstepNotifyRow({ volume, radius, random: random === undefined ? null : random, sound: event.sound,
    banks: Object.fromEntries(footstepNotifyBankProperties.map(property => [property, event.properties[property]])) },
  `${event.notifyObject ?? event.ordinal} on ${event.clip}`);
}

function clipDefinition(asset: AssetPackage, clip: string, gait: FootstepGait, notifies: readonly ActorClipEvent[]): NativeFootstepDefinition | null {
  const events = notifies.filter(event => event.clip === clip);
  const footstepEvents: NativeFootstepEvent[] = events.map(event => ({
    ordinal: event.ordinal, notify: event.notifyObject ?? `${notifySoundType}${event.ordinal}`, timeSeconds: event.timeSeconds, notifyRow: readNotifyRow(event),
  }));
  if (!footstepEvents.some(event => event.notifyRow.sound === null)) return null;
  const durationSeconds = events[0]!.sourceFrames / events[0]!.sourceRate;
  if (events.some(event => event.sourceFrames / event.sourceRate !== durationSeconds)) {
    throw new Error(`Native footstep notifies on ${clip} disagree on the clip length.`);
  }
  return { asset, clip, durationSeconds, gait, events: footstepEvents };
}

export function nativeFootstepDefinitionsOf(asset: AssetPackage, clips: NativeFootstepGaitClips): readonly NativeFootstepDefinition[] {
  const [profileWalkClip, ...selectableWalkClips] = new Set(clips.profileWalkFirstWalks);
  const [profileRunClip, ...selectableRunClips] = new Set(clips.profileRunFirstRuns);
  if (profileRunClip === undefined) throw new Error("Native footstep definitions need the profile run clip.");
  const gaitClips = new Set([...clips.profileWalkFirstWalks, ...clips.profileRunFirstRuns]);
  const notifies = parseActorClipEvents(asset.manifest.animationEvents).filter(event => event.type === notifySoundType && gaitClips.has(event.clip));
  const walk = profileWalkClip === undefined ? null : clipDefinition(asset, profileWalkClip, "walk", notifies);
  const profileRun = clipDefinition(asset, profileRunClip, "run", notifies);
  if (walk === null || profileRun === null) return [];
  const selectableWalks = selectableWalkClips.flatMap(clip => clipDefinition(asset, clip, "walk", notifies) ?? []);
  const selectableRuns = selectableRunClips.flatMap(clip => clipDefinition(asset, clip, "run", notifies) ?? []);
  return [walk, profileRun, ...selectableWalks, ...selectableRuns];
}
