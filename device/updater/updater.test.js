import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

import { createUpdater } from "./updater.js";

// These tests use a real git repository and real files. Only npm, the restart
// of the app and the new updater's own check are made up.

const times = { poll: 5, stable: 30, trial: 300, retry: 60_000 };
const allWorks = { bluetooth: true, snapshot: true };

let tmpDir;
let root;
let remote;
let commands;
// What the app reports after a start, by version. Null for a version that
// never gets that far.
let apps;
let runs;
let failingCommand;

const git = (...args) =>
  execFileSync("git", ["-C", remote, ...args], { encoding: "utf-8" }).trim();

const shared = (name) => path.join(root, "shared", name);
const readState = () => JSON.parse(fs.readFileSync(shared("state.json")));
const current = () => path.basename(fs.readlinkSync(path.join(root, "current")));
const count = (name) => commands.filter((c) => c.startsWith(name)).length;

function release(files, { branch = "box-stable", health = allWorks } = {}) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(remote, "device", name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  git("add", "-A");
  git("commit", "-qm", "release");
  git("branch", "-f", branch);
  const commit = git("rev-parse", "HEAD");
  apps[commit] = health;
  return commit;
}

function startApp() {
  const commit = current();
  runs++;
  if (apps[commit]) {
    fs.writeFileSync(
      shared("health.json"),
      JSON.stringify({ commit, runId: runs, ...apps[commit] })
    );
  }
}

async function run(command, args, options = {}) {
  const line = [command, ...args].join(" ");
  commands.push(line);
  if (failingCommand && line.includes(failingCommand)) {
    throw new Error(`failed: ${line}`);
  }
  if (command === "sudo") {
    createUpdater({ root, log: () => {} }).beforeStart();
    startApp();
    return "";
  }
  if (command === "npm") {
    fs.mkdirSync(path.join(options.cwd, "node_modules"));
    return "";
  }
  if (command === process.execPath || command === "sync") {
    return "";
  }
  return execFileSync(command, args, {
    ...options,
    encoding: "utf-8",
    stdio: "pipe",
  }).trim();
}

const updater = (options) =>
  createUpdater({ root, run, times, log: () => {}, ...options });

let first;

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "updater-"));
  root = path.join(tmpDir, "root");
  remote = path.join(tmpDir, "remote");
  commands = [];
  apps = {};
  runs = 0;
  failingCommand = null;

  for (const dir of ["releases", "shared", "updater"]) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  }
  fs.writeFileSync(shared(".env"), "BOX_ID=1\n");
  fs.mkdirSync(remote);
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  execFileSync("git", ["init", "-q", "--bare", path.join(root, "repo.git")]);
  execFileSync("git", [
    ...["--git-dir", path.join(root, "repo.git")],
    ...["remote", "add", "origin", `file://${remote}`],
  ]);

  first = release({
    "app.js": "1",
    "package-lock.json": "{}",
    "updater/updater.js": "updater 1",
  });
  fs.writeFileSync(path.join(root, "updater/updater.js"), "updater 1");
  await updater().install();
  startApp();
  commands = [];
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("the first installation has the code, the packages and the settings", () => {
  const dir = path.join(root, "current");
  expect(current()).toBe(first);
  expect(fs.readFileSync(path.join(dir, "app.js"), "utf-8")).toBe("1");
  expect(fs.readFileSync(path.join(dir, "COMMIT"), "utf-8")).toBe(first);
  expect(fs.readFileSync(path.join(dir, ".env"), "utf-8")).toBe("BOX_ID=1\n");
  expect(fs.existsSync(path.join(dir, "node_modules"))).toBe(true);
});

test("does nothing when the box is up to date", async () => {
  await updater().update();
  expect(count("sudo")).toBe(0);
  expect(current()).toBe(first);
});

test("keeps a new version that works", async () => {
  const second = release({ "app.js": "2" });
  await updater().update();
  expect(current()).toBe(second);
  expect(readState()).toEqual({ previous: first });
});

