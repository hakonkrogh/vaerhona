import {
  COMMAND_NEXT,
  COMMAND_START,
  COMMAND_STOP,
  createFrameAssembler,
  readMessage,
} from './protocol';

// Ask again when nothing has come for this long. It also tells the box that
// someone is still watching while the camera starts or is paused.
const ASK_AGAIN_MS = 3000;

/**
 * Talks to the live camera characteristic. The box sends one frame for each
 * time it is asked, so asking when a frame has come in keeps the speed at what
 * the link can take.
 *
 * `onFrame` gets each whole frame as a list of Uint8Arrays. `onStatus` gets
 * 'paused', or the reason the box stopped.
 */
export function createCameraClient({
  characteristic,
  enqueue,
  onFrame,
  onStatus,
}) {
  let isRunning = false;
  let isSubscribed = false;
  let assembler;
  let askAgain;

  const write = (command) =>
    enqueue(() => characteristic.writeValue(Uint8Array.of(command)));

  function restartAskAgain() {
    clearTimeout(askAgain);
    askAgain = setTimeout(askForNext, ASK_AGAIN_MS);
  }

  function askForNext() {
    restartAskAgain();
    // If this fails, the timer asks again.
    write(COMMAND_NEXT).catch((e) => console.log(e));
  }

  function end() {
    isRunning = false;
    clearTimeout(askAgain);
  }

  function onMessage(event) {
    const message = isRunning && readMessage(event.target.value);
    if (!message) {
      return;
    }

    if (message.type === 'status') {
      if (message.status !== 'paused') {
        end();
      }
      onStatus(message.status);
      return;
    }

    const { isEnd, frame } = assembler.add(message);
    if (isEnd) {
      askForNext();
    } else {
      restartAskAgain();
    }
    if (frame) {
      onFrame(frame);
    }
  }

  return {
    async start() {
      isRunning = true;
      assembler = createFrameAssembler();
      try {
        if (!isSubscribed) {
          characteristic.addEventListener(
            'characteristicvaluechanged',
            onMessage
          );
          await enqueue(() => characteristic.startNotifications());
          isSubscribed = true;
        }
        // It may have been stopped while it waited.
        if (isRunning) {
          await write(COMMAND_START);
        }
        if (isRunning) {
          restartAskAgain();
        }
      } catch (e) {
        end();
        throw e;
      }
    },

    async stop() {
      end();
      await write(COMMAND_STOP);
    },

    /** Stops the feed if it runs, and stops listening. */
    dispose() {
      if (isRunning) {
        // Fails if the box is disconnected, and then the box stops by itself.
        this.stop().catch(() => {});
      }
      characteristic.removeEventListener(
        'characteristicvaluechanged',
        onMessage
      );
    },
  };
}
