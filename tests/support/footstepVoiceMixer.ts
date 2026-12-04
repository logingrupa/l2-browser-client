import { vi } from "vitest";
import type { WorldAudioPlaybackReceipt, WorldAudioVoice, WorldAudioVoiceOptions } from "../../src/audio/WorldAudioMixer";

export type FootstepVoiceAcceptance = (key: string, owner: string, offsetSeconds: number) => boolean;

const acceptEveryVoice: FootstepVoiceAcceptance = () => true;

export function footstepVoiceMixer(accepts: FootstepVoiceAcceptance = acceptEveryVoice) {
  let nextId = 0;
  const receiptOf = (key: string, owner: string, offsetSeconds = 0): WorldAudioPlaybackReceipt | null =>
    accepts(key, owner, offsetSeconds) ? { id: ++nextId, key, owner, offsetSeconds, contextTime: 10, durationSeconds: 2 } : null;
  const startVoice = vi.fn((key: string, options: WorldAudioVoiceOptions): WorldAudioVoice | null => {
    const receipt = receiptOf(key, options.owner, options.offsetSeconds);
    return receipt === null ? null : { id: receipt.id, key, owner: options.owner, bus: options.bus, loop: false, durationSeconds: receipt.durationSeconds,
      startedAt: receipt.contextTime, active: () => true, setGain() {}, setPosition() {}, stop() {} };
  });
  return { stopOwner: vi.fn<(owner: string) => void>(), play: vi.fn(receiptOf), startVoice };
}
