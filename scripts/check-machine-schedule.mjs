import { hostname } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rigaTimeZone = "Europe/Riga";
const rigaWeekdays = Object.freeze(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
const hourMinutePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;
const minutesPerHour = 60;
const exitCodeOutsideWindow = 0;
const exitCodeOnError = 1;
const exitCodeInsideWindow = 2;
const millisecondsPerMinute = 60_000;
const nextWindowSearchMinutes = 8 * 24 * minutesPerHour;
const driveLetterPattern = /^[A-Za-z]:?$/;
const hardDriveNightQuietHours = "owner night quiet hours on the hard drive";

export const MACHINE_WINDOWS = Object.freeze([
  Object.freeze({ host: "PROMINENCE-PC", days: rigaWeekdays, start: "23:15", end: "03:45", reason: "nightly backup" }),
  Object.freeze({ host: "DATABASE-PC", days: Object.freeze(["Sun"]), start: "10:30", end: "14:30", reason: "church livestream relay" }),
]);

export const DRIVE_WINDOWS = Object.freeze([
  Object.freeze({ host: "DATABASE-PC", drive: "D:", days: Object.freeze(["Sun"]), start: "10:30", end: "14:30", reason: "church livestream relay VM disk" }),
  Object.freeze({ host: "DATABASE-PC", drive: "D:", days: Object.freeze(["Thu"]), start: "19:00", end: "21:30", reason: "church livestream relay VM disk" }),
  ...["W:", "Y:", "Z:"].map((drive) => Object.freeze({ host: "DATABASE-PC", drive, days: rigaWeekdays, start: "20:00", end: "08:00", reason: hardDriveNightQuietHours })),
]);

const rigaWallClockFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: rigaTimeZone,
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  timeZoneName: "longOffset",
});

function requireValidInstant(instant) {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) throw new Error(`instant must be a valid Date: ${String(instant)}`);
  return instant;
}

function minuteOfDayFromHourMinute(hourMinute) {
  const match = hourMinutePattern.exec(hourMinute);
  if (match === null) throw new Error(`machine window time must be HH:MM: ${hourMinute}`);
  return Number(match[1]) * minutesPerHour + Number(match[2]);
}

function utcOffsetFromTimeZoneName(timeZoneName) {
  return timeZoneName === "GMT" ? "+00:00" : timeZoneName.replace(/^GMT/, "");
}

export function rigaWallClock(instant) {
  const parts = Object.fromEntries(rigaWallClockFormat.formatToParts(requireValidInstant(instant)).map((part) => [part.type, part.value]));
  if (!rigaWeekdays.includes(parts.weekday)) throw new Error(`unexpected Riga weekday: ${parts.weekday}`);
  return {
    weekday: parts.weekday,
    minuteOfDay: Number(parts.hour) * minutesPerHour + Number(parts.minute),
    isoDate: `${parts.year}-${parts.month}-${parts.day}`,
    isoTime: `${parts.hour}:${parts.minute}:${parts.second}`,
    offset: utcOffsetFromTimeZoneName(parts.timeZoneName),
  };
}

function previousRigaWeekday(weekday) {
  return rigaWeekdays[(rigaWeekdays.indexOf(weekday) + rigaWeekdays.length - 1) % rigaWeekdays.length];
}

function isMachineWindowActive(machineWindow, wallClock) {
  const startMinute = minuteOfDayFromHourMinute(machineWindow.start);
  const endMinute = minuteOfDayFromHourMinute(machineWindow.end);
  const minute = wallClock.minuteOfDay;
  if (startMinute <= endMinute) return machineWindow.days.includes(wallClock.weekday) && minute >= startMinute && minute < endMinute;
  return (machineWindow.days.includes(wallClock.weekday) && minute >= startMinute)
    || (machineWindow.days.includes(previousRigaWeekday(wallClock.weekday)) && minute < endMinute);
}

export function findActiveMachineWindow(hostName, instant) {
  const host = hostName.toUpperCase();
  const wallClock = rigaWallClock(instant);
  return MACHINE_WINDOWS.find((machineWindow) => machineWindow.host === host && isMachineWindowActive(machineWindow, wallClock)) ?? null;
}

