import { expect } from "vitest";

export const magicProcessDueTestSource = "MagicProcess 0x10511ab0 tests ActiveTime > due[slice] before it adds dt (rea-deliveries/20261230-cast-timing-rw7 q2.json)";

export function expectTransitionInTheTickThatStartsPastTheDue(atTickEndSeconds: number, dueSeconds: number, tickSeconds: number): void {
  const tickStartSeconds = atTickEndSeconds - tickSeconds;
  expect(tickStartSeconds).toBeGreaterThan(dueSeconds - 1e-9);
  expect(tickStartSeconds - tickSeconds).toBeLessThanOrEqual(dueSeconds + 1e-9);
}
