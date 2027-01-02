import fs from "fs";
import os from "os";
import path from "path";

import { APP_LOG_KEEP_BYTES, APP_LOG_MAX_BYTES } from "./housekeeping.js";
import { getDiskUse, runQuiet } from "./utils.js";

jest.mock("./utils.js", () => ({ getDiskUse: jest.fn(), runQuiet: jest.fn() }));

let home;
let freeDiskSpace;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "pm2-"));
  fs.mkdirSync(path.join(home, "logs"));
  process.env.PM2_HOME = home;
  jest.clearAllMocks();
  jest.spyOn(console, "log").mockImplementation(() => {});
  getDiskUse.mockResolvedValue({ freeMb: 5000 });
  runQuiet.mockResolvedValue("");
  // A new copy each time, since it remembers that it has cleaned.
  jest.isolateModules(() => {
    ({ freeDiskSpace } = require("./housekeeping.js"));
  });
});

afterEach(() => {
  console.log.mockRestore();
  delete process.env.PM2_HOME;
  fs.rmSync(home, { recursive: true, force: true });
});

const ranCommand = (text) =>
  runQuiet.mock.calls.filter(([command]) => command.includes(text)).length;

test("keeps the newest lines of a long log, and PM2 can go on writing", async () => {
  const file = path.join(home, "logs", "app-out.log");
  const line = "a line in the log\n";
  fs.writeFileSync(
    file,
    line.repeat(APP_LOG_MAX_BYTES / line.length + 1) + "newest\n"
  );
  // PM2 keeps the file open in append mode.
  const pm2 = fs.openSync(file, "a");

  await freeDiskSpace();
  fs.writeSync(pm2, "written later\n");
  fs.closeSync(pm2);

  const text = fs.readFileSync(file, "utf-8");
  expect(text.length).toBeLessThan(APP_LOG_KEEP_BYTES + 100);
  expect(text.startsWith(line)).toBe(true);
  expect(text.endsWith("newest\nwritten later\n")).toBe(true);
});

test("leaves a short log alone", async () => {
  const file = path.join(home, "logs", "app-error.log");
  fs.writeFileSync(file, "short\n");

  await freeDiskSpace();

  expect(fs.readFileSync(file, "utf-8")).toBe("short\n");
});

test("deletes caches only when space is low, and once", async () => {
  await freeDiskSpace();
  expect(ranCommand("apt-get clean")).toBe(0);

  getDiskUse.mockResolvedValue({ freeMb: 300 });
  await freeDiskSpace();
  await freeDiskSpace();
  expect(ranCommand("apt-get clean")).toBe(1);
  expect(ranCommand("npm cache clean")).toBe(1);
});

test("runs every step when all commands fail", async () => {
  runQuiet.mockRejectedValue(new Error("no sudo"));
  getDiskUse.mockResolvedValue({ freeMb: 300 });

  await freeDiskSpace();

  expect(ranCommand("npm cache clean")).toBe(1);
});
