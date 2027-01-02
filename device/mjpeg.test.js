import { createJpegSplitter } from "./mjpeg.js";

// A JPEG in shape only: start, one header part, start of scan, data, end.
const jpeg = (data, header = [1, 2]) =>
  Buffer.from([
    ...[0xff, 0xd8],
    ...[0xff, 0xe1, 0, header.length + 2, ...header],
    ...[0xff, 0xda, 0, 3, 0],
    ...data,
    ...[0xff, 0xd9],
  ]);

test("finds the pictures however the output is cut up", () => {
  const pictures = [jpeg([1, 2, 3]), jpeg([4, 0xff, 0, 5]), jpeg([6])];
  const output = Buffer.concat(pictures);

  for (let size = 1; size <= output.length; size++) {
    const push = createJpegSplitter();
    const found = [];
    for (let i = 0; i < output.length; i += size) {
      found.push(...push(output.subarray(i, i + size)));
    }
    expect(found).toEqual(pictures);
  }
});

test("is not fooled by a preview picture in the header", () => {
  const picture = jpeg([1, 2], [0xff, 0xd8, 9, 0xff, 0xd9]);

  expect(createJpegSplitter()(picture)).toEqual([picture]);
});

test("skips bytes that are not part of a picture", () => {
  const picture = jpeg([1]);
  const output = Buffer.concat([
    Buffer.from([0, 0xff, 3]),
    Buffer.from([0xff, 0xd8, 0, 0, 0, 0]),
    picture,
  ]);

  expect(createJpegSplitter()(output)).toEqual([picture]);
});

test("gives up on a picture that never ends, and finds the next one", () => {
  const push = createJpegSplitter();

  expect(push(jpeg([1]).subarray(0, 12))).toEqual([]);
  expect(push(Buffer.alloc(600 * 1024))).toEqual([]);
  expect(push(jpeg([2]))).toEqual([jpeg([2])]);
});
