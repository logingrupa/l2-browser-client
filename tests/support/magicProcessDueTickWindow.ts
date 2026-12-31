export const magicProcessDueTestSource = "MagicProcess 0x10511ab0 tests ActiveTime > due[slice] before it adds dt (rea-deliveries/20261230-cast-timing-rw7 q2.json)";

export interface TransitionTickWindow {
  readonly afterSeconds: number;
  readonly atMostSeconds: number;
}

export function transitionWindowOfTheTickThatStartsPastTheDue(dueSeconds: number, shortestTickSeconds: number, longestTickSeconds: number): TransitionTickWindow {
  return { afterSeconds: dueSeconds + shortestTickSeconds, atMostSeconds: dueSeconds + 2 * longestTickSeconds };
}
