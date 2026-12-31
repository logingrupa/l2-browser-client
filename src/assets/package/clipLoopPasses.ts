export function loopOccurrenceSeconds(cueSeconds: number, loopSeconds: number, pass: number): number {
  return pass * loopSeconds + cueSeconds;
}

function lastLoopPassAtOrBefore(cueSeconds: number, loopSeconds: number, endSeconds: number): number {
  let pass = Math.floor((endSeconds - cueSeconds) / loopSeconds);
  while (loopOccurrenceSeconds(cueSeconds, loopSeconds, pass + 1) <= endSeconds) pass += 1;
  while (loopOccurrenceSeconds(cueSeconds, loopSeconds, pass) > endSeconds) pass -= 1;
  return pass;
}

export function firstLoopPassAfter(cueSeconds: number, loopSeconds: number, startSeconds: number): number {
  return lastLoopPassAtOrBefore(cueSeconds, loopSeconds, startSeconds) + 1;
}
