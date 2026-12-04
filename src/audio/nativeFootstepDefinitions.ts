import type { AssetPackage } from "../assets/package/readAssetPackage";
import { parseActorClipEvents, type ActorClipEvent } from "../assets/native/actorClipEvents";
import { footstepNotifyBankProperties, type FootstepNotifyBankProperty, type FootstepNotifyRow } from "./nativeFootstepNotifyRule";
import type { NativeFootstepDefinition, NativeFootstepEvent } from "./nativeFootstepPreview";
import type { FootstepGait } from "./footstepSurfaces";

export interface NativeFootstepGaitClips {
  readonly walk: string | undefined;
  readonly run: string;
}

export interface NativeFootstepDefinitionSelection {
  readonly definitions: readonly NativeFootstepDefinition[];
  readonly explicitSoundNotifies: readonly string[];
}

const notifySoundType = "AnimNotify_Sound";
const notifyBankSlotCount = 3;

function requireNotifyRow(condition: unknown, event: ActorClipEvent, field: string): asserts condition {
  if (!condition) throw new Error(`Native footstep notify ${event.notifyObject ?? event.ordinal} on ${event.clip} has an invalid ${field}.`);
}

function readNotifyBank(event: ActorClipEvent, property: FootstepNotifyBankProperty): readonly string[] {
  const value = event.properties[property];
  requireNotifyRow(Array.isArray(value) && value.length === notifyBankSlotCount && value.every(name => typeof name === "string"), event, property);
  return [...value as string[]];
}

function readNotifyRow(event: ActorClipEvent): FootstepNotifyRow {
  const { Volume: volume, Radius: radius, Random: random } = event.properties;
  requireNotifyRow(typeof volume === "number" && Number.isFinite(volume) && volume >= 0, event, "Volume");
  requireNotifyRow(typeof radius === "number" && Number.isFinite(radius) && radius >= 0, event, "Radius");
  requireNotifyRow(random === undefined || typeof random === "number" && Number.isFinite(random), event, "Random");
  const banks = Object.fromEntries(footstepNotifyBankProperties.map(property => [property, readNotifyBank(event, property)])) as
    Record<FootstepNotifyBankProperty, readonly string[]>;
  return { volume, radius, random: random === undefined ? null : random, banks };
}

function clipDefinition(asset: AssetPackage, clip: string, gait: FootstepGait, notifies: readonly ActorClipEvent[]): NativeFootstepDefinition | null {
  const events = notifies.filter(event => event.clip === clip);
  if (events.length === 0) return null;
  const durationSeconds = events[0]!.sourceFrames / events[0]!.sourceRate;
  if (events.some(event => event.sourceFrames / event.sourceRate !== durationSeconds)) {
    throw new Error(`Native footstep notifies on ${clip} disagree on the clip length.`);
  }
  const footstepEvents: NativeFootstepEvent[] = events.map(event => ({
    ordinal: event.ordinal, notify: event.notifyObject ?? `${notifySoundType}${event.ordinal}`, timeSeconds: event.timeSeconds, notifyRow: readNotifyRow(event),
  }));
  return { asset, clip, durationSeconds, gait, events: footstepEvents };
}

export function nativeFootstepDefinitionsOf(asset: AssetPackage, clips: NativeFootstepGaitClips): NativeFootstepDefinitionSelection {
  const gaitClips = new Set([clips.walk, clips.run]);
  const notifies = parseActorClipEvents(asset.manifest.animationEvents).filter(event => event.type === notifySoundType && gaitClips.has(event.clip));
  const explicitSoundNotifies = notifies.filter(event => event.sound !== null).map(event => event.notifyObject ?? `${notifySoundType}${event.ordinal}`);
  const surfaceNotifies = notifies.filter(event => event.sound === null);
  const walk = clips.walk === undefined ? null : clipDefinition(asset, clips.walk, "walk", surfaceNotifies);
  const run = clipDefinition(asset, clips.run, "run", surfaceNotifies);
  return { definitions: walk !== null && run !== null ? [walk, run] : [], explicitSoundNotifies };
}
