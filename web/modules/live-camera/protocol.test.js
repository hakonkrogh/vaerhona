import { describe, expect, test } from 'vitest';

import { createFrameAssembler, frameRate, readMessage } from './protocol';

const view = (...bytes) => new DataView(Uint8Array.from(bytes).buffer);

describe('readMessage', () => {
  // device/camera-protocol.test.js checks that the box writes these bytes.
  test('reads the bytes that the box writes', () => {
    expect(readMessage(view(1, 0x02, 0x01, 1, 0, 2, 0, 13, 14))).toEqual({
      type: 'chunk',
      frameId: 0x0102,
      index: 1,
      count: 2,
      data: Uint8Array.of(13, 14),
    });
    expect(readMessage(view(2, 1))).toEqual({
      type: 'status',
      status: 'paused',
    });
  });

  test('reads a view into a larger buffer', () => {
    const { buffer } = Uint8Array.of(99, 99, 1, 1, 0, 0, 0, 1, 0, 42, 99);
    expect(readMessage(new DataView(buffer, 2, 8)).data).toEqual(
      Uint8Array.of(42)
    );
  });

  test('gives null for what it does not know', () => {
    expect(readMessage(view())).toBeNull();
    expect(readMessage(view(9, 1, 2))).toBeNull();
    expect(readMessage(view(2, 99))).toBeNull();
    expect(readMessage(view(1, 0, 0))).toBeNull();
    // Chunk 2 of 2, counted from 0.
    expect(readMessage(view(1, 0, 0, 2, 0, 2, 0, 5))).toBeNull();
  });
});

describe('createFrameAssembler', () => {
  const chunk = (frameId, index, count) => ({
    frameId,
    index,
    count,
    data: `${frameId}:${index}`,
  });
  const addAll = (chunks) => {
    const assembler = createFrameAssembler();
    return chunks.map((c) => assembler.add(chunk(...c)));
  };
  const more = { isEnd: false, frame: null };
  const dropped = { isEnd: true, frame: null };

  test('gives the frame with its last chunk', () => {
    expect(
      addAll([
        [1, 0, 2],
        [1, 1, 2],
        [2, 0, 1],
      ])
    ).toEqual([
      more,
      { isEnd: true, frame: ['1:0', '1:1'] },
      { isEnd: true, frame: ['2:0'] },
    ]);
  });

  test('drops a frame with a lost chunk, wherever it was', () => {
    const lostFirst = [
      [1, 1, 3],
      [1, 2, 3],
    ];
    const lostMiddle = [
      [1, 0, 3],
      [1, 2, 3],
    ];
    expect(addAll(lostFirst)).toEqual([more, dropped]);
    expect(addAll(lostMiddle)).toEqual([more, dropped]);
  });

  test('does not mix two frames when the end of the first is lost', () => {
    expect(
      addAll([
        [1, 0, 3],
        [1, 1, 3],
        [2, 0, 2],
        [2, 1, 2],
      ]).at(-1)
    ).toEqual({ isEnd: true, frame: ['2:0', '2:1'] });
    // Here the start of the second frame is lost too.
    expect(
      addAll([
        [1, 0, 2],
        [2, 1, 2],
      ]).at(-1)
    ).toEqual(dropped);
  });
});

test('frameRate', () => {
  expect(frameRate([])).toBeNull();
  expect(frameRate([5])).toBeNull();
  expect(frameRate([5, 5])).toBeNull();
  expect(frameRate([0, 1000, 2000])).toBe(1);
  expect(frameRate([0, 250, 500])).toBe(4);
});
