// The camera commands write a video as JPEG pictures one after the other, with
// nothing between them. This finds where each picture starts and ends.

const START_OF_IMAGE = Buffer.from([0xff, 0xd8]);
const END_OF_IMAGE = Buffer.from([0xff, 0xd9]);
const START_OF_SCAN = 0xda;

// Far above a real frame, which is a few kB. Keeps the memory use bounded if
// the output is not what we expect.
const MAX_BUFFER = 512 * 1024;

// The length of the JPEG at the start of `data`: 0 if more bytes are needed,
// and -1 if it is not a JPEG. The header is read part by part, since it may
// hold a small preview picture with an end marker of its own.
function jpegLength(data) {
  let pos = 2;
  while (pos + 4 <= data.length) {
    if (data[pos] !== 0xff) {
      return -1;
    }
    const marker = data[pos + 1];
    const partEnd = pos + 2 + data.readUInt16BE(pos + 2);
    if (marker === START_OF_SCAN) {
      // In the picture data the encoder puts a 0 after each 0xff, so the
      // first end marker is the real one.
      const end = data.indexOf(END_OF_IMAGE, partEnd);
      return end === -1 ? 0 : end + 2;
    }
    pos = partEnd;
  }
  return 0;
}

// Returns a function that takes the next piece of output and gives back the
// pictures that are now complete.
export function createJpegSplitter() {
  let rest = Buffer.alloc(0);

  return function push(data) {
    rest = Buffer.concat([rest, data]);
    const frames = [];

    for (;;) {
      const start = rest.indexOf(START_OF_IMAGE);
      if (start === -1) {
        // The last byte may be the first half of a start marker.
        rest = rest.subarray(Math.max(0, rest.length - 1));
        break;
      }
      rest = rest.subarray(start);

      const length = jpegLength(rest);
      if (length === 0) {
        break;
      }
      if (length === -1) {
        rest = rest.subarray(START_OF_IMAGE.length);
        continue;
      }
      frames.push(Buffer.from(rest.subarray(0, length)));
      rest = rest.subarray(length);
    }

    if (rest.length > MAX_BUFFER) {
      rest = Buffer.alloc(0);
    }
    return frames;
  };
}
