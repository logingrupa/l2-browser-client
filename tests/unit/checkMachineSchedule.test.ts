import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  DRIVE_WINDOWS, MACHINE_WINDOWS, findActiveDriveWindow, findActiveMachineWindow, findNextDriveWindowStart, formatRigaTimestamp,
  normalizeDriveLetter, rigaWallClock,
} from "../../scripts/check-machine-schedule.mjs";
import { refuseTestRunInsideMachineWindow } from "../browser/support/machineScheduleConfigGuard";

const machineScheduleScriptPath = "scripts/check-machine-schedule.mjs";

function runMachineScheduleCommand(argumentList: readonly string[]) {
  const completed = spawnSync(process.execPath, [machineScheduleScriptPath, ...argumentList], { encoding: "utf8" });
  return { status: completed.status, stdout: completed.stdout, stderr: completed.stderr };
}

function activeWindowAt(hostName: string, isoInstant: string) {
  return findActiveMachineWindow(hostName, new Date(isoInstant));
}

describe("machine windows", () => {
  it("holds the PROMINENCE-PC nightly backup and the DATABASE-PC Sunday church livestream relay windows", () => {
    expect(MACHINE_WINDOWS).toEqual([
      { host: "PROMINENCE-PC", days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], start: "23:15", end: "03:45", reason: "nightly backup" },
      { host: "DATABASE-PC", days: ["Sun"], start: "10:30", end: "14:30", reason: "church livestream relay" },
    ]);
  });

  it("refuses DATABASE-PC from 10:30 to 14:30 Riga on Sundays only", () => {
    expect(activeWindowAt("DATABASE-PC", "2026-11-29T08:30:00Z")?.reason).toBe("church livestream relay");
    expect(activeWindowAt("DATABASE-PC", "2026-11-29T08:29:00Z")).toBeNull();
    expect(activeWindowAt("DATABASE-PC", "2026-11-29T12:29:00Z")?.reason).toBe("church livestream relay");
    expect(activeWindowAt("DATABASE-PC", "2026-11-29T12:30:00Z")).toBeNull();
    expect(activeWindowAt("DATABASE-PC", "2026-11-30T09:00:00Z")).toBeNull();
    expect(activeWindowAt("DATABASE-PC", "2026-07-05T07:30:00Z")?.reason).toBe("church livestream relay");
  });

  it("starts inclusive and ends exclusive across midnight", () => {
    expect(activeWindowAt("PROMINENCE-PC", "2026-11-10T21:15:00Z")?.reason).toBe("nightly backup");
    expect(activeWindowAt("PROMINENCE-PC", "2026-11-10T21:14:00Z")).toBeNull();
    expect(activeWindowAt("PROMINENCE-PC", "2026-11-11T01:44:00Z")?.reason).toBe("nightly backup");
    expect(activeWindowAt("PROMINENCE-PC", "2026-11-11T01:45:00Z")).toBeNull();
  });

  it("follows the Riga offset through the daylight saving change and in summer", () => {
    expect(activeWindowAt("PROMINENCE-PC", "2026-03-29T00:59:00Z")?.reason).toBe("nightly backup");
    expect(activeWindowAt("PROMINENCE-PC", "2026-03-29T01:00:00Z")).toBeNull();
    expect(activeWindowAt("PROMINENCE-PC", "2026-07-01T20:15:00Z")?.reason).toBe("nightly backup");
    expect(activeWindowAt("PROMINENCE-PC", "2026-07-01T20:14:00Z")).toBeNull();
  });

  it("gives DATABASE-PC outside Sunday mornings and unknown hosts no window and matches host names without case", () => {
    expect(activeWindowAt("DATABASE-PC", "2026-11-08T08:00:00Z")).toBeNull();
    expect(activeWindowAt("DATABASE-PC", "2026-11-12T17:00:00Z")).toBeNull();
    expect(activeWindowAt("IMPORTA-PC", "2026-11-10T21:15:00Z")).toBeNull();
    expect(activeWindowAt("prominence-pc", "2026-11-10T21:15:00Z")?.host).toBe("PROMINENCE-PC");
  });
});

function activeDriveWindowAt(drive: string, isoInstant: string) {
  return findActiveDriveWindow("DATABASE-PC", drive, new Date(isoInstant));
}

