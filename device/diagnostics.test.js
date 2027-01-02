import {
  collectDiagnostics,
  isRootReadOnly,
  parseMeminfo,
  parseThrottled,
  parseWireless,
} from "./diagnostics.js";

jest.mock("./sensors.js", () => ({ getSensorStatus: () => ({ reads: 1 }) }));

test("reads memory use", () => {
  const text = [
    "MemTotal:         437936 kB",
    "MemFree:           50000 kB",
    "MemAvailable:     204800 kB",
    "SwapTotal:        102400 kB",
    "SwapFree:          51200 kB",
  ].join("\n");

  expect(parseMeminfo(text)).toEqual({
    memoryTotalMb: 428,
    memoryAvailableMb: 200,
    swapUsedMb: 50,
  });
});

test("reads the wifi signal", () => {
  const header =
    "Inter-| sta-|   Quality        |   Discarded packets\n" +
    " face | tus | link level noise |  nwid  crypt   frag\n";

  expect(
    parseWireless(`${header} wlan0: 0000   58.  -52.  -256        0      0`)
  ).toEqual({ quality: 58, signalDbm: -52 });
  expect(parseWireless(header)).toBeNull();
});

test("reads power problems", () => {
  expect(parseThrottled("throttled=0x50000\n")).toEqual({
    flags: "0x50000",
    underVoltageNow: false,
    throttledNow: false,
    underVoltageSinceBoot: true,
    throttledSinceBoot: true,
  });
  expect(parseThrottled("throttled=0x1\n")).toMatchObject({
    underVoltageNow: true,
    underVoltageSinceBoot: false,
  });
});

test("sees a read-only SD card", () => {
  const boot = "/dev/mmcblk0p1 /boot vfat ro 0 0\n";

  expect(
    isRootReadOnly(`${boot}/dev/root / ext4 rw,noatime,errors=remount-ro 0 0`)
  ).toBe(false);
  expect(isRootReadOnly(`${boot}/dev/root / ext4 ro,noatime 0 0`)).toBe(true);
});

test("gives a report also where most metrics are missing", async () => {
  const log = jest.spyOn(console, "log").mockImplementation(() => {});

  const report = await collectDiagnostics();

  expect(report.app.nodeVersion).toBe(process.version);
  expect(report.disk.freeMb).toBeGreaterThan(0);
  expect(report.sensor).toEqual({ reads: 1 });

  log.mockRestore();
});
