import { Button } from '@mantine/core';

import { Spinner } from 'ui';

import styles from './live-camera.module.css';

// A picture older than this is marked as old, so nobody aims by it.
const OLD_AFTER_MS = 5000;

const RUNNING = ['starting', 'live', 'paused'];

const MESSAGES = {
  'time-limit': 'Kameraet stoppet etter 5 minutter. Start det igjen ved behov.',
  'camera-error': 'Boksen fikk ikke noe bilde fra kameraet.',
  'connection-error': 'Fikk ikke startet kameraet. Prøv igjen.',
  stopped: 'Kameraet stoppet fordi boksen mistet kontakten med siden.',
};

const formatNumber = (value) =>
  value.toLocaleString('nb-NO', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

/**
 * How the live camera looks. `status` is 'idle', 'starting', 'live', 'paused'
 * or one of the reasons in MESSAGES. `age` is the time in ms since the picture
 * came, and `rate` is frames per second. Both may be null.
 */
export function LiveCameraView({
  status,
  imageUrl,
  age,
  rate,
  onStart,
  onStop,
}) {
  const isRunning = RUNNING.includes(status);
  const isOld = status === 'live' && age > OLD_AFTER_MS;

  return (
    <div className={styles.liveCamera}>
      <Button variant="light" onClick={isRunning ? onStop : onStart}>
        {isRunning ? 'Stopp kamera' : 'Start kamera'}
      </Button>

      {isRunning && (
        <div className={styles.screen}>
          {imageUrl && (
            // A picture from memory, so next/image has nothing to make smaller.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className={styles.image}
              data-dimmed={isOld || status === 'paused'}
              src={imageUrl}
              alt="Direktebilde fra kameraet"
            />
          )}
          {status === 'starting' && (
            <div className={styles.cover} role="status">
              <Spinner size="40px" />
              Starter kameraet...
            </div>
          )}
          {status === 'paused' && (
            <div className={styles.cover} role="status">
              Pause mens boksen tar et bilde...
            </div>
          )}
          {isOld && (
            <div className={styles.cover} role="status">
              Venter på nytt bilde...
            </div>
          )}
        </div>
      )}

      {isRunning && imageUrl && (
        <div className={styles.info}>
          {age !== null &&
            `Oppdatert for ${formatNumber(age / 1000)} sekunder siden`}
          {rate !== null &&
            !isOld &&
            status === 'live' &&
            `, ${formatNumber(rate)} bilder i sekundet`}
        </div>
      )}

      {MESSAGES[status] && (
        <div className={styles.message} role="status">
          {MESSAGES[status]}
        </div>
      )}
    </div>
  );
}
