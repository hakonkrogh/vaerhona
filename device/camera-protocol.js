// The messages of the live camera characteristic (see camera-stream.js). The
// web page has its own copy in web/modules/live-camera/protocol.js, and boxes
// cannot be updated remotely, so do not change the meaning of a byte that is
// already in use.
//
// Box to browser, as notifications:
//   frame chunk  [1][frame id u16][chunk index u16][chunk count u16][JPEG bytes]
//   status       [2][status code]
// Browser to box, as writes:
//   start        [1]  start the camera, and ask for the first frame
//   stop         [2]
//   next         [3]  ask for one more frame
//
// Numbers are little endian.

export const MESSAGE_CHUNK = 1;
export const MESSAGE_STATUS = 2;

export const COMMAND_START = 1;
export const COMMAND_STOP = 2;
export const COMMAND_NEXT = 3;

export const STATUS_PAUSED = 1; // A snapshot is being taken. The feed goes on after.
export const STATUS_TIME_LIMIT = 2; // Stopped: it has run for as long as it may.
export const STATUS_CAMERA_ERROR = 3; // Stopped: the camera gave no pictures.
export const STATUS_STOPPED = 4; // Stopped: the browser was quiet for too long.

export const HEADER_SIZE = 7;
const MAX_CHUNKS = 0xffff;

// Split one JPEG into messages that each fit in a notification. bleno cuts
// off a longer one without saying so.
export function splitFrame(frame, frameId, maxValueSize) {
  const chunkSize = maxValueSize - HEADER_SIZE;
  if (!(chunkSize > 0)) {
    throw new RangeError(`No room for a frame in ${maxValueSize} bytes`);
  }

  const count = Math.ceil(frame.length / chunkSize);
  if (count > MAX_CHUNKS) {
    throw new RangeError(`A frame of ${frame.length} bytes is too large`);
  }

  const messages = [];
  for (let index = 0; index < count; index++) {
    const header = Buffer.alloc(HEADER_SIZE);
    header.writeUInt8(MESSAGE_CHUNK, 0);
    header.writeUInt16LE(frameId, 1);
    header.writeUInt16LE(index, 3);
    header.writeUInt16LE(count, 5);
    messages.push(
      Buffer.concat([
        header,
        frame.subarray(index * chunkSize, (index + 1) * chunkSize),
      ])
    );
  }
  return messages;
}

export function statusMessage(status) {
  return Buffer.from([MESSAGE_STATUS, status]);
}
