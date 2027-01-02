import { spawn as nodeSpawn } from "child_process";

import {
  COMMAND_NEXT,
  COMMAND_START,
  COMMAND_STOP,
  STATUS_CAMERA_ERROR,
  STATUS_PAUSED,
  STATUS_STOPPED,
  STATUS_TIME_LIMIT,
  splitFrame,
  statusMessage,
} from "./camera-protocol.js";
import { createJpegSplitter } from "./mjpeg.js";

// Live camera over Bluetooth, for aiming the camera when a box is installed.
//
// The browser asks for each frame, and the box answers with the newest one it
// has. bleno cannot tell us when a notification has been delivered (its
// onNotify event fires as soon as the data is queued), so this is what keeps
// old frames from piling up on a slow link.

export const CAMERA_CHARACTERISTIC_UUID = "34ce";

const TIME_LIMIT_MS = 5 * 60_000;
// The browser asks again every few seconds while it waits, so a longer
// silence means nobody is watching.
const QUIET_LIMIT_MS = 20_000;
const FIRST_FRAME_LIMIT_MS = 15_000;
const KILL_AFTER_MS = 2_000;

const WIDTH = "320";
const HEIGHT = "240";
const FPS = "5";

// The first command that gives a picture is used. Without a sensor mode, some
// cameras film only the middle of what the snapshot shows, which is no help
// when aiming. The mode asks for one that covers the whole sensor. Older
// versions do not know --mode, so there is a command without it too.
const libcameraArgs = [
  ...["-t", "0", "-n", "--codec", "mjpeg", "--quality", "25", "--flush"],
  ...["--width", WIDTH, "--height", HEIGHT, "--framerate", FPS, "-o", "-"],
];
const fullSensor = ["--mode", "1640:1232"];
const CAMERA_COMMANDS = [
  ["rpicam-vid", [...libcameraArgs, ...fullSensor]],
  ["libcamera-vid", [...libcameraArgs, ...fullSensor]],
  ["libcamera-vid", libcameraArgs],
  [
    "raspivid",
    [
      ...["-t", "0", "-n", "-cd", "MJPEG", "-b", "250000", "-md", "4"],
      ...["-w", WIDTH, "-h", HEIGHT, "-fps", FPS, "-o", "-"],
    ],
  ],
];

// Runs one camera command. `onEnd` is called once, when the process is gone
// and the camera is free. `stop()` resolves at the same time.
function runCamera(spawn, [command, args], { onFrame, onEnd }) {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
  const split = createJpegSplitter();
  let errorText = "";
  let killTimer;
  let ended = false;

  let resolveGone;
  const gone = new Promise((resolve) => {
    resolveGone = resolve;
  });

  function end(reason) {
    if (ended) {
      return;
    }
    ended = true;
    clearTimeout(killTimer);
    resolveGone();
    onEnd(`${reason} ${errorText}`.trim());
  }

  child.stdout.on("data", (data) => {
    if (!ended) {
      split(data).forEach(onFrame);
    }
  });
  child.stdout.on("error", () => {});
  // Must be read, or the process stops when the pipe is full.
  child.stderr.on("data", (data) => {
    errorText = (errorText + data).slice(-500);
  });
  child.stderr.on("error", () => {});
  child.on("error", (e) => {
    // With no pid it never started, so there will be no exit event.
    if (child.pid === undefined) {
      end(e.message);
    }
  });
  child.on("exit", (code, signal) => end(`exit ${code ?? signal}`));

  return {
    stop() {
      if (!ended && !killTimer) {
        child.kill("SIGTERM");
        killTimer = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
      }
      return gone;
    },
    killNow: () => child.kill("SIGKILL"),
  };
}

