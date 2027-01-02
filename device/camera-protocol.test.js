import {
  HEADER_SIZE,
  STATUS_PAUSED,
  splitFrame,
  statusMessage,
} from "./camera-protocol.js";

const bytes = (length) =>
  Buffer.from(Array.from({ length }, (_, i) => i % 251));

test("splits a frame into messages that fit, and keeps every byte", () => {
  const frame = bytes(1000);
  const messages = splitFrame(frame, 7, 253);

  expect(messages).toHaveLength(Math.ceil(1000 / (253 - HEADER_SIZE)));
  expect(messages.every((m) => m.length <= 253)).toBe(true);
  expect(Buffer.concat(messages.map((m) => m.subarray(HEADER_SIZE)))).toEqual(
    frame
  );
});

// web/modules/live-camera/protocol.test.js reads these same bytes.
test("writes the bytes that the web page reads", () => {
  const messages = splitFrame(Buffer.from([10, 11, 12, 13, 14]), 0x0102, 10);

  expect(messages.map((m) => [...m])).toEqual([
    [1, 0x02, 0x01, 0, 0, 2, 0, 10, 11, 12],
    [1, 0x02, 0x01, 1, 0, 2, 0, 13, 14],
  ]);
  expect([...statusMessage(STATUS_PAUSED)]).toEqual([2, 1]);
});

test("makes no empty last message when the frame fits exactly", () => {
  expect(splitFrame(bytes(26), 1, 20)).toHaveLength(2);
});

test("refuses a size with no room for data, and a frame with too many parts", () => {
  expect(() => splitFrame(bytes(10), 1, HEADER_SIZE)).toThrow(RangeError);
  expect(() => splitFrame(Buffer.alloc(70_000), 1, HEADER_SIZE + 1)).toThrow(
    RangeError
  );
});
