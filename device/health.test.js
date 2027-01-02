import fs from "fs";
import os from "os";
import path from "path";

import { reportHealth } from "./health.js";

let root;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "health-"));
  fs.mkdirSync(path.join(root, "shared"));
});

afterEach(() => {
  delete process.env.VAERHONA_ROOT;
  fs.rmSync(root, { recursive: true, force: true });
});

test("collects what the app reports in one file", () => {
  process.env.VAERHONA_ROOT = root;
  reportHealth({ bluetooth: true });
  reportHealth({ snapshot: false });

  const file = path.join(root, "shared/health.json");
  expect(JSON.parse(fs.readFileSync(file))).toEqual({
    commit: null,
    runId: expect.any(String),
    bluetooth: true,
    snapshot: false,
  });
});

test("writes nothing on a box without the updater", () => {
  reportHealth({ bluetooth: true });
  expect(fs.readdirSync(path.join(root, "shared"))).toEqual([]);
});
