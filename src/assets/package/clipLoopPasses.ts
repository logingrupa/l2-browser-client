export function loopOccurrenceSeconds(cueSeconds: number, loopSeconds: number, pass: number): number {
  return pass * loopSeconds + cueSeconds;
}

export function lastLoopPassAtOrBefore(cueSeconds: number, loopSeconds: number, endSeconds: number): number {
  let pass = Math.floor((endSeconds - cueSeconds) / loopSeconds);
  while (loopOccurrenceSeconds(cueSeconds, loopSeconds, pass + 1) <= endSeconds) pass += 1;
  while (loopOccurrenceSeconds(cueSeconds, loopSeconds, pass) > endSeconds) pass -= 1;
  return pass;
}

export function firstLoopPassAfter(cueSeconds: number, loopSeconds: number, startSeconds: number, includeStart: boolean): number {
  const passAtOrBeforeStart = lastLoopPassAtOrBefore(cueSeconds, loopSeconds, startSeconds);
  const startsOnThatPass = loopOccurrenceSeconds(cueSeconds, loopSeconds, passAtOrBeforeStart) === startSeconds;
  return includeStart && startsOnThatPass ? passAtOrBeforeStart : passAtOrBeforeStart + 1;
}
