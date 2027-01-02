import { getSensorStatus, initSensors } from "./sensors.js";

const mockRead = jest.fn();
jest.mock("node-dht-sensor", () => ({
  promises: {
    read: () => mockRead(),
    initialize: () => {},
    setMaxRetries: () => {},
  },
}));

test("counts failed readings, and logs them once an hour", async () => {
  jest.useFakeTimers();
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  mockRead.mockRejectedValue(new Error("no sensor"));

  initSensors();
  await jest.advanceTimersByTimeAsync(59 * 60_000);
  expect(error).toHaveBeenCalledTimes(1);
  expect(getSensorStatus()).toMatchObject({ secondsSinceReading: null });
  expect(getSensorStatus().failedReads).toBe(getSensorStatus().reads);

  await jest.advanceTimersByTimeAsync(2 * 60_000);
  expect(error).toHaveBeenCalledTimes(2);

  mockRead.mockResolvedValue({ temperature: 4, humidity: 80 });
  await jest.advanceTimersByTimeAsync(1_000);
  expect(getSensorStatus().secondsSinceReading).toBe(0);

  log.mockRestore();
  error.mockRestore();
  jest.useRealTimers();
});
