import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { createCameraClient } from './camera-client';
import { createGattQueue } from './gatt-queue';

let characteristic, client, onFrame, onStatus, writes;

const START = 1;
const STOP = 2;
const NEXT = 3;

function receive(...bytes) {
  const event = new Event('characteristicvaluechanged');
  characteristic.value = new DataView(Uint8Array.from(bytes).buffer);
  characteristic.dispatchEvent(event);
}
const chunk = (frameId, index, count) =>
  receive(1, frameId, 0, index, 0, count, 0, 100 + index);
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  writes = [];
  characteristic = Object.assign(new EventTarget(), {
    startNotifications: vi.fn(async () => {}),
    writeValue: vi.fn(async (data) => {
      writes.push(...data);
    }),
  });
  onFrame = vi.fn();
  onStatus = vi.fn();
  client = createCameraClient({
    characteristic,
    enqueue: createGattQueue(),
    onFrame,
    onStatus,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('asks for the next frame when a whole frame has come', async () => {
  await client.start();
  chunk(1, 0, 2);
  await settle();
  expect(writes).toEqual([START]);

  chunk(1, 1, 2);
  await settle();
  expect(writes).toEqual([START, NEXT]);
  expect(onFrame).toHaveBeenCalledExactlyOnceWith([
    Uint8Array.of(100),
    Uint8Array.of(101),
  ]);
});

test('asks for the next frame after a broken one, but does not show it', async () => {
  await client.start();
  chunk(1, 1, 2);
  await settle();

  expect(writes).toEqual([START, NEXT]);
  expect(onFrame).not.toHaveBeenCalled();
});

test('asks again when nothing comes, but not while chunks come', async () => {
  await client.start();
  await vi.advanceTimersByTimeAsync(3000);
  expect(writes).toEqual([START, NEXT]);

  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(2000);
    chunk(1, i, 10);
  }
  expect(writes).toEqual([START, NEXT]);
});

test('keeps asking when a write fails', async () => {
  await client.start();
  characteristic.writeValue.mockRejectedValueOnce(new Error('busy'));
  await vi.advanceTimersByTimeAsync(6000);

  expect(writes).toEqual([START, NEXT]);
});

test('stops asking and drops late chunks after stop', async () => {
  await client.start();
  await client.stop();
  chunk(1, 0, 1);
  await vi.advanceTimersByTimeAsync(10_000);

  expect(writes).toEqual([START, STOP]);
  expect(onFrame).not.toHaveBeenCalled();
});

test('goes on after a pause, but not when the box has stopped', async () => {
  await client.start();
  receive(2, 1);
  expect(onStatus).toHaveBeenLastCalledWith('paused');
  await vi.advanceTimersByTimeAsync(3000);
  expect(writes).toEqual([START, NEXT]);

  receive(2, 2);
  expect(onStatus).toHaveBeenLastCalledWith('time-limit');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(writes).toEqual([START, NEXT]);
});

test('subscribes once, also when started again', async () => {
  await client.start();
  await client.stop();
  await client.start();
  chunk(1, 0, 1);

  expect(characteristic.startNotifications).toHaveBeenCalledOnce();
  expect(onFrame).toHaveBeenCalledOnce();
});

test('does not start the camera if stopped while subscribing', async () => {
  const started = client.start();
  client.stop();
  await started;

  expect(writes).not.toContain(START);
});

test('can be started again after a start that failed', async () => {
  characteristic.startNotifications.mockRejectedValueOnce(new Error('gone'));
  await expect(client.start()).rejects.toThrow('gone');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(writes).toEqual([]);

  await client.start();
  chunk(1, 0, 1);
  expect(onFrame).toHaveBeenCalledOnce();
});

test('stops the box when disposed', async () => {
  await client.start();
  client.dispose();
  chunk(1, 0, 1);
  await settle();

  expect(writes).toEqual([START, STOP]);
  expect(onFrame).not.toHaveBeenCalled();
});

test('the queue runs one operation at a time, also after a failure', async () => {
  const enqueue = createGattQueue();
  const log = [];
  const operation = (name, fails) => async () => {
    log.push(`${name} start`);
    await new Promise((resolve) => setTimeout(resolve, 10));
    log.push(`${name} end`);
    if (fails) {
      throw new Error(name);
    }
  };
  const failed = expect(enqueue(operation('a', true))).rejects.toThrow('a');
  const ok = enqueue(operation('b'));
  await vi.advanceTimersByTimeAsync(20);
  await Promise.all([failed, ok]);

  expect(log).toEqual(['a start', 'a end', 'b start', 'b end']);
});
