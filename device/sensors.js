import dht22Module from "node-dht-sensor";

const dht22 = dht22Module.promises;

const values = {
  temperature: 0,
  humidity: 0,
};

export function getSensorValues() {
  return values;
}

const HOUR = 1_000 * 60 * 60;

// Counted from when the app started.
let reads = 0;
let failedReads = 0;
let lastReadAt = null;
let lastLoggedAt = null;

// The values stay as they were when a reading fails, and are 0 before the
// first one. This tells if they can be trusted.
export function getSensorStatus() {
  return {
    reads,
    failedReads,
    secondsSinceReading:
      lastReadAt === null ? null : Math.round((Date.now() - lastReadAt) / 1000),
  };
}

async function readSensorValues() {
  reads++;
  try {
    const dht22values = await dht22.read(
      22, // Type
      4 // Pin
    );
    values.temperature = parseFloat(dht22values.temperature.toFixed(1));
    values.humidity = parseInt(dht22values.humidity);
    lastReadAt = Date.now();
  } catch (e) {
    failedReads++;
    // The sensor is read every second, so logging every failure would fill the
    // SD card when it is broken.
    if (lastLoggedAt === null || Date.now() - lastLoggedAt >= HOUR) {
      lastLoggedAt = Date.now();
      console.error(
        `could not read sensor values (${failedReads} of ${reads} failed)`
      );
      console.log(e);
    }
  }
}

let started = false;

// Side effects (GPIO init + polling) are kept out of module load so the
// module can be imported off-device (e.g. in tests) without throwing.
export function initSensors() {
  if (started) return;
  started = true;

  dht22.setMaxRetries(10);
  dht22.initialize(22, 4);

  readSensorValues();
  setInterval(readSensorValues, 1000);
}