export function normalizeDriveLetter(drive) {
  if (!driveLetterPattern.test(drive)) throw new Error(`drive must be a letter such as D or D:: ${drive}`);
  return `${drive[0].toUpperCase()}:`;
}

function windowsForHostAndDrive(hostName, drive) {
  const host = hostName.toUpperCase();
  const driveLetter = normalizeDriveLetter(drive);
  return [...MACHINE_WINDOWS, ...DRIVE_WINDOWS].filter((machineWindow) => machineWindow.host === host
    && (machineWindow.drive === undefined || machineWindow.drive === driveLetter));
}

export function findActiveDriveWindow(hostName, drive, instant) {
  const wallClock = rigaWallClock(instant);
  return windowsForHostAndDrive(hostName, drive).find((machineWindow) => isMachineWindowActive(machineWindow, wallClock)) ?? null;
}

export function findNextDriveWindowStart(hostName, drive, instant) {
  const windows = windowsForHostAndDrive(hostName, drive);
  const firstMinute = Math.floor(requireValidInstant(instant).getTime() / millisecondsPerMinute) + 1;
  for (let minuteOffset = 0; minuteOffset < nextWindowSearchMinutes; minuteOffset += 1) {
    const candidate = new Date((firstMinute + minuteOffset) * millisecondsPerMinute);
    const previous = new Date(candidate.getTime() - millisecondsPerMinute);
    const isStart = (machineWindow) => isMachineWindowActive(machineWindow, rigaWallClock(candidate))
      && !isMachineWindowActive(machineWindow, rigaWallClock(previous));
    if (windows.some(isStart)) return candidate;
  }
  return null;
}

export function formatRigaTimestamp(instant) {
  const wallClock = rigaWallClock(instant);
  return `${wallClock.isoDate}T${wallClock.isoTime}${wallClock.offset}`;
}

export function describeActiveMachineWindow(machineWindow, rigaTime) {
  return `inside ${machineWindow.reason} window ${machineWindow.days.join(",")} ${machineWindow.start}-${machineWindow.end} Riga (now ${rigaTime})`;
}

function readCommandLineOptions(argumentList) {
  const options = { hostName: hostname(), instant: new Date(), drive: null };
  for (let index = 0; index < argumentList.length; index += 2) {
    const optionName = argumentList[index];
    const optionValue = argumentList[index + 1];
    if (!["--host", "--at", "--drive"].includes(optionName)) {
      throw new Error(`unknown option ${optionName}; use --host <name>, --at <ISO instant> and --drive <letter>`);
    }
    if (optionValue === undefined || optionValue === "") throw new Error(`${optionName} needs a value`);
    if (optionName === "--host") options.hostName = optionValue;
    else if (optionName === "--drive") options.drive = normalizeDriveLetter(optionValue);
    else options.instant = requireValidInstant(new Date(optionValue));
  }
  return options;
}

function scheduleDocument(host, drive, instant) {
  const rigaTime = formatRigaTimestamp(instant);
  if (drive === null) return { host, rigaTime, activeWindow: findActiveMachineWindow(host, instant) };
  const nextWindowStart = findNextDriveWindowStart(host, drive, instant);
  return { host, drive, rigaTime, activeWindow: findActiveDriveWindow(host, drive, instant),
    nextWindowStart: nextWindowStart === null ? null : nextWindowStart.toISOString() };
}

function runMachineScheduleCheck() {
  const { hostName, instant, drive } = readCommandLineOptions(process.argv.slice(2));
  const host = hostName.toUpperCase();
  const schedule = scheduleDocument(host, drive, instant);
  const { rigaTime, activeWindow } = schedule;
  console.log(JSON.stringify(schedule));
  if (activeWindow === null) return exitCodeOutsideWindow;
  console.error(`${describeActiveMachineWindow(activeWindow, rigaTime)}; stop and resume later`);
  return exitCodeInsideWindow;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = runMachineScheduleCheck();
  } catch (error) {
    console.error(error.message);
    process.exitCode = exitCodeOnError;
  }
}
