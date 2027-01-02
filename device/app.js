import dotenv from "dotenv";
dotenv.config();

import { host, captureAndUpload } from "./logger.js";
import { bleInit } from "./bluetooth.js";
import { regenerateBoxId } from "./boxid.js";
import { recordPing } from "./diagnostics.js";
import { freeDiskSpace } from "./housekeeping.js";
import { initSensors } from "./sensors.js";
import { reboot, runQuiet, sleep } from "./utils.js";

// Node stops the app on an unhandled rejection. That would also stop Bluetooth,
// which is the only way to fix a box that is offline.
process.on("unhandledRejection", (error) => {
  console.error("Unhandled rejection", error);
});

const HOUR = 1_000 * 60 * 60;
const DAY = HOUR * 24;

// Makes room first, since a full SD card has no space for the photo.
async function cleanAndCapture() {
  await freeDiskSpace();
  await captureAndUpload();
}

// Keeps wifi alive, and tells how often the box is offline.
async function ping() {
  let isOk = true;
  try {
    await runQuiet(`ping ${host} -c 1`, 30_000);
  } catch (e) {
    isOk = false;
  }
  recordPing(isOk);
}

async function boot() {
  // Get/set BOX_ID
  if (!process.env.BOX_ID) {
    process.env.BOX_ID = await regenerateBoxId();
  }

  console.log("Starting app...");

  initSensors();
  cleanAndCapture();
  bleInit();

  await sleep(10_000);

  // Take a snapshot every hour
  setInterval(cleanAndCapture, HOUR);

  // Reboot every day
  setTimeout(reboot, DAY);

  setInterval(ping, 60_000);

  // Do a firmware update every 3 months-ish
  // setTimeout(firmwareUpdate, 1_000 * 60 * 60 * 24 * 30 * 3);
}

boot();
