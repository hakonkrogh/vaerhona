import fs from "fs";

import { reboot, runInBackground } from "./utils.js";

// A 64 digit hex key is an already hashed password. wpa_supplicant wants it
// without quotes.
const HASHED_PSK = /^[0-9a-f]{64}$/i;

// wpa_supplicant rejects the whole file if one entry is invalid, and the box
// then loses every network. So nothing is saved unless all entries are valid.
function getWifiError(network) {
  const ssid = network?.ssid;
  const psk = network?.psk ?? "";

  if (typeof ssid !== "string" || typeof psk !== "string") {
    return "ssid and psk must be text";
  }
  // Quotes and line breaks could end the value early in the config file.
  if (/["\n\r]/.test(ssid + psk)) {
    return "quotes and line breaks are not allowed";
  }

  const ssidBytes = Buffer.byteLength(ssid);
  if (ssidBytes < 1 || ssidBytes > 32) {
    return "ssid must be 1 to 32 bytes";
  }

  const pskBytes = Buffer.byteLength(psk);
  const isOpen = psk === "";
  if (!isOpen && !HASHED_PSK.test(psk) && (pskBytes < 8 || pskBytes > 63)) {
    return "psk must be 8 to 63 bytes";
  }

  return null;
}

// Reads each `network={ ... }` block on its own, so field order and extra
// fields don't matter. A block ends at a line with only "}", since a name or
// password may contain that character. Comment lines are not matched:
// wpa_passphrase writes the plain password as `#psk="..."`.
function parseBlocks(content) {
  const blockRegex = /^[ \t]*network=\{[ \t]*\r?\n([\s\S]*?)^[ \t]*\}[ \t]*\r?$/gm;
  const blocks = [];

  for (const [, body] of content.matchAll(blockRegex)) {
    const ssid = body.match(/^[ \t]*ssid="(.*)"/m);
    const psk = body.match(/^[ \t]*psk=(?:"(.*)"|([0-9a-f]{64}))/im);

    if (ssid) {
      blocks.push({ ssid: ssid[1], psk: psk ? (psk[1] ?? psk[2]) : "", body });
    }
  }

  return blocks;
}

function toBlock({ ssid, psk }, existingBlocks) {
  // An unchanged network keeps its block, with the settings the setup page does
  // not know about (hidden network, priority, login type). `psk=""` is invalid
  // and was written by older versions, so that block is not kept.
  const existing = existingBlocks.find(
    (b) => b.ssid === ssid && b.psk === psk && !/^[ \t]*psk=""/m.test(b.body)
  );
  if (existing) {
    return `network={\n${existing.body}}\n\n`;
  }

  let security = `psk="${psk}"`;
  if (psk === "") {
    security = "key_mgmt=NONE";
  } else if (HASHED_PSK.test(psk)) {
    security = `psk=${psk}`;
  }

  return `network={\n  ssid="${ssid}"\n  ${security}\n}\n\n`;
}

export const wifiSettings = {
  path: "/etc/wpa_supplicant/wpa_supplicant.conf",
  parseConfigContent(content) {
    return parseBlocks(content).map(({ ssid, psk }) => ({ ssid, psk }));
  },
  // Throws if any network is invalid.
  toConfigContent(config, existingContent = "") {
    if (config.length === 0) {
      throw new Error("Invalid wifi settings: no networks");
    }

    const existingBlocks = parseBlocks(existingContent);
    const blocks = config.map((network, index) => {
      const error = getWifiError(network);
      if (error) {
        throw new Error(`Invalid wifi settings, network ${index + 1}: ${error}`);
      }
      return toBlock(
        { ssid: network.ssid, psk: network.psk ?? "" },
        existingBlocks
      );
    });

    return `ctrl_interface=DIR=/var/run/wpa_supplicant GROUP=netdev
update_config=1
country=NO

${blocks.join("")}`;
  },
  get() {
    const content = fs.readFileSync(this.path, "utf-8");

    return this.parseConfigContent(content);
  },
  set(config) {
    const content = this.toConfigContent(
      Array.isArray(config) ? config : [config],
      fs.readFileSync(this.path, "utf-8")
    );

    fs.writeFileSync(this.path, content);

    setTimeout(reboot, 3000);
  },
};

// NOTE: trust model — the wifi config is made world-writable so the
// (non-root) app can rewrite credentials during BLE provisioning. Like the
// unauthenticated BLE control surface (see bluetooth.js), this is an
// accepted tradeoff for a device provisioned in a physically trusted setup
// phase. The file contains the WiFi PSK in plaintext; treat physical/BLE
// access to the box as full access.
if (process.env.NODE_ENV !== "test") {
  runInBackground(`sudo chmod 666 ${wifiSettings.path}`);
}
