import { EventEmitter } from "events";

import { cameraCharacteristic, createCameraStream } from "./camera-stream.js";

const START = Buffer.from([1]);
const STOP = Buffer.from([2]);
const NEXT = Buffer.from([3]);

const PAUSED = [2, 1];
const TIME_LIMIT = [2, 2];
const CAMERA_ERROR = [2, 3];
const STOPPED = [2, 4];

const jpeg = (n) =>
  Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 3, 0, n, 0xff, 0xd9]);

// A camera process that ends when it is told to, unless `ignoresTerm`.
class FakeCamera extends EventEmitter {
  constructor(command, args) {
    super();
    this.command = command;
    this.args = args;
    this.pid = 1;
    this.stdout = new EventEmitter();
    this.stderr = new EventEmitter();
    this.isRunning = true;
    this.signals = [];
  }

  kill(signal) {
    this.signals.push(signal);
    if (signal === "SIGKILL" || !this.ignoresTerm) {
      Promise.resolve().then(() => this.exit(null, signal));
    }
  }

  exit(code, signal = null) {
    if (this.isRunning) {
      this.isRunning = false;
      this.emit("exit", code, signal);
    }
  }

  film(n) {
    this.stdout.emit("data", jpeg(n));
  }
}

let cameras, sent, stream;

const running = () => cameras.filter((c) => c.isRunning);
const camera = () => cameras[cameras.length - 1];
// The numbers of the frames that were sent. Each fits in one message.
const sentFrames = () => sent.filter((m) => m[0] === 1).map((m) => m[7 + 7]);
const sentStatuses = () => sent.filter((m) => m[0] === 2).map((m) => [...m]);
const settle = () => jest.advanceTimersByTimeAsync(0);

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, "log").mockImplementation(() => {});
  cameras = [];
  sent = [];
  stream = createCameraStream({
    spawn: (command, args) => {
      const created = new FakeCamera(command, args);
      cameras.push(created);
      return created;
    },
  });
  stream.subscribe(253, (message) => sent.push(message));
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("does not use the camera until the feed is started", () => {
  expect(cameras).toHaveLength(0);
});

test("sends one frame per request, and always the newest", () => {
  stream.handleCommand(START);
  camera().film(1);
  camera().film(2);
  camera().film(3);
  expect(sentFrames()).toEqual([1]);

  stream.handleCommand(NEXT);
  expect(sentFrames()).toEqual([1, 3]);

  // Nothing new yet, so the answer comes with the next picture.
  stream.handleCommand(NEXT);
  expect(sentFrames()).toEqual([1, 3]);
  camera().film(4);
  expect(sentFrames()).toEqual([1, 3, 4]);
});

test("stops the camera on a stop command", async () => {
  stream.handleCommand(START);
  stream.handleCommand(STOP);
  await settle();

  expect(running()).toHaveLength(0);
  expect(sent).toEqual([]);
});

test("stops the camera and sends nothing more after unsubscribe", async () => {
  stream.handleCommand(START);
  camera().film(1);
  stream.handleCommand(NEXT);
  stream.unsubscribe();
  camera().film(2);
  stream.handleCommand(NEXT);
  stream.handleCommand(START);
  await settle();

  expect(running()).toHaveLength(0);
  expect(sent).toHaveLength(1);
});

test("stops after the time limit, also while it is being watched", async () => {
  stream.handleCommand(START);
  camera().film(1);
  for (let i = 0; i < 5 * 60; i++) {
    stream.handleCommand(NEXT);
    await jest.advanceTimersByTimeAsync(1000);
  }

  expect(running()).toHaveLength(0);
  expect(sentStatuses()).toEqual([TIME_LIMIT]);
});

test("stops when the browser is quiet, and says so if it asks again", async () => {
  stream.handleCommand(START);
  camera().film(1);
  await jest.advanceTimersByTimeAsync(20_000);
  expect(running()).toHaveLength(0);

  stream.handleCommand(NEXT);
  expect(sentStatuses()).toEqual([STOPPED, STOPPED]);
});

test("kills a camera process that does not stop when asked", async () => {
  stream.handleCommand(START);
  camera().ignoresTerm = true;
  stream.handleCommand(STOP);
  await jest.advanceTimersByTimeAsync(2_000);

  expect(camera().signals).toEqual(["SIGTERM", "SIGKILL"]);
  expect(running()).toHaveLength(0);
});

