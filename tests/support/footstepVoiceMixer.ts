import { vi } from "vitest";
import type { WorldAudioPlaybackReceipt, WorldAudioVoice, WorldAudioVoiceOptions } from "../../src/audio/WorldAudioMixer";

export type FootstepVoiceAcceptance = (key: string, owner: string) => boolean;

const acceptEveryVoice: FootstepVoiceAcceptance = () => true;

export function footstepVoiceMixer(accepts: FootstepVoiceAcceptance = acceptEveryVoice) {
  let nextId = 0;
  const receiptOf = (key: string, owner: string): WorldAudioPlaybackReceipt | null =>
    accepts(key, owner) ? { id: ++nextId, key, owner, contextTime: 10, durationSeconds: 2 } : null;
  const startVoice = vi.fn((key: string, options: WorldAudioVoiceOptions): WorldAudioVoice | null => {
    const receipt = receiptOf(key, options.owner);
    return receipt === null ? null : { id: receipt.id, key, owner: options.owner, bus: options.bus, loop: false, durationSeconds: receipt.durationSeconds,
      startedAt: receipt.contextTime, active: () => true, setGain() {}, setPosition() {}, stop() {} };
  });
  return { stopOwner: vi.fn<(owner: string) => void>(), play: vi.fn(receiptOf), startVoice };
}
