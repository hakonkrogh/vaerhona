/**
 * Runs Bluetooth operations one at a time. Browsers refuse an operation while
 * another one is under way ("GATT operation already in progress"), and the
 * live camera writes several times per second, so every write to the box must
 * go through the same queue.
 */
export function createGattQueue() {
  let last = Promise.resolve();

  return function enqueue(operation) {
    const result = last.then(operation);
    // A failed operation must not stop the ones after it.
    last = result.catch(() => {});
    return result;
  };
}