test("keeps only the current and the previous version", async () => {
  const second = release({ "app.js": "2" });
  await updater().update();
  const third = release({ "app.js": "3" });
  await updater().update();
  await updater().update();
  expect(fs.readdirSync(path.join(root, "releases")).sort()).toEqual(
    [second, third].sort()
  );
});

test("installs packages only when they changed", async () => {
  release({ "app.js": "2" });
  await updater().update();
  expect(count("npm")).toBe(0);

  release({ "package-lock.json": '{"new":1}' });
  await updater().update();
  expect(count("npm ci")).toBe(1);
});

test.each([
  ["never starts", null],
  ["has no Bluetooth", { snapshot: true }],
  ["sends no snapshot", { bluetooth: true, snapshot: false }],
])("goes back when the new version %s", async (_, health) => {
  const second = release({ "app.js": "2" }, { health });
  await updater().update();
  expect(current()).toBe(first);
  expect(readState().trial).toBeUndefined();
  expect(readState().failed).toMatchObject({ commit: second, trials: 1 });
  // One restart to the new version, and one back.
  expect(count("sudo")).toBe(2);
});

test("a box with a broken camera can be updated", async () => {
  apps[first] = { bluetooth: true, snapshot: false };
  startApp();
  const second = release(
    { "app.js": "2" },
    { health: { bluetooth: true, snapshot: false } }
  );
  await updater().update();
  expect(current()).toBe(second);
});

test("goes back when the app keeps starting again", async () => {
  const second = release({ "app.js": "2" });
  const trial = updater({ times: { ...times, stable: 200, trial: 5_000 } });
  const crashes = setInterval(() => {
    updater().beforeStart();
    startApp();
  }, 20);
  await trial.update();
  clearInterval(crashes);
  expect(current()).toBe(first);
  expect(readState().failed).toMatchObject({ commit: second, trials: 1 });
});

test("takes up a trial that was stopped by a power cut", async () => {
  const second = release({ "app.js": "2" });
  failingCommand = "systemctl restart";
  await expect(updater().update()).rejects.toThrow("failed");
  expect(readState().trial.commit).toBe(second);

  // The box starts again.
  failingCommand = null;
  updater().beforeStart();
  startApp();
  await updater().update();
  expect(current()).toBe(second);
  expect(readState()).toEqual({ previous: first });
});

test("waits before it tries a failed version again, and gives up", async () => {
  const second = release({ "app.js": "2" }, { health: null });
  await updater().update();
  commands = [];
  await updater().update();
  expect(count("sudo")).toBe(0);

  const noWait = { times: { ...times, retry: 0 } };
  for (let i = 0; i < 4; i++) {
    await updater(noWait).update();
  }
  expect(readState().failed).toMatchObject({ commit: second, trials: 3 });

  // A newer version is tried at once.
  const third = release({ "app.js": "3" });
  await updater().update();
  expect(current()).toBe(third);
});

test("a failed installation leaves the running version alone", async () => {
  release({ "package-lock.json": '{"new":1}' });
  failingCommand = "npm ci";
  await expect(updater().update()).rejects.toThrow("npm ci");
  expect(current()).toBe(first);
  expect(count("sudo")).toBe(0);
  expect(readState().failed.trials).toBe(0);
});

test("follows the branch back to an older version", async () => {
  release({ "app.js": "2" });
  await updater().update();
  git("branch", "-f", "box-stable", first);
  await updater().update();
  expect(current()).toBe(first);
});

test("only a box on the test channel gets a test version", async () => {
  const second = release({ "app.js": "2" }, { branch: "box-test" });
  await updater().update();
  expect(current()).toBe(first);

  fs.appendFileSync(shared(".env"), "UPDATE_CHANNEL=test\n");
  await updater().update();
  expect(current()).toBe(second);
});

test("updates itself, but only to one that passes its check", async () => {
  const installed = () =>
    fs.readFileSync(path.join(root, "updater/updater.js"), "utf-8");
  release({ "updater/updater.js": "updater 2" });
  failingCommand = "updater.js check";
  await expect(updater().update()).rejects.toThrow("check");
  expect(installed()).toBe("updater 1");

  failingCommand = null;
  await updater().update();
  expect(installed()).toBe("updater 2");
});
