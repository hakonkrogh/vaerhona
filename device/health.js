import fs from "fs";
import path from "path";
import { v4 as uuidv4 } from "uuid";

// Tells the updater (updater/updater.js) how the app is doing, so it can go
// back to the old version when a new one does not work.

// The updater writes this file. Boxes without the updater do not have it.
export function getInstalledCommit() {
  try {
    return fs.readFileSync("./COMMIT", "utf-8").trim();
  } catch (e) {
    return null;
  }
}

const health = {
  commit: getInstalledCommit(),
  // A new id means that the app has been started again.
  runId: uuidv4(),
};

// Takes { bluetooth } and { snapshot }: true when it works, false when not.
export function reportHealth(changes) {
  Object.assign(health, changes);

  if (!process.env.VAERHONA_ROOT) {
    return;
  }
  const file = path.join(process.env.VAERHONA_ROOT, "shared/health.json");
  try {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(health));
    fs.renameSync(`${file}.tmp`, file);
  } catch (e) {
    console.log("Could not write the health file", e);
  }
}