describe("drive windows", () => {
  const churchRelayDisk = "church livestream relay VM disk";

  it("holds the DATABASE-PC D: church relay VM disk windows and the night quiet hours of the W:, Y: and Z: hard drives", () => {
    const everyDay = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const nightQuietHours = "owner night quiet hours on the hard drive";
    expect(DRIVE_WINDOWS).toEqual([
      { host: "DATABASE-PC", drive: "D:", days: ["Sun"], start: "10:30", end: "14:30", reason: churchRelayDisk },
      { host: "DATABASE-PC", drive: "D:", days: ["Thu"], start: "19:00", end: "21:30", reason: churchRelayDisk },
      ...["W:", "Y:", "Z:"].map((drive) => ({ host: "DATABASE-PC", drive, days: everyDay, start: "20:00", end: "08:00", reason: nightQuietHours })),
    ]);
  });

  it("refuses the hard drives every night from 20:00 to 08:00 Riga, starting inclusive and ending exclusive, and leaves D: alone", () => {
    const nightQuietHours = "owner night quiet hours on the hard drive";
    expect(activeDriveWindowAt("Y:", "2026-12-04T17:59:00Z")).toBeNull();
    expect(activeDriveWindowAt("Y:", "2026-12-04T18:00:00Z")?.reason).toBe(nightQuietHours);
    expect(activeDriveWindowAt("w", "2026-12-05T05:59:00Z")?.reason).toBe(nightQuietHours);
    expect(activeDriveWindowAt("Z:", "2026-12-05T06:00:00Z")).toBeNull();
    expect(activeDriveWindowAt("D:", "2026-12-04T18:00:00Z")).toBeNull();
    expect(findNextDriveWindowStart("DATABASE-PC", "Y:", new Date("2026-12-05T06:00:00Z"))?.toISOString()).toBe("2026-12-05T18:00:00.000Z");
  });

  it("refuses D: on Thursday from 19:00 to 21:30 Riga, starting inclusive and ending exclusive", () => {
    expect(activeDriveWindowAt("D:", "2026-12-03T16:59:00Z")).toBeNull();
    expect(activeDriveWindowAt("D:", "2026-12-03T17:00:00Z")?.reason).toBe(churchRelayDisk);
    expect(activeDriveWindowAt("D:", "2026-12-03T19:29:00Z")?.reason).toBe(churchRelayDisk);
    expect(activeDriveWindowAt("D:", "2026-12-03T19:30:00Z")).toBeNull();
  });

  it("refuses D: on Sunday from 10:30 to 14:30 Riga with the drive window and every drive with the machine window", () => {
    expect(activeDriveWindowAt("D:", "2026-12-06T08:29:00Z")).toBeNull();
    expect(activeDriveWindowAt("D:", "2026-12-06T08:30:00Z")?.reason).toBe("church livestream relay");
    expect(activeDriveWindowAt("D:", "2026-12-06T12:29:00Z")?.host).toBe("DATABASE-PC");
    expect(activeDriveWindowAt("D:", "2026-12-06T12:30:00Z")).toBeNull();
    expect(activeDriveWindowAt("E:", "2026-12-06T08:30:00Z")?.reason).toBe("church livestream relay");
    expect(activeDriveWindowAt("E:", "2026-12-03T17:00:00Z")).toBeNull();
    expect(findActiveDriveWindow("PROMINENCE-PC", "D:", new Date("2026-12-03T17:00:00Z"))).toBeNull();
  });

  it("follows the Riga summer offset and the autumn daylight saving change", () => {
    expect(activeDriveWindowAt("D:", "2026-07-02T15:59:00Z")).toBeNull();
    expect(activeDriveWindowAt("D:", "2026-07-02T16:00:00Z")?.reason).toBe(churchRelayDisk);
    expect(activeDriveWindowAt("d", "2026-10-25T08:30:00Z")?.reason).toBe("church livestream relay");
    expect(activeDriveWindowAt("D:", "2026-10-25T08:29:00Z")).toBeNull();
  });

  it("accepts a drive as one letter with or without its colon and refuses anything else", () => {
    expect(["d", "D", "D:", "d:"].map(normalizeDriveLetter)).toEqual(["D:", "D:", "D:", "D:"]);
    for (const refusedDrive of ["d:\\", "D:/", "DD", "1:", ""]) expect(() => normalizeDriveLetter(refusedDrive)).toThrow("drive must be a letter");
  });

  it("gives the next window start for a drive", () => {
    expect(findNextDriveWindowStart("DATABASE-PC", "D:", new Date("2026-12-02T10:00:00Z"))?.toISOString()).toBe("2026-12-03T17:00:00.000Z");
    expect(findNextDriveWindowStart("DATABASE-PC", "D:", new Date("2026-12-03T17:00:00Z"))?.toISOString()).toBe("2026-12-06T08:30:00.000Z");
    expect(findNextDriveWindowStart("DATABASE-PC", "E:", new Date("2026-12-02T10:00:00Z"))?.toISOString()).toBe("2026-12-06T08:30:00.000Z");
    expect(findNextDriveWindowStart("IMPORTA-PC", "D:", new Date("2026-12-02T10:00:00Z"))).toBeNull();
  });
});

