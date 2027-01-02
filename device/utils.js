import { exec } from "child_process";

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function takePicture() {
  console.log("taking picture...");
  // A camera command can hang, so each one gets a time limit.
  const options = { timeout: 45_000, killSignal: "SIGKILL" };
  try {
    await bashCmd("libcamera-jpeg -o snapshot.jpg -q 50 -n", true, options);
  } catch (e) {
    await bashCmd(
      "raspistill -o snapshot.jpg -q 25 -n -w 1024 -h 768",
      true,
      options
    );
  }
  console.log("picture taken ✔");
}

export function reboot() {
  console.log("REBOOT!");
  runInBackground("sudo /bin/systemctl reboot");
}

export function shutdown() {
  console.log("SHUTDOWN");
  runInBackground("sudo /bin/systemctl poweroff");
}

export function firmwareUpdate() {
  console.log("FIRWARE UPDATE");
  runInBackground(
    // Only main. The other branches hold PR pictures and unfinished work, which
    // would fill up the SD card.
    "git fetch origin main && git reset --hard origin/main && npm install && sudo /bin/systemctl reboot"
  );
}

// Runs a command that nothing waits for. bashCmd has already logged the error,
// so a failure stops here.
export function runInBackground(cmd, silent) {
  bashCmd(cmd, silent).catch(() => {});
}

// Runs a command and resolves with all it printed. Logs nothing, so it can run
// often without filling the log.
export function runQuiet(cmd, timeout) {
  return new Promise((resolve, reject) => {
    exec(cmd, { timeout, killSignal: "SIGKILL" }, (err, stdout) => {
      if (err) {
        reject(err);
      } else {
        resolve(stdout);
      }
    });
  });
}

// `df` and not fs.statfs, which the older Node versions on some boxes lack.
export async function getDiskUse() {
  const output = await runQuiet("df -Pk /", 10_000);
  const [, totalKb, , freeKb, usedPercent] = output
    .trim()
    .split("\n")
    .pop()
    .split(/\s+/);

  return {
    totalMb: Math.round(totalKb / 1024),
    freeMb: Math.round(freeKb / 1024),
    usedPercent: parseInt(usedPercent),
  };
}

export async function bashCmd(cmd, silent, options = {}) {
  return new Promise((resolve, reject) => {
    exec(cmd, options, (err, stdout, stderr) => {
      if (err) {
        console.error(err);
        reject(err);
      } else {
        if (!silent) {
          console.log(`stdout: ${stdout}`);
          console.log(`stderr: ${stderr}`);
        }
        resolve(stdout.replace(/\n/g, ""));
      }
    });
  });
}
