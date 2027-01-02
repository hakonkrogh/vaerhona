import { useEffect, useRef, useState } from 'react';

import { createCameraClient } from './camera-client';
import { LiveCameraView } from './live-camera-view';
import { frameRate } from './protocol';

// The frame rate is measured over this many frames.
const RATE_FRAMES = 6;

/**
 * The live camera of a connected box. `characteristic` is the box's camera
 * characteristic, and `enqueue` is the queue that all writes to the box use.
 */
export function LiveCamera({ characteristic, enqueue }) {
  const [status, setStatus] = useState('idle');
  const [frame, setFrame] = useState(null);
  const [now, setNow] = useState(0);
  const clientRef = useRef(null);

  useEffect(() => {
    const client = createCameraClient({
      characteristic,
      enqueue,
      onFrame(parts) {
        const time = Date.now();
        const url = URL.createObjectURL(
          new Blob(parts, { type: 'image/jpeg' })
        );
        setStatus('live');
        setNow(time);
        setFrame((previous) => ({
          url,
          times: [...(previous?.times ?? []), time].slice(-RATE_FRAMES),
        }));
      },
      onStatus: setStatus,
    });
    clientRef.current = client;
    return () => client.dispose();
  }, [characteristic, enqueue]);

  // Free each picture once the next one has taken its place.
  const url = frame?.url;
  useEffect(() => {
    if (url) {
      return () => URL.revokeObjectURL(url);
    }
  }, [url]);

  // Keeps the age of the picture right when no new one comes.
  const hasFrame = Boolean(frame);
  useEffect(() => {
    if (hasFrame) {
      const timer = setInterval(() => setNow(Date.now()), 500);
      return () => clearInterval(timer);
    }
  }, [hasFrame]);

  async function start() {
    setStatus('starting');
    setFrame(null);
    try {
      await clientRef.current.start();
    } catch (e) {
      console.log(e);
      setStatus('connection-error');
    }
  }

  function stop() {
    setStatus('idle');
    setFrame(null);
    clientRef.current.stop().catch((e) => {
      // The box stops by itself when it is no longer asked for frames.
      console.log(e);
    });
  }

  return (
    <LiveCameraView
      status={status}
      imageUrl={url}
      age={frame ? Math.max(0, now - frame.times.at(-1)) : null}
      rate={frame ? frameRate(frame.times) : null}
      onStart={start}
      onStop={stop}
    />
  );
}