export function createCameraStream({ spawn = nodeSpawn } = {}) {
  let client = null; // { maxValueSize, send } while a browser is subscribed
  let isActive = false; // the browser has started the feed
  let frameWanted = false;
  let latestFrame = null;
  let frameId = 0;

  let camera = null; // the running process, also while it is being stopped
  let isStopping = false;
  let commandIndex = 0;
  let holds = 0; // snapshots that need the camera

  let timeLimit;
  let quietLimit;
  let firstFrameLimit;

  function sendStatus(status) {
    client?.send(statusMessage(status));
  }

  function sendFrame() {
    if (!client || !isActive || !frameWanted || !latestFrame) {
      return;
    }
    const frame = latestFrame;
    latestFrame = null;
    frameWanted = false;
    frameId = (frameId + 1) % 0x10000;
    for (const message of splitFrame(frame, frameId, client.maxValueSize)) {
      client.send(message);
    }
  }

  function stopCamera() {
    clearTimeout(firstFrameLimit);
    latestFrame = null;
    if (!camera) {
      return Promise.resolve();
    }
    isStopping = true;
    return camera.stop();
  }

  function startCamera() {
    if (!isActive || holds > 0 || camera) {
      return;
    }

    let hasFrame = false;
    const command = CAMERA_COMMANDS[commandIndex];
    console.log(`Live camera: starting ${command[0]}`);

    const handlers = {
      onFrame(frame) {
        if (isStopping) {
          return;
        }
        hasFrame = true;
        clearTimeout(firstFrameLimit);
        latestFrame = frame;
        sendFrame();
      },
      onEnd(reason) {
        clearTimeout(firstFrameLimit);
        const wasStopped = isStopping;
        camera = null;
        isStopping = false;
        latestFrame = null;

        if (wasStopped) {
          // The feed may have been started again while this one was closing.
          startCamera();
          return;
        }

        console.log(`Live camera: ${command[0]} ended: ${reason}`);
        if (!hasFrame && commandIndex < CAMERA_COMMANDS.length - 1) {
          commandIndex++;
          startCamera();
          return;
        }
        commandIndex = 0;
        end(STATUS_CAMERA_ERROR);
      },
    };

    try {
      camera = runCamera(spawn, command, handlers);
    } catch (e) {
      // spawn reports most errors as an event, but throws on some, such as
      // too little memory.
      console.log(e);
      end(STATUS_CAMERA_ERROR);
      return;
    }

    const started = camera;
    firstFrameLimit = setTimeout(() => {
      // Not marked as stopping, so that it counts as a command that failed.
      console.log(`Live camera: no picture from ${command[0]}`);
      started.stop();
    }, FIRST_FRAME_LIMIT_MS);
  }

  function end(status) {
    if (!isActive) {
      return;
    }
    isActive = false;
    frameWanted = false;
    clearTimeout(timeLimit);
    clearTimeout(quietLimit);
    stopCamera();
    if (status) {
      sendStatus(status);
    }
  }

  function restartQuietLimit() {
    clearTimeout(quietLimit);
    quietLimit = setTimeout(() => end(STATUS_STOPPED), QUIET_LIMIT_MS);
  }

  function start() {
    if (!client) {
      return;
    }
    isActive = true;
    frameWanted = true;
    clearTimeout(timeLimit);
    timeLimit = setTimeout(() => end(STATUS_TIME_LIMIT), TIME_LIMIT_MS);
    restartQuietLimit();
    if (holds > 0) {
      sendStatus(STATUS_PAUSED);
    }
    startCamera();
  }

  function next() {
    if (!isActive) {
      sendStatus(STATUS_STOPPED);
      return;
    }
    frameWanted = true;
    restartQuietLimit();
    sendFrame();
  }

  return {
    subscribe(maxValueSize, send) {
      client = { maxValueSize, send };
    },

    // Also called when the browser disconnects. After that, nothing may be
    // sent: bleno would count it against the closed connection, and then
    // send nothing at all until the app is restarted.
    unsubscribe() {
      client = null;
      end();
    },

    // Returns false for a command it does not know.
    handleCommand(data) {
      switch (data[0]) {
        case COMMAND_START:
          start();
          return true;
        case COMMAND_STOP:
          end();
          return true;
        case COMMAND_NEXT:
          next();
          return true;
        default:
          return false;
      }
    },

    // Runs `fn` with the feed's camera process gone, since only one process
    // can use the camera. The feed goes on afterwards if it is still wanted.
    async withCameraFree(fn) {
      holds++;
      try {
        if (isActive) {
          sendStatus(STATUS_PAUSED);
        }
        await stopCamera();
        return await fn();
      } finally {
        holds--;
        startCamera();
      }
    },

    killNow: () => camera?.killNow(),
  };
}

const cameraStream = createCameraStream();

// Do not leave the camera running when the app exits.
process.on("exit", () => cameraStream.killNow());

export const withCameraFree = cameraStream.withCameraFree;
export const stopLiveCamera = cameraStream.unsubscribe;

// The options for the bleno characteristic.
export const cameraCharacteristic = {
  value: null,
  uuid: CAMERA_CHARACTERISTIC_UUID,
  properties: ["notify", "write"],

  onSubscribe(maxValueSize, updateValueCallback) {
    cameraStream.subscribe(maxValueSize, updateValueCallback);
  },

  onUnsubscribe() {
    cameraStream.unsubscribe();
  },

  onWriteRequest(data, offset, withoutResponse, callback) {
    let isKnown = false;
    try {
      isKnown = cameraStream.handleCommand(data);
    } catch (e) {
      console.log(e);
    }
    callback(isKnown ? this.RESULT_SUCCESS : this.RESULT_UNLIKELY_ERROR);
  },
};
