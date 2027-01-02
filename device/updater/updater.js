// Keeps the box code up to date. It runs on its own (see install.sh), outside
// the app, so a broken app version can always be replaced.
//
// It follows a branch on GitHub. A new version is installed in its own folder
// next to the old one, and then put on trial: if the app does not work as well
// as it did before, the box goes back to the old version by itself.
//
// Only Node's own modules are used, since this file is run from a copy outside
// the release folders.
//
//   /opt/vaerhona/
//     repo.git/            only used to download versions
//     releases/<commit>/   one folder per version: the contents of device/
//     current              link to the version that runs
//     shared/              .env, state.json and health.json
//     updater/             the copy of this file that runs
import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const CHANNELS = { stable: "box-stable", test: "box-test" };
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

// More app starts than this during a trial means that the app, or the whole
// box, keeps crashing.
const MAX_STARTS = 5;
// A trial can fail for reasons outside the code, such as the internet going
// down, so it is tried again. But each one can cost a snapshot.
const MAX_TRIALS = 3;

const defaultTimes = {
  poll: 5_000,
  // How long the app must run without a restart.
  stable: 10 * MINUTE,
  // Longer than the camera and all the upload attempts can take together.
  trial: 30 * MINUTE,
  retry: DAY,
};

const execFileAsync = promisify(execFile);

async function runCommand(command, args, options) {
  const { stdout } = await execFileAsync(command, args, {
    timeout: 5 * MINUTE,
    killSignal: "SIGKILL",
    maxBuffer: 50 * 1024 * 1024,
    ...options,
  });
  return stdout.trim();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Not Date.now(), since the clock of a box jumps when it gets the time from
// the internet after a start.
const elapsedMs = () => Number(process.hrtime.bigint() / 1_000_000n);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) ?? {};
  } catch (e) {
    return {};
  }
}

