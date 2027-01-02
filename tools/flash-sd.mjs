#!/usr/bin/env node
// Writes the prebuilt box image to an SD card. macOS only, no dependencies.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const DEFAULT_IMAGE = path.join(os.homedir(), "vaerhona.dmg");

const USAGE = `Usage: tools/flash-sd.mjs [image] [options]

Writes the box image to an SD card. Everything on the card is erased.

  image            Path to the image (default: ~/vaerhona.dmg)
  -d, --disk ID    Card to write to, e.g. disk4 (default: pick from a list)
  -n, --dry-run    Check the image and the card, but write nothing
  --no-verify      Do not read the card back to check it
  -h, --help       Show this help`;

class UserError extends Error {}

const gb = (bytes) => `${(bytes / 1e9).toFixed(1)} GB`;

// The image is a raw copy of a card (made with dd), even though it is named
// .dmg. Returns how many bytes to write: up to the end of the last partition.
// The image came from a slightly bigger card, and the unused space after the
// partitions would keep it from fitting on other cards. A real Apple disk image would flash without errors but never boot.
export function checkImage(file) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new UserError(`No image at ${file}`);

  const fd = fs.openSync(file, "r");
  try {
    const first = Buffer.alloc(512);
    const last = Buffer.alloc(512);
    fs.readSync(fd, first, 0, 512, 0);
    fs.readSync(fd, last, 0, 512, Math.max(0, stat.size - 512));
    if (last.toString("latin1", 0, 4) === "koly") {
      throw new UserError(`${file} is an Apple disk image, not a raw copy of a card`);
    }
    const partitionEnds = [0, 1, 2, 3].map((i) => {
      const entry = 446 + i * 16;
      return (first.readUInt32LE(entry + 8) + first.readUInt32LE(entry + 12)) * 512;
    });
    if (first.readUInt16BE(510) !== 0x55aa || stat.size % 512 !== 0) {
      throw new UserError(`${file} is not a raw copy of a card`);
    }
    const end = Math.max(...partitionEnds);
    if (end === 0) throw new UserError(`${file} has no partitions`);
    if (end > stat.size) {
      throw new UserError(`${file} is cut short, copy it again`);
    }
    return end;
  } finally {
    fs.closeSync(fd);
  }
}

function diskutil(...args) {
  const plist = execFileSync("diskutil", args);
  return JSON.parse(
    execFileSync("plutil", ["-convert", "json", "-o", "-", "-"], { input: plist }),
  );
}

function diskInfo(id) {
  const info = diskutil("info", "-plist", id);
  return {
    id: info.DeviceIdentifier,
    name: info.MediaName || info.IORegistryEntryName || "Unnamed",
    size: info.TotalSize,
    bus: info.BusProtocol,
    removable: info.RemovableMedia,
    writable: info.WritableMedia,
    whole: info.WholeDisk,
    path: info.DeviceTreePath,
  };
}

// Cards in the built-in reader count as internal, so "external" is not a
// usable filter. Removable media leaves out the Mac's own disk and USB drives
// such as backup disks.
export const isCard = (disk) =>
  disk.whole === true && disk.removable === true && disk.bus !== "Disk Image";

function listCards() {
  const list = diskutil("list", "-plist", "physical");
  return list.WholeDisks.map(diskInfo)
    .filter(isCard)
    .map((card) => ({
      ...card,
      volumes: (list.AllDisksAndPartitions.find((d) => d.DeviceIdentifier === card.id)?.Partitions ?? [])
        .map((p) => p.VolumeName)
        .filter(Boolean),
    }));
}

const describe = (card) =>
  `${card.id}  ${gb(card.size)}  ${card.name} (${card.bus})` +
  (card.volumes.length ? `  volumes: ${card.volumes.join(", ")}` : "");

// Why this card can't be used, if it can't.
export function cardProblem(card, size) {
  if (!card.writable) return "locked, check the switch on the card";
  if (card.size < size) return `too small: ${card.size} bytes, the image needs ${size}`;
}

// One shell holds the card open (fd 3) through both steps. If it was closed in
// between, macOS would mount the card and write to it, and the check would fail.
const WRITE_SCRIPT = `
exec 3<>"$2" || exit 10
echo "Writing..."
set -o pipefail
head -c "$3" "$1" | dd ibs=1m obs=16m status=progress >&3 || exit 10
set +o pipefail
[ "$4" = verify ] || exit 0
echo "Checking..."
dd if="$2" bs=16m count=$(( ($3 + 16777215) / 16777216 )) status=progress |
  head -c "$3" | cmp - <(head -c "$3" "$1") || exit 11
`;

