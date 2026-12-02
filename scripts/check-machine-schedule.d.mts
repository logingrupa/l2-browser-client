export type RigaWeekday = "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat" | "Sun";

export interface MachineWindow {
  readonly host: string;
  readonly days: readonly RigaWeekday[];
  readonly start: string;
  readonly end: string;
  readonly reason: string;
}

export interface RigaWallClock {
  weekday: RigaWeekday;
  minuteOfDay: number;
  isoDate: string;
  isoTime: string;
  offset: string;
}

export interface DriveWindow extends MachineWindow {
  readonly drive: string;
}

export const MACHINE_WINDOWS: readonly MachineWindow[];
export const DRIVE_WINDOWS: readonly DriveWindow[];
export function normalizeDriveLetter(drive: string): string;
export function findActiveDriveWindow(hostName: string, drive: string, instant: Date): MachineWindow | null;
export function findNextDriveWindowStart(hostName: string, drive: string, instant: Date): Date | null;
export function rigaWallClock(instant: Date): RigaWallClock;
export function findActiveMachineWindow(hostName: string, instant: Date): MachineWindow | null;
export function formatRigaTimestamp(instant: Date): string;
export function describeActiveMachineWindow(machineWindow: MachineWindow, rigaTime: string): string;