// The box can lose power at any time, so a file is never half written.
function writeFileSafely(file, content) {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, "w");
  try {
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

const isSameFile = (a, b) => {
  try {
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch (e) {
    return false;
  }
};

export function createUpdater({
  root,
  run = runCommand,
  times = defaultTimes,
  log = console.log,
}) {
  const repo = path.join(root, "repo.git");
  const releases = path.join(root, "releases");
  const currentLink = path.join(root, "current");
  const envFile = path.join(root, "shared/.env");
  const stateFile = path.join(root, "shared/state.json");
  const healthFile = path.join(root, "shared/health.json");
  const updaterFile = path.join(root, "updater/updater.js");

  const releaseDir = (commit) => path.join(releases, commit);

  // {
  //   previous: the commit that ran before the current one,
  //   trial: { commit, from, needs, starts } while a version is on trial,
  //   failed: { commit, trials, at } for the last version that failed,
  // }
  const readState = () => readJson(stateFile);
  const writeState = (state) =>
    writeFileSafely(stateFile, JSON.stringify(state, null, 1));

  function currentCommit() {
    try {
      return path.basename(fs.readlinkSync(currentLink));
    } catch (e) {
      return null;
    }
  }

  function pointTo(commit) {
    const tmp = `${currentLink}.tmp`;
    fs.rmSync(tmp, { force: true });
    fs.symlinkSync(path.join("releases", commit), tmp);
    fs.renameSync(tmp, currentLink);
  }

  const restartApp = () =>
    run("sudo", ["-n", "systemctl", "restart", "vaerhona.service"]);

  async function fetchTarget() {
    let env = "";
    try {
      env = fs.readFileSync(envFile, "utf-8");
    } catch (e) {
      // No settings yet.
    }
    const channel = env.match(/^UPDATE_CHANNEL=(.*)$/m)?.[1].trim() || "stable";
    const branch = CHANNELS[channel];
    if (!branch) {
      throw new Error(`Unknown UPDATE_CHANNEL: ${channel}`);
    }

    const ref = `refs/heads/${branch}`;
    const git = ["--git-dir", repo];
    await run(
      "git",
      [...git, "fetch", "--depth=1", "--no-tags", "origin", `+${ref}:${ref}`],
      {
        timeout: 15 * MINUTE,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      }
    );
    const commit = await run("git", [...git, "rev-parse", ref]);
    if (!COMMIT_PATTERN.test(commit)) {
      throw new Error(`Not a commit: ${commit}`);
    }
    return commit;
  }

  // Building the packages takes long on a small box, so they are copied from
  // an installed version when they are the same.
  async function installPackages(dir) {
    const lock = "package-lock.json";
    const sameRelease = fs
      .readdirSync(releases)
      .map(releaseDir)
      .find(
        (other) =>
          other !== dir &&
          isSameFile(path.join(other, lock), path.join(dir, lock)) &&
          isSameFile(
            path.join(other, "NODE_VERSION"),
            path.join(dir, "NODE_VERSION")
          )
      );

    if (sameRelease) {
      await run("cp", ["-a", path.join(sameRelease, "node_modules"), dir]);
      return;
    }
    log("Installing packages. This can take a long time.");
    await run("npm", ["ci", "--no-audit", "--no-fund"], {
      cwd: dir,
      timeout: 120 * MINUTE,
      env: { ...process.env, NODE_ENV: "production" },
    });
  }

  async function installRelease(commit) {
    if (fs.existsSync(releaseDir(commit))) {
      return;
    }
    log(`Installing ${commit}`);

    // Gets its real name when it is complete.
    const dir = releaseDir("incomplete");
    const archive = path.join(dir, "release.tar");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    await run("git", [
      ...["--git-dir", repo, "archive", "--format=tar"],
      ...["-o", archive, commit, "device"],
    ]);
    await run("tar", ["-xf", archive, "--strip-components=1", "-C", dir]);
    fs.rmSync(archive);

    fs.writeFileSync(path.join(dir, "COMMIT"), commit);
    fs.writeFileSync(path.join(dir, "NODE_VERSION"), process.version);
    fs.symlinkSync("../../shared/.env", path.join(dir, ".env"));
    await installPackages(dir);

    await run("sync", []);
    fs.renameSync(dir, releaseDir(commit));
  }

  function removeOldReleases(keep) {
    for (const name of fs.readdirSync(releases)) {
      if (!keep.includes(name)) {
        fs.rmSync(releaseDir(name), { recursive: true, force: true });
      }
    }
  }

  // What the app could do before the update is what it must do after it. A box
  // with a broken camera must still be able to get updates.
  function getNeeds(commit) {
    const health = readJson(healthFile);
    const isCurrent = health.commit === commit;
    return {
      bluetooth: isCurrent && health.bluetooth === true,
      snapshot: isCurrent && health.snapshot === true,
    };
  }

  // "passed", "failed", or "reverted" when beforeStart() has ended the trial.
  async function waitForTrial({ commit, needs }) {
    const startedAt = elapsedMs();
    let runId;
    let runSince;

    while (elapsedMs() - startedAt < times.trial) {
      await sleep(times.poll);
      if (readState().trial?.commit !== commit) {
        return "reverted";
      }

      const health = readJson(healthFile);
      if (health.commit !== commit) {
        continue;
      }
      if (health.runId !== runId) {
        runId = health.runId;
        runSince = elapsedMs();
      }
      if (
        elapsedMs() - runSince >= times.stable &&
        (!needs.bluetooth || health.bluetooth === true) &&
        (!needs.snapshot || health.snapshot === true)
      ) {
        return "passed";
      }
    }
    return "failed";
  }

  function addFailure(state, commit, isTrial) {
    const trials = state.failed?.commit === commit ? state.failed.trials : 0;
    return {
      previous: state.previous,
      failed: { commit, trials: trials + (isTrial ? 1 : 0), at: Date.now() },
    };
  }

  function revert(state) {
    const { commit, from } = state.trial;
    log(`${commit} did not work. Going back to ${from}.`);
    // In this order, since a trial that is still in the state is started again
    // after a power cut.
    pointTo(from);
    writeState(addFailure(state, commit, true));
  }

  async function runTrial() {
    const { trial } = readState();
    if (currentCommit() !== trial.commit) {
      pointTo(trial.commit);
      await restartApp();
    }

    const result = await waitForTrial(trial);
    if (result === "reverted") {
      log(`${trial.commit} kept stopping, so the box went back.`);
      return;
    }
    if (result === "failed") {
      revert(readState());
      await restartApp();
      return;
    }
    writeState({ previous: trial.from });
    log(`${trial.commit} works. The update is done.`);
    await updateUpdater();
  }

  // Only from a version that has passed its trial, and only when the new
  // updater can do its first steps. A broken updater would need a visit.
  async function updateUpdater() {
    const newFile = path.join(currentLink, "updater/updater.js");
    if (!fs.existsSync(newFile) || isSameFile(newFile, updaterFile)) {
      return;
    }
    await run(process.execPath, [newFile, "check"], {
      timeout: 20 * MINUTE,
      env: { ...process.env, VAERHONA_ROOT: root },
    });
    writeFileSafely(updaterFile, fs.readFileSync(newFile));
    log("The updater itself is updated.");
  }

  function shouldWait(failed, commit) {
    if (failed?.commit !== commit) {
      return false;
    }
    const sinceMs = Date.now() - failed.at;
    // A negative time means that the clock was wrong, so it says nothing.
    return (
      failed.trials >= MAX_TRIALS || (sinceMs >= 0 && sinceMs < times.retry)
    );
  }

  return {
    // Checks for a new version, and installs it. Takes up an unfinished trial.
    async update() {
      if (readState().trial) {
        await runTrial();
        return;
      }

      const state = readState();
      const current = currentCommit();
      removeOldReleases([current, state.previous]);

      const target = await fetchTarget();
      if (target === current) {
        log(`Up to date (${current})`);
        await updateUpdater();
        return;
      }
      if (shouldWait(state.failed, target)) {
        log(`Not trying ${target} now, since it failed before`);
        return;
      }

      try {
        await installRelease(target);
      } catch (e) {
        writeState(addFailure(state, target, false));
        throw e;
      }

      log(`Trying ${target}`);
      writeState({
        ...state,
        trial: {
          commit: target,
          from: current,
          needs: getNeeds(current),
          starts: 0,
        },
      });
      await runTrial();
    },

    // Runs before every start of the app. This is what saves a box where the
    // app stops, or the box restarts, before update() gets to look at it.
    beforeStart() {
      const state = readState();
      if (!state.trial) {
        return;
      }
      const starts = state.trial.starts + 1;
      if (starts > MAX_STARTS) {
        revert(state);
        return;
      }
      writeState({ ...state, trial: { ...state.trial, starts } });
    },

    // The first installation: there is no old version to go back to.
    async install() {
      const target = await fetchTarget();
      await installRelease(target);
      const current = currentCommit();
      pointTo(target);
      writeState(current && current !== target ? { previous: current } : {});
      log(`Installed ${target}`);
    },

    async check() {
      readState();
      if (!currentCommit()) {
        throw new Error("No current version");
      }
      await fetchTarget();
    },
  };
}

const commands = {
  update: "update",
  "before-start": "beforeStart",
  install: "install",
  check: "check",
};

const command = commands[process.argv[2]];
if (command) {
  const root = process.env.VAERHONA_ROOT || "/opt/vaerhona";
  Promise.resolve()
    .then(() => createUpdater({ root })[command]())
    .catch((e) => {
      console.error(e);
      process.exitCode = 1;
    });
}
