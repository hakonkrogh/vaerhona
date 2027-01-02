// The messages of the box's live camera characteristic. The box has its own
// copy in device/camera-protocol.js, where the bytes are described. Boxes
// cannot be updated remotely, so this must keep reading what they send.

export const CAMERA_CHARACTERISTIC_UUID =
  '000034ce-0000-1000-8000-00805f9b34fb';

const MESSAGE_CHUNK = 1;
const MESSAGE_STATUS = 2;
const HEADER_SIZE = 7;

export const COMMAND_START = 1;
export const COMMAND_STOP = 2;
export const COMMAND_NEXT = 3;

// The box's status codes, as the names the page uses.
const STATUSES = {
  1: 'paused',
  2: 'time-limit',
  3: 'camera-error',
  4: 'stopped',
};

/**
 * Reads one notification (a DataView). Gives null for anything it does not
 * know, such as a message from a newer box.
 */
export function readMessage(view) {
  const type = view.byteLength > 0 ? view.getUint8(0) : null;

  if (type === MESSAGE_STATUS && view.byteLength >= 2) {
    const status = STATUSES[view.getUint8(1)];
    return status ? { type: 'status', status } : null;
  }

  if (type === MESSAGE_CHUNK && view.byteLength > HEADER_SIZE) {
    const index = view.getUint16(3, true);
    const count = view.getUint16(5, true);
    if (index >= count) {
      return null;
    }
    return {
      type: 'chunk',
      frameId: view.getUint16(1, true),
      index,
      count,
      // A copy, since the browser may use the buffer again.
      data: new Uint8Array(
        view.buffer.slice(
          view.byteOffset + HEADER_SIZE,
          view.byteOffset + view.byteLength
        )
      ),
    };
  }

  return null;
}

/**
 * Puts frames back together. `add` takes a chunk and tells if it was the last
 * one of its frame (`isEnd`), and gives the whole frame as a list of parts if
 * every chunk came. Chunks come in order, so a gap means that one is lost,
 * and then the frame is dropped.
 */
export function createFrameAssembler() {
  let frameId = null;
  let parts = [];

  return {
    add(chunk) {
      if (chunk.index === 0) {
        frameId = chunk.frameId;
        parts = [];
      }

      if (chunk.frameId === frameId && chunk.index === parts.length) {
        parts.push(chunk.data);
      } else {
        frameId = null;
        parts = [];
      }

      const isEnd = chunk.index === chunk.count - 1;
      const isWhole = isEnd && parts.length === chunk.count;
      const frame = isWhole ? parts : null;
      if (isEnd) {
        frameId = null;
        parts = [];
      }
      return { isEnd, frame };
    },
  };
}

/** Frames per second over the given arrival times (ms), or null if unknown. */
export function frameRate(times) {
  if (times.length < 2) {
    return null;
  }
  const duration = times[times.length - 1] - times[0];
  return duration > 0 ? ((times.length - 1) * 1000) / duration : null;
}
