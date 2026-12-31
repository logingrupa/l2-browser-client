import { expect } from "vitest";
import { transitionWindowOfTheTickThatStartsPastTheDue } from "../../support/magicProcessDueTickWindow";

export { magicProcessDueTestSource } from "../../support/magicProcessDueTickWindow";

export function expectTransitionInTheTickThatStartsPastTheDue(atTickEndSeconds: number, dueSeconds: number, tickSeconds: number): void {
  const window = transitionWindowOfTheTickThatStartsPastTheDue(dueSeconds, tickSeconds, tickSeconds);
  expect(atTickEndSeconds).toBeGreaterThan(window.afterSeconds - 1e-9);
  expect(atTickEndSeconds).toBeLessThanOrEqual(window.atMostSeconds + 1e-9);
}