describe("Riga wall clock", () => {
  it("formats Riga timestamps with the winter and summer offsets", () => {
    expect(formatRigaTimestamp(new Date("2026-11-08T08:05:00Z"))).toBe("2026-11-08T10:05:00+02:00");
    expect(formatRigaTimestamp(new Date("2026-07-05T08:05:00Z"))).toBe("2026-07-05T11:05:00+03:00");
  });

  it("reads the Riga weekday and minute of day", () => {
    expect(rigaWallClock(new Date("2026-11-08T22:30:00Z"))).toEqual({
      weekday: "Mon", minuteOfDay: 30, isoDate: "2026-11-09", isoTime: "00:30:00", offset: "+02:00",
    });
  });

  it("refuses an invalid instant", () => {
    expect(() => formatRigaTimestamp(new Date("not-a-date"))).toThrow("instant must be a valid Date");
  });
});

describe("machine schedule command line", () => {
  it("exits 2 inside a window with the window on stdout and stderr", () => {
    const result = runMachineScheduleCommand(["--host", "PROMINENCE-PC", "--at", "2026-11-10T21:15:00Z"]);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout)).toEqual({
      host: "PROMINENCE-PC",
      rigaTime: "2026-11-10T23:15:00+02:00",
      activeWindow: { host: "PROMINENCE-PC", days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], start: "23:15", end: "03:45", reason: "nightly backup" },
    });
    expect(result.stderr).toContain("inside nightly backup window");
    expect(result.stderr).toContain("2026-11-10T23:15:00+02:00");
  });

  it("exits 0 outside a window", () => {
    const prominenceNoon = runMachineScheduleCommand(["--host", "PROMINENCE-PC", "--at", "2026-11-10T12:00:00Z"]);
    expect(prominenceNoon.status).toBe(0);
    expect(JSON.parse(prominenceNoon.stdout).activeWindow).toBeNull();
    const databaseSunday = runMachineScheduleCommand(["--host", "DATABASE-PC", "--at", "2026-11-08T08:00:00Z"]);
    expect(databaseSunday.status).toBe(0);
    expect(JSON.parse(databaseSunday.stdout)).toEqual({ host: "DATABASE-PC", rigaTime: "2026-11-08T10:00:00+02:00", activeWindow: null });
  });

  it("adds the drive and its next window start with --drive and keeps the exit codes", () => {
    const thursdayEvening = runMachineScheduleCommand(["--host", "DATABASE-PC", "--drive", "d", "--at", "2026-12-03T17:00:00Z"]);
    expect(thursdayEvening.status).toBe(2);
    expect(JSON.parse(thursdayEvening.stdout)).toEqual({
      host: "DATABASE-PC", drive: "D:", rigaTime: "2026-12-03T19:00:00+02:00",
      activeWindow: { host: "DATABASE-PC", drive: "D:", days: ["Thu"], start: "19:00", end: "21:30", reason: "church livestream relay VM disk" },
      nextWindowStart: "2026-12-06T08:30:00.000Z",
    });
    expect(thursdayEvening.stderr).toContain("inside church livestream relay VM disk window Thu 19:00-21:30 Riga");
    const thursdayAfternoon = runMachineScheduleCommand(["--host", "DATABASE-PC", "--drive", "D:", "--at", "2026-12-03T16:59:00Z"]);
    expect(thursdayAfternoon.status).toBe(0);
    expect(JSON.parse(thursdayAfternoon.stdout).nextWindowStart).toBe("2026-12-03T17:00:00.000Z");
  });

  it("keeps the output without --drive unchanged inside a D: window", () => {
    const result = runMachineScheduleCommand(["--host", "DATABASE-PC", "--at", "2026-12-03T17:00:00Z"]);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ host: "DATABASE-PC", rigaTime: "2026-12-03T19:00:00+02:00", activeWindow: null });
  });

  it("exits 1 on a drive that is not a letter", () => {
    const result = runMachineScheduleCommand(["--drive", "D:/l2b-cold"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("drive must be a letter");
  });

  it("exits 1 on an unparsable instant or an unknown option", () => {
    const unparsable = runMachineScheduleCommand(["--at", "not-a-date"]);
    expect(unparsable.status).toBe(1);
    expect(unparsable.stderr).toContain("instant must be a valid Date");
    const unknownOption = runMachineScheduleCommand(["--window", "x"]);
    expect(unknownOption.status).toBe(1);
    expect(unknownOption.stderr).toContain("unknown option --window");
  });
});

describe("Playwright config guard", () => {
  it("refuses a run inside a machine window with the window and Riga time", () => {
    expect(() => refuseTestRunInsideMachineWindow("PROMINENCE-PC", new Date("2026-11-10T21:30:00Z"))).toThrow(
      "Playwright run refused: inside nightly backup window Mon,Tue,Wed,Thu,Fri,Sat,Sun 23:15-03:45 Riga (now 2026-11-10T23:30:00+02:00)",
    );
  });

  it("returns outside a machine window", () => {
    expect(refuseTestRunInsideMachineWindow("PROMINENCE-PC", new Date("2026-11-10T12:00:00Z"))).toBeUndefined();
    expect(refuseTestRunInsideMachineWindow("DATABASE-PC", new Date("2026-11-08T08:00:00Z"))).toBeUndefined();
  });
});
