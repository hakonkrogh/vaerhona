import fetch from "node-fetch";
import fs from "fs";

import { reboot, takePicture, sleep } from "./utils.js";
import { getSensorValues } from "./sensors.js";
import { withCameraFree } from "./camera-stream.js";
import {
  collectDiagnostics,
  getEvents,
  markReported,
  recordFailure,
} from "./diagnostics.js";

export const host = "xn--vrhna-sra2k.no";

const SLEEP_WON = Symbol("sleep-won");
const SNAPSHOT_PATH = "./snapshot.jpg";
const MAX_ATTEMPTS = 3;
const UPLOAD_TIMEOUT_MS = 60_000 * 2;
// Longer than the camera (two commands of 45 seconds), the diagnostics (30
// seconds) and all upload attempts can take together, so a slow or hung server
// never reboots the box. The upload time limit applies twice per attempt: to
// the answer, and to reading its body.
const WATCHDOG_MS = 60_000 * 15;

let running;

// Capture a snapshot and upload it to the API. Wrapped in a watchdog: if the
// whole operation hangs far past any reasonable duration the device is
// wedged, and a reboot is the only reliable recovery. That is the *only*
// place a reboot is justified — transient upload failures retry/back off
// inside upload() instead of power-cycling the box.
//
// Only one runs at a time, since they share the camera and the photo file. A
// call while one is running gets the result of that one.
export function captureAndUpload() {
  if (!running) {
    running = captureWithWatchdog().finally(() => {
      running = null;
    });
  }
  return running;
}

async function captureWithWatchdog() {
  let watchdog;
  const res = await Promise.race([
    upload(),
    new Promise((resolve) => {
      watchdog = setTimeout(() => resolve(SLEEP_WON), WATCHDOG_MS);
    }),
  ]);
  clearTimeout(watchdog);

  if (res === SLEEP_WON) {
    console.log("Snapshot upload timed out — rebooting (watchdog)");
    reboot();
    return;
  }

  return res;
}

async function upload() {
  let imageBase64;
  try {
    // The server dates a snapshot when it arrives, so an old photo would show
    // up as the weather right now. Without a new photo, nothing is sent.
    fs.rmSync(SNAPSHOT_PATH, { force: true });
    await withCameraFree(takePicture);
    imageBase64 = fs.readFileSync(SNAPSHOT_PATH, { encoding: "base64" });
  } catch (err) {
    console.log("Could not take a picture, skipping this cycle", err);
    recordFailure("cameraFailures", err);
    return;
  }

  let diagnostics = await collectDiagnostics();

  function send() {
    return fetch(`https://${host}/api/graphql`, {
      method: "POST",
      timeout: UPLOAD_TIMEOUT_MS,
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        query: `
          mutation($input: AddSnapshotMutationInput!) {
            snapshots {
              add(input: $input) {
                success
              }
            }
          }
        `,
        variables: {
          input: {
            boxId: process.env.BOX_ID,
            image: imageBase64,
            ...getSensorValues(),
            ...(diagnostics && {
              diagnostics: { ...diagnostics, sinceLastReport: getEvents() },
            }),
          },
        },
      }),
    });
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let hasAnswer = false;
    try {
      const response = await send();
      hasAnswer = true;

      if (!response.ok) {
        throw new Error(`Snapshot FAILED (HTTP ${response.status})`);
      }

      const json = await response.json();

      if (json.errors) {
        console.log(JSON.stringify(json.errors, null, 1));
        throw new Error("Snapshot FAILED (GraphQL errors)");
      }

      // The API answers HTTP 200 also when it could not store the snapshot.
      if (!json.data?.snapshots?.add?.success) {
        throw new Error("Snapshot FAILED (not stored by the server)");
      }

      if (diagnostics) {
        markReported();
      }
      console.log(`Snapshot sent (boxId ${process.env.BOX_ID})`);
      return;
    } catch (e) {
      console.log(`logger error ⛔️ (attempt ${attempt}/${MAX_ATTEMPTS})`);
      console.log(e);
      recordFailure("uploadFailures", e);

      // The server may be refusing the diagnostics, for example if it runs
      // older code that does not know them. They must never cost a snapshot.
      if (hasAnswer) {
        diagnostics = null;
      }

      if (attempt < MAX_ATTEMPTS) {
        // Exponential backoff: 1s, then 2s.
        await sleep(1000 * 2 ** (attempt - 1));
      }
    }
  }

  console.log("Giving up on this snapshot; will retry next cycle");
}