export function writeImage({ image, size, device, verify = true, sudo = true }) {
  const command = ["/bin/bash", "-c", WRITE_SCRIPT, "bash", image, device, String(size)];
  command.push(verify ? "verify" : "skip");
  if (sudo) command.unshift("sudo");
  return spawnSync(command[0], command.slice(1), { stdio: "inherit" }).status;
}

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      allowNegative: true,
      options: {
        disk: { type: "string", short: "d" },
        "dry-run": { type: "boolean", short: "n" },
        verify: { type: "boolean", default: true },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    throw new UserError(`${e.message}\n\n${USAGE}`);
  }
  const { values, positionals } = args;
  if (values.help) return console.log(USAGE);
  if (positionals.length > 1) throw new UserError(USAGE);
  if (process.platform !== "darwin") throw new UserError("This tool only works on macOS");

  const image = path.resolve(positionals[0] ?? DEFAULT_IMAGE);
  const size = checkImage(image);
  console.log(`Image: ${image} (${gb(size)} to write)`);

  const cards = listCards();
  if (!cards.length) throw new UserError("No SD card found. Put one in and try again.");
  console.log(`\nCards:\n${cards.map((c) => `  ${describe(c)}`).join("\n")}\n`);

  const wanted = values.disk?.replace(/^\/dev\/r?/, "");
  if (wanted && !cards.some((c) => c.id === wanted)) {
    throw new UserError(`${wanted} is not one of the cards above`);
  }
  const choices = cards.filter((c) => !wanted || c.id === wanted);
  const usable = choices.filter((c) => !cardProblem(c, size));
  for (const c of choices) {
    const problem = cardProblem(c, size);
    if (problem) console.log(`${c.id} can't be used: ${problem}`);
  }
  if (!usable.length) throw new UserError("No card to write to, nothing was written");

  if (values["dry-run"]) {
    for (const c of usable) {
      console.log(`${c.id} can be used. A real run would:
  1. ask you to type ${c.id}, then your Mac password
  2. unmount ${c.id} and write ${size} bytes to /dev/r${c.id}, erasing it
  3. ${values.verify ? "read it back and compare it with the image" : "skip the check"}
  4. eject ${c.id}`);
    }
    return console.log("\nDry run: nothing was written.");
  }
  if (!process.stdin.isTTY) throw new UserError("Run this in a terminal, it asks before erasing");

  const example = usable.length === 1 ? usable[0].id : "its name, e.g. " + usable[0].id;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.on("SIGINT", () => process.exit(130));
  const answer = (
    await rl.question(`This ERASES the card. Type ${example} to go on: `)
  ).trim();
  rl.close();
  const card = usable.find((c) => c.id === answer);
  if (!card) throw new UserError("Stopped, nothing was written");

  // Ask for the password first, then make sure the name still means the same card.
  console.log("Writing to a card needs your Mac password.");
  if (spawnSync("sudo", ["-v"], { stdio: "inherit" }).status !== 0) {
    throw new UserError("Stopped, nothing was written");
  }
  const now = listCards().find((c) => c.id === card.id);
  if (JSON.stringify(now) !== JSON.stringify(card)) {
    throw new UserError("The card changed while waiting, nothing was written. Try again.");
  }

  if (spawnSync("diskutil", ["unmountDisk", card.id], { stdio: "inherit" }).status !== 0) {
    throw new UserError("Could not unmount the card, nothing was written");
  }
  const status = writeImage({
    image,
    size,
    device: `/dev/r${card.id}`,
    verify: values.verify,
  });
  if (status === 11) throw new UserError("The card does not match the image. Try another card.");
  if (status !== 0) {
    throw new UserError(
      "Writing failed, the card is not usable. If it says \"Operation not permitted\", give your " +
        "terminal Full Disk Access in System Settings > Privacy & Security.",
    );
  }
  if (spawnSync("diskutil", ["eject", card.id], { stdio: "inherit" }).status !== 0) {
    throw new UserError("The card is written, but could not be ejected. Eject it in Finder.");
  }
  console.log("Done. You can take the card out.");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof UserError ? `\n${e.message}` : e);
    process.exitCode = 1;
  });
}
