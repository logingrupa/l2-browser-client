import type { ActorClipEvent } from "./actorClipEvents";

export const attackShotNotifyType = "AnimNotify_AttackShot";
export const boneScaleNotifyType = "AnimNotify_BoneScale";
export type AttackNotifyType = "AnimNotify_AttackVoice" | "AnimNotify_AttackItem" | typeof attackShotNotifyType;

const attackNotifyTypes: ReadonlySet<string> = new Set<AttackNotifyType>(["AnimNotify_AttackVoice", "AnimNotify_AttackItem", attackShotNotifyType]);

export interface AttackNotify {
  readonly eventOrdinal: number;
  readonly type: AttackNotifyType;
  readonly notify: string;
  readonly time: number;
  readonly random: number | null;
  readonly volume: number | null;
  readonly radius: number | null;
  readonly shot: { readonly index: number; readonly count: number } | null;
}

function isAttackNotifyType(type: string): type is AttackNotifyType {
  return attackNotifyTypes.has(type);
}

function finiteProperty(properties: ActorClipEvent["properties"], name: string): number | null {
  const value = properties[name];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function attackNotifyWithoutShotOrdinal(event: ActorClipEvent, type: AttackNotifyType): Omit<AttackNotify, "shot"> {
  return { eventOrdinal: event.ordinal, type, notify: event.notifyObject ?? type, time: event.timeSeconds, random: finiteProperty(event.properties, "Random"),
    volume: finiteProperty(event.properties, "Volume"), radius: finiteProperty(event.properties, "Radius") };
}

export function attackShotNotifiesInSourceOrder(clipEvents: readonly ActorClipEvent[]): readonly ActorClipEvent[] {
  return clipEvents.filter(event => event.type === attackShotNotifyType);
}

export function attackShotNotifiesInTimeOrder(clipEvents: readonly ActorClipEvent[]): readonly ActorClipEvent[] {
  return [...attackShotNotifiesInSourceOrder(clipEvents)].sort((first, second) => first.timeSeconds - second.timeSeconds);
}

export const attackShotCountWithoutAnimationObject = -1;

interface ClipWithEvents {
  readonly name: string;
  readonly events: readonly ActorClipEvent[];
}

export function attackShotCountOfClip(loadedClips: readonly ClipWithEvents[] | null, clipName: string): number {
  const clip = loadedClips?.find(loaded => loaded.name === clipName);
  return clip === undefined ? attackShotCountWithoutAnimationObject : attackShotNotifiesInSourceOrder(clip.events).length;
}

export function attackNotifiesByClip(events: readonly ActorClipEvent[]): ReadonlyMap<string, readonly AttackNotify[]> {
  const attackEventsByClip = new Map<string, ActorClipEvent[]>();
  for (const event of events) {
    if (!isAttackNotifyType(event.type) || !event.clip) continue;
    attackEventsByClip.set(event.clip, [...attackEventsByClip.get(event.clip) ?? [], event]);
  }
  const numberedNotifiesByClip = new Map<string, readonly AttackNotify[]>();
  for (const [clip, attackEvents] of attackEventsByClip) {
    const count = attackShotNotifiesInSourceOrder(attackEvents).length;
    const notifies = attackEvents.flatMap(event => isAttackNotifyType(event.type) ? [attackNotifyWithoutShotOrdinal(event, event.type)] : [])
      .sort((first, second) => first.time - second.time);
    let shotIndex = 0;
    numberedNotifiesByClip.set(clip, notifies.map(notify => ({ ...notify, shot: notify.type === attackShotNotifyType ? { index: ++shotIndex, count } : null })));
  }
  return numberedNotifiesByClip;
}
