import type { ActorClipEvent } from "./actorClipEvents";

export const attackShotNotifyType = "AnimNotify_AttackShot";
export type AttackNotifyType = "AnimNotify_AttackVoice" | "AnimNotify_AttackItem" | typeof attackShotNotifyType;

const attackNotifyTypes: ReadonlySet<string> = new Set<AttackNotifyType>(["AnimNotify_AttackVoice", "AnimNotify_AttackItem", attackShotNotifyType]);

export interface AttackNotify {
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
  return { type, notify: event.notifyObject ?? type, time: event.timeSeconds, random: finiteProperty(event.properties, "Random"),
    volume: finiteProperty(event.properties, "Volume"), radius: finiteProperty(event.properties, "Radius") };
}

export function attackShotNotifiesInSourceOrder(clipEvents: readonly ActorClipEvent[]): readonly ActorClipEvent[] {
  return clipEvents.filter(event => event.type === attackShotNotifyType);
}

export function attackShotNotifiesInTimeOrder(clipEvents: readonly ActorClipEvent[]): readonly ActorClipEvent[] {
  return [...attackShotNotifiesInSourceOrder(clipEvents)].sort((first, second) => first.timeSeconds - second.timeSeconds);
}

export function attackNotifiesByClip(events: readonly ActorClipEvent[]): ReadonlyMap<string, readonly AttackNotify[]> {
  const notifiesByClip = new Map<string, Omit<AttackNotify, "shot">[]>();
  for (const event of events) {
    if (!isAttackNotifyType(event.type) || !event.clip) continue;
    const notifies = notifiesByClip.get(event.clip) ?? [];
    notifies.push(attackNotifyWithoutShotOrdinal(event, event.type));
    notifiesByClip.set(event.clip, notifies);
  }
  const numberedNotifiesByClip = new Map<string, readonly AttackNotify[]>();
  for (const [clip, notifies] of notifiesByClip) {
    notifies.sort((first, second) => first.time - second.time);
    const count = notifies.filter(notify => notify.type === attackShotNotifyType).length;
    let shotIndex = 0;
    numberedNotifiesByClip.set(clip, notifies.map(notify => ({ ...notify, shot: notify.type === attackShotNotifyType ? { index: ++shotIndex, count } : null })));
  }
  return numberedNotifiesByClip;
}
