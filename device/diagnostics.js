import fs from "fs";
import os from "os";

import { getAppLogFiles } from "./housekeeping.js";
import { getSensorStatus } from "./sensors.js";
import { bashCmd, getDiskUse, runQuiet } from "./utils.js";

// How the box is doing. Sent with every snapshot and stored with it, see
// README.md for the fields. Leave out anything that is private to the place,
// such as the wifi name, IP addresses and hardware ids.

const COMMAND_LIMIT_MS = 10_000;
// Git reads the history from the SD card, which can be slow.
const VERSION_LIMIT_MS = 30_000;
const MAX_ERROR_LENGTH = 200;

const toMb = (bytes) => Math.round(bytes / 1024 / 1024);
const read = (file) => fs.readFileSync(file, "utf-8");

// --- What has happened since the server last got a report ---

function noEvents() {
  return { pings: 0, failedPings: 0, cameraFailures: 0, uploadFailures: 0 };
}

let events = noEvents();

export function recordPing(isOk) {
  events.pings++;
  if (!isOk) {
    events.failedPings++;
  }
}

// `kind` is "cameraFailures" or "uploadFailures".
export function recordFailure(kind, error) {
  events[kind]++;
  events.lastError = String(error?.message ?? error).slice(0, MAX_ERROR_LENGTH);
}

export function getEvents() {
  return { ...events };
}

export function markReported() {
  events = noEvents();
}

// --- What the box is like now ---

// Resolved lazily and cached, so a client subscribing during early boot
// still gets the real version once git has been queried.
let firmwareVersionPromise;
export function getFirmwareVersion() {
  if (!firmwareVersionPromise) {
    // Last commit that changed this folder, so web-only commits in the monorepo
    // don't change the reported version.
    firmwareVersionPromise = bashCmd("git log -1 --format=%h -- .", false, {
      timeout: VERSION_LIMIT_MS,
      killSignal: "SIGKILL",
    }).catch((e) => {
      console.log(e);
      firmwareVersionPromise = null;
      return "n/a";
    });
  }
  return firmwareVersionPromise;
}

export function parseMeminfo(text) {
  const mb = (name) => {
    const match = text.match(new RegExp(`^${name}:\\s+(\\d+) kB`, "m"));
    return match ? Math.round(match[1] / 1024) : undefined;
  };
  return {
    memoryTotalMb: mb("MemTotal"),
    memoryAvailableMb: mb("MemAvailable"),
    swapUsedMb: mb("SwapTotal") - mb("SwapFree"),
  };
}

export function parseWireless(text) {
  const match = text.match(/^\s*wl\w+:\s+\w+\s+(-?[\d.]+)\s+(-?[\d.]+)/m);
  return match && { quality: parseInt(match[1]), signalDbm: parseInt(match[2]) };
}

// The bits are described in the Raspberry Pi docs for `vcgencmd get_throttled`.
export function parseThrottled(text) {
  const match = text.match(/throttled=(0x[0-9a-f]+)/i);
  if (!match) {
    return undefined;
  }
  const bits = parseInt(match[1], 16);
  const isSet = (bit) => (bits & (1 << bit)) !== 0;
  return {
    flags: match[1],
    underVoltageNow: isSet(0),
    throttledNow: isSet(2),
    underVoltageSinceBoot: isSet(16),
    throttledSinceBoot: isSet(18),
  };
}

// Linux makes a failing SD card read-only.
export function isRootReadOnly(mounts) {
  const roots = mounts
    .split("\n")
    .map((line) => line.split(" "))
    .filter(([, mountPoint]) => mountPoint === "/");
  const options = roots[roots.length - 1]?.[3];
  return options && options.split(",").includes("ro");
}

async function getAppLogsMb() {
  const files = await getAppLogFiles();
  return toMb(
    files.reduce(
      (sum, file) =>
        sum + (fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0),
      0
    )
  );
}

// A metric the box can't give is left out of the report.
async function attempt(fn) {
  try {
    return (await fn()) ?? undefined;
  } catch (e) {
    return undefined;
  }
}

// Never rejects, and takes about 30 seconds at most.
export async function collectDiagnostics() {
  const command = (cmd) => runQuiet(cmd, COMMAND_LIMIT_MS);
  // Sectors are always 512 bytes in these two files.
  const sectorsToMb = (sectors) => toMb(Number(sectors) * 512);

  const [
    version,
    diskUse,
    inodesUsedPercent,
    readOnly,
    cardMb,
    writtenSinceBootMb,
    appLogsMb,
    systemLogsMb,
    memory,
    cpuTemperature,
    model,
    power,
    wifi,
    sensor,
  ] = await Promise.all(
    [
      getFirmwareVersion,
      getDiskUse,
      async () => parseInt((await command("df -Pi /")).match(/(\d+)%/)[1]),
      () => isRootReadOnly(read("/proc/mounts")),
      () => sectorsToMb(read("/sys/block/mmcblk0/size")),
      () =>
        sectorsToMb(read("/sys/block/mmcblk0/stat").trim().split(/\s+/)[6]),
      getAppLogsMb,
      async () =>
        Math.round(parseInt(await command("sudo -n du -skx /var/log")) / 1024),
      () => parseMeminfo(read("/proc/meminfo")),
      () =>
        Math.round(read("/sys/class/thermal/thermal_zone0/temp") / 100) / 10,
      () => read("/proc/device-tree/model").replace(/\0/g, "").trim(),
      async () => parseThrottled(await command("vcgencmd get_throttled")),
      () => parseWireless(read("/proc/net/wireless")),
      getSensorStatus,
    ].map(attempt)
  );

  return {
    app: {
      version,
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: toMb(process.memoryUsage().rss),
    },
    system: {
      model,
      kernel: os.release(),
      // Compare with the date of the snapshot to see if the clock is off.
      time: new Date().toISOString(),
      uptimeSeconds: Math.round(os.uptime()),
      load5Min: Math.round(os.loadavg()[1] * 100) / 100,
      cpuTemperature,
      ...memory,
    },
    disk: {
      ...diskUse,
      inodesUsedPercent,
      readOnly,
      cardMb,
      writtenSinceBootMb,
      appLogsMb,
      systemLogsMb,
    },
    power,
    wifi,
    sensor,
  };
}
