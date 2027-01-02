import fs from "fs";
import os from "os";
import path from "path";
import fetch from "node-fetch";

import { captureAndUpload } from "./logger.js";
import { withCameraFree } from "./camera-stream.js";
import { getEvents, markReported } from "./diagnostics.js";
import { reboot, takePicture } from "./utils.js";

jest.mock("node-fetch", () => jest.fn());
jest.mock("./sensors.js", () => ({
  getSensorValues: () => ({ temperature: 1, humidity: 2 }),
  getSensorStatus: () => ({ reads: 1 }),
}));
jest.mock("./camera-stream.js", () => ({
  withCameraFree: jest.fn((fn) => fn()),
}));
jest.mock("./utils.js", () => ({
  reboot: jest.fn(),
  takePicture: jest.fn(),
  sleep: () => Promise.resolve(),
  bashCmd: async () => "abc1234",
  runQuiet: () => Promise.reject(new Error("not on a box")),
  getDiskUse: async () => ({ freeMb: 5000 }),
}));

const answer = (success) => ({
  ok: true,
  json: async () => ({ data: { snapshots: { add: { success } } } }),
});

const sentInput = (call) =>
  JSON.parse(fetch.mock.calls[call][1].body).variables.input;

let tmpDir;
let originalCwd;

beforeEach(() => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "logger-"));
  process.chdir(tmpDir);
  jest.clearAllMocks();
  markReported();
  jest.spyOn(console, "log").mockImplementation(() => {});
  takePicture.mockImplementation(async () =>
    fs.writeFileSync("snapshot.jpg", "new")
  );
  fetch.mockResolvedValue(answer(true));
});

afterEach(() => {
  console.log.mockRestore();
  process.chdir(originalCwd);
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("uploads the new photo once", async () => {
  await captureAndUpload();

  expect(fetch).toHaveBeenCalledTimes(1);
  const { variables } = JSON.parse(fetch.mock.calls[0][1].body);
  expect(Buffer.from(variables.input.image, "base64").toString()).toBe("new");
});

test.each([
  ["fails", () => Promise.reject(new Error("no camera"))],
  ["writes no file", () => Promise.resolve()],
])("never sends an old photo when the camera %s", async (_, camera) => {
  fs.writeFileSync("snapshot.jpg", "old");
  takePicture.mockImplementation(camera);

  await captureAndUpload();

  expect(fetch).not.toHaveBeenCalled();
});

test("tries again when the server did not store the snapshot", async () => {
  fetch.mockResolvedValueOnce(answer(false));

  await captureAndUpload();

  expect(fetch).toHaveBeenCalledTimes(2);
});

test("gives up without a reboot when every attempt fails", async () => {
  fetch.mockRejectedValue(new Error("timeout"));

  await captureAndUpload();

  expect(fetch).toHaveBeenCalledTimes(3);
  expect(reboot).not.toHaveBeenCalled();
});

test("runs one capture at a time", async () => {
  await Promise.all([captureAndUpload(), captureAndUpload()]);
  expect(takePicture).toHaveBeenCalledTimes(1);

  await captureAndUpload();
  expect(takePicture).toHaveBeenCalledTimes(2);
});

test("takes the photo with the live camera paused", async () => {
  withCameraFree.mockImplementationOnce(async () => {});

  await captureAndUpload();

  expect(withCameraFree).toHaveBeenCalledWith(takePicture);
  expect(takePicture).not.toHaveBeenCalled();
});

test("sends diagnostics with the snapshot", async () => {
  await captureAndUpload();

  expect(sentInput(0).diagnostics).toMatchObject({
    app: { version: "abc1234" },
    disk: { freeMb: 5000 },
    sensor: { reads: 1 },
    sinceLastReport: { cameraFailures: 0, uploadFailures: 0 },
  });
});

test("sends the snapshot without diagnostics if the server refuses it", async () => {
  fetch.mockResolvedValueOnce({ ok: false, status: 400 });

  await captureAndUpload();

  expect(fetch).toHaveBeenCalledTimes(2);
  expect(sentInput(1)).not.toHaveProperty("diagnostics");
  expect(sentInput(1)).toMatchObject({ temperature: 1, humidity: 2 });
  // Not reported yet, so it goes with the next snapshot.
  expect(getEvents()).toMatchObject({ uploadFailures: 1 });
});

test("keeps the diagnostics when the server could not be reached", async () => {
  fetch.mockRejectedValueOnce(new Error("offline"));

  await captureAndUpload();

  expect(sentInput(1).diagnostics.sinceLastReport).toMatchObject({
    uploadFailures: 1,
    lastError: "offline",
  });
  expect(getEvents()).toMatchObject({ uploadFailures: 0 });
});

test("reports a camera failure with the next snapshot", async () => {
  takePicture.mockRejectedValueOnce(new Error("no camera"));

  await captureAndUpload();
  await captureAndUpload();

  expect(sentInput(0).diagnostics.sinceLastReport).toMatchObject({
    cameraFailures: 1,
    lastError: "no camera",
  });
});
