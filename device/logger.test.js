import fs from "fs";
import os from "os";
import path from "path";
import fetch from "node-fetch";

import { captureAndUpload } from "./logger.js";
import { withCameraFree } from "./camera-stream.js";
import { reboot, takePicture } from "./utils.js";

jest.mock("node-fetch", () => jest.fn());
jest.mock("./sensors.js", () => ({
  getSensorValues: () => ({ temperature: 1, humidity: 2 }),
}));
jest.mock("./camera-stream.js", () => ({
  withCameraFree: jest.fn((fn) => fn()),
}));
jest.mock("./utils.js", () => ({
  reboot: jest.fn(),
  takePicture: jest.fn(),
  sleep: () => Promise.resolve(),
}));

const answer = (success) => ({
  ok: true,
  json: async () => ({ data: { snapshots: { add: { success } } } }),
});

let tmpDir;
let originalCwd;

beforeEach(() => {
  originalCwd = process.cwd();
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "logger-"));
  process.chdir(tmpDir);
  jest.clearAllMocks();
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
