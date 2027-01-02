import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { cardProblem, checkImage, isCard, writeImage } from "./flash-sd.mjs";

const MB = 1024 * 1024;
let dir;
before(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), "flash-sd-"))));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

// 20 MB and one sector, so the last 16 MB block is not full.
function makeImage(name, { size = 20 * MB + 512, sectors = size / 512 - 8 } = {}) {
  const data = randomBytes(size);
  data.fill(0, 446, 510);
  data.writeUInt32LE(8, 446 + 8);
  data.writeUInt32LE(sectors, 446 + 12);
  data.writeUInt16BE(0x55aa, 510);
  const file = path.join(dir, name);
  fs.writeFileSync(file, data);
  return { file, data };
}

test("accepts a raw image and returns its size", () => {
  assert.equal(checkImage(makeImage("ok.dmg").file), 20 * MB + 512);
});

test("leaves out the unused space after the last partition", () => {
  assert.equal(checkImage(makeImage("tail.dmg", { sectors: 1000 }).file), 1008 * 512);
});

test("says why a card can't be used", () => {
  const card = { writable: true, size: 100 };
  assert.equal(cardProblem(card, 100), undefined);
  assert.match(cardProblem(card, 101), /too small/);
  assert.match(cardProblem({ ...card, writable: false }, 100), /locked/);
});

test("refuses files that would not boot", () => {
  assert.throws(() => checkImage(path.join(dir, "nope.dmg")), /No image/);

  const short = makeImage("short.dmg", { sectors: 1_000_000 });
  assert.throws(() => checkImage(short.file), /cut short/);

  const text = path.join(dir, "text.dmg");
  fs.writeFileSync(text, "hello");
  assert.throws(() => checkImage(text), /not a raw copy/);

  const apple = makeImage("apple.dmg");
  apple.data.write("koly", apple.data.length - 512);
  fs.writeFileSync(apple.file, apple.data);
  assert.throws(() => checkImage(apple.file), /Apple disk image/);
});

test("only whole, removable, real disks are cards", () => {
  const card = { whole: true, removable: true, bus: "Secure Digital" };
  assert.ok(isCard(card));
  assert.ok(isCard({ ...card, bus: "USB" }));
  assert.ok(!isCard({ ...card, removable: false }));
  assert.ok(!isCard({ ...card, whole: false }));
  assert.ok(!isCard({ ...card, bus: "Disk Image" }));
});

// Uses a made-up disk backed by a file, so no real disk is touched.
test("writes and checks a raw device", { skip: process.platform !== "darwin" }, () => {
  const { file, data } = makeImage("write.dmg");
  // More after the part to write, which must not reach the card.
  fs.appendFileSync(file, randomBytes(MB));
  const backing = path.join(dir, "card.img");
  fs.writeFileSync(backing, Buffer.alloc(32 * MB));
  const attached = execFileSync(
    "hdiutil",
    ["attach", "-nomount", "-imagekey", "diskimage-class=CRawDiskImage", backing],
    { encoding: "utf8" },
  );
  const device = attached.match(/\/dev\/disk\d+/)[0];
  try {
    const raw = device.replace("/dev/", "/dev/r");
    const options = { image: file, size: data.length, device: raw, sudo: false };
    assert.equal(writeImage(options), 0);
  } finally {
    execFileSync("hdiutil", ["detach", device]);
  }
  const written = fs.readFileSync(backing);
  assert.ok(written.subarray(0, data.length).equals(data));
  assert.ok(written.subarray(data.length).every((byte) => byte === 0));
});

test("reports a card that does not keep what was written", () => {
  const { file, data } = makeImage("bad.dmg");
  // /dev/null takes every write and reads back empty.
  assert.equal(writeImage({ image: file, size: data.length, device: "/dev/null", sudo: false }), 11);
});

test("reports a failed write", () => {
  const { file, data } = makeImage("fail.dmg");
  const device = path.join(dir, "missing", "card");
  assert.equal(writeImage({ image: file, size: data.length, device, sudo: false }), 10);
});
