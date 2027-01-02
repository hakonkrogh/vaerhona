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
  if (process.env.VAERHONA_ROOT) {
    // The updater stops this app, and this command with it, when there is a new
    // version. When there is none, the box restarts, since the setup page waits
    // until the box disconnects.
    runInBackground(
      "sudo /bin/systemctl start vaerhona-updater.service; sudo /bin/systemctl reboot"
    );
    return;
  }
  runInBackground(
    "git fetch origin && git reset --hard origin/main && npm install && sudo /bin/systemctl reboot"
  );
}

// Runs a command that nothing waits for. bashCmd has already logged the error,
// so a failure stops here.
export function runInBackground(cmd, silent) {
  bashCmd(cmd, silent).catch(() => {});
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