test("never runs two cameras when stopped and started quickly", async () => {
  stream.handleCommand(START);
  stream.handleCommand(STOP);
  stream.handleCommand(START);
  expect(cameras).toHaveLength(1);

  await settle();
  expect(cameras).toHaveLength(2);
  expect(running()).toHaveLength(1);
});

test("gives a snapshot the camera, then goes on", async () => {
  stream.handleCommand(START);
  camera().film(1);

  const result = await stream.withCameraFree(async () => {
    expect(running()).toHaveLength(0);
    // Asking while paused must not start the camera.
    stream.handleCommand(NEXT);
    stream.handleCommand(START);
    await settle();
    expect(running()).toHaveLength(0);
    return "photo";
  });

  expect(result).toBe("photo");
  expect(sentStatuses()).toEqual([PAUSED, PAUSED]);
  expect(running()).toHaveLength(1);
  camera().film(2);
  expect(sentFrames()).toEqual([1, 2]);
});

test("goes on after a failed snapshot, and passes the error on", async () => {
  stream.handleCommand(START);

  await expect(
    stream.withCameraFree(() => Promise.reject(new Error("no camera")))
  ).rejects.toThrow("no camera");
  expect(running()).toHaveLength(1);
});

test("waits for the last of two snapshots", async () => {
  stream.handleCommand(START);
  let finishSecond;
  const first = stream.withCameraFree(async () => {});
  const second = stream.withCameraFree(
    () => new Promise((resolve) => (finishSecond = resolve))
  );
  await first;
  expect(running()).toHaveLength(0);

  await settle();
  finishSecond();
  await second;
  expect(running()).toHaveLength(1);
});

test("does not start the camera after a snapshot if nobody is watching", async () => {
  await stream.withCameraFree(async () => {});
  expect(cameras).toHaveLength(0);

  stream.handleCommand(START);
  await stream.withCameraFree(async () => stream.handleCommand(STOP));
  expect(running()).toHaveLength(0);
});

test("tries the next command, and remembers the one that works", async () => {
  stream.handleCommand(START);
  const missing = camera();
  missing.pid = undefined;
  missing.isRunning = false;
  missing.emit("error", new Error("ENOENT"));
  expect(camera().command).toBe("libcamera-vid");
  camera().film(1);

  stream.handleCommand(STOP);
  await settle();
  stream.handleCommand(START);
  expect(camera().command).toBe("libcamera-vid");
});

test("says so when no command gives a picture", async () => {
  stream.handleCommand(START);
  const tried = [];
  while (running().length) {
    tried.push(camera().command);
    camera().exit(1);
  }

  expect(tried).toEqual([
    "rpicam-vid",
    "libcamera-vid",
    "libcamera-vid",
    "raspivid",
  ]);
  expect(sentStatuses()).toEqual([CAMERA_ERROR]);
});

test("moves on from a command that runs but gives no picture", async () => {
  stream.handleCommand(START);
  for (let i = 0; i < 4; i++) {
    stream.handleCommand(NEXT);
    await jest.advanceTimersByTimeAsync(15_000);
  }

  expect(cameras).toHaveLength(4);
  expect(running()).toHaveLength(0);
  expect(sentStatuses()).toEqual([CAMERA_ERROR]);
});

test("says so when a working camera stops by itself", async () => {
  stream.handleCommand(START);
  camera().film(1);
  camera().exit(1);

  expect(running()).toHaveLength(0);
  expect(sentStatuses()).toEqual([CAMERA_ERROR]);
});

test("survives a spawn that throws", () => {
  const throwing = createCameraStream({
    spawn: () => {
      throw new Error("ENOMEM");
    },
  });
  throwing.subscribe(253, (message) => sent.push(message));
  throwing.handleCommand(START);

  expect(sentStatuses()).toEqual([CAMERA_ERROR]);
});

test("refuses an unknown command", () => {
  expect(stream.handleCommand(Buffer.from([99]))).toBe(false);
  expect(stream.handleCommand(Buffer.alloc(0))).toBe(false);
});

test("the characteristic answers a write, also one it does not know", () => {
  const bleno = { RESULT_SUCCESS: 0, RESULT_UNLIKELY_ERROR: 14 };
  const answer = jest.fn();
  cameraCharacteristic.onWriteRequest.call(bleno, STOP, 0, false, answer);
  cameraCharacteristic.onWriteRequest.call(
    bleno,
    Buffer.from([99]),
    0,
    false,
    answer
  );

  expect(answer.mock.calls).toEqual([[0], [14]]);
});
