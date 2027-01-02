import fs from "fs/promises";
import os from "os";
import path from "path";

import { getDiskUse, runQuiet } from "./utils.js";

// Keeps an 8 GB SD card from filling up. Boxes can't be updated remotely, so
// this runs from the app and needs no setup on the box. Each step works on its
// own: if one fails (no sudo, no journald), the others still run.

const MB = 1024 * 1024;

export const APP_LOG_MAX_BYTES = 5 * MB;
export const APP_LOG_KEEP_BYTES = 1 * MB;
const JOURNAL_MAX = "50M";
const SYSTEM_LOG_MAX = "20M";

// Below this, things that are only nice to have are deleted too.
const LOW_SPACE_MB = 1024;

const COMMAND_LIMIT_MS = 30_000;
const SLOW_COMMAND_LIMIT_MS = 120_000;

// PM2 writes what the app logs to files here, and never trims them.
export async function getAppLogFiles() {
  const pm2Home = process.env.PM2_HOME || path.join(os.homedir(), ".pm2");
  const logDir = path.join(pm2Home, "logs");
  const names = await fs.readdir(logDir).catch(() => []);

  return [
    path.join(pm2Home, "pm2.log"),
    ...names
      .filter((name) => name.endsWith(".log"))
      .map((name) => path.join(logDir, name)),
  ];
}

// Keeps only the end of a file that is too long. PM2 has the file open, so it
// must be emptied and not replaced: PM2 would go on writing to the deleted one.
export async function trimLog(file) {
  const handle = await fs.open(file, "r+");
  let tail;
  try {
    const { size } = await handle.stat();
    if (size <= APP_LOG_MAX_BYTES) {
      return false;
    }
    const buffer = Buffer.alloc(APP_LOG_KEEP_BYTES);
    const { bytesRead } = await handle.read(
      buffer,
      0,
      buffer.length,
      size - buffer.length
    );
    tail = buffer.subarray(0, bytesRead);
    await handle.truncate(0);
  } finally {
    await handle.close();
  }

  // Start at a whole line.
  await fs.appendFile(file, tail.subarray(tail.indexOf("\n") + 1));
  return true;
}

async function trimAppLogs() {
  for (const file of await getAppLogFiles()) {
    try {
      if (await trimLog(file)) {
        console.log(`Trimmed ${file}`);
      }
    } catch (e) {
      if (e.code !== "ENOENT") {
        console.log(`Could not trim ${file}: ${e.message}`);
      }
    }
  }
}

async function tryCommand(command, timeout = COMMAND_LIMIT_MS) {
  try {
    await runQuiet(command, timeout);
  } catch (e) {
    console.log(`Cleanup step failed: ${e.message}`);
  }
}

let deepCleaned = false;

// Never rejects.
export async function freeDiskSpace() {
  await trimAppLogs();
  await tryCommand(`sudo -n journalctl --vacuum-size=${JOURNAL_MAX}`);
  // logrotate runs once a day at most, so one noisy program can fill the card
  // before that. The journal has its own limit above.
  await tryCommand(
    `sudo -n find /var/log -xdev -type f -size +${SYSTEM_LOG_MAX} ` +
      "! -path '/var/log/journal/*' -exec truncate -s 0 {} +"
  );

  const disk = await getDiskUse().catch(() => null);
  if (!disk || disk.freeMb >= LOW_SPACE_MB || deepCleaned) {
    return;
  }

  // Once per start of the app, which is once a day. Doing it every hour would
  // free nothing more.
  deepCleaned = true;
  console.log(`Low on disk space: ${disk.freeMb} MB free`);
  await tryCommand("sudo -n journalctl --vacuum-size=10M");
  await tryCommand("sudo -n apt-get clean", SLOW_COMMAND_LIMIT_MS);
  await tryCommand("npm cache clean --force", SLOW_COMMAND_LIMIT_MS);
}
