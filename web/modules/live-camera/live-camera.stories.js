import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles/baseline.css';
import '@mantine/core/styles/default-css-variables.css';
import '@mantine/core/styles/global.css';
import '@mantine/core/styles/UnstyledButton.css';
import '@mantine/core/styles/Loader.css';
import '@mantine/core/styles/Button.css';

import { LiveCameraView } from './live-camera-view';

// The live camera on /setup, when connected to a box.

const meta = {
  title: 'Modules/Live camera',
  component: LiveCameraView,
  decorators: [
    (Story) => (
      <MantineProvider>
        <div style={{ width: 400 }}>
          <Story />
        </div>
      </MantineProvider>
    ),
  ],
  args: {
    status: 'live',
    imageUrl: '/static/images/snapshot/dummy.jpg',
    age: 400,
    rate: 1.2,
    onStart: () => {},
    onStop: () => {},
  },
};

export default meta;

export const Live = {};

const withoutImage = { imageUrl: undefined, age: null, rate: null };

export const Idle = { args: { ...withoutImage, status: 'idle' } };

export const Starting = { args: { ...withoutImage, status: 'starting' } };

/** The box is taking a snapshot, and only one thing can use the camera. */
export const Paused = { args: { status: 'paused', age: 3200 } };

/** No new picture for a while, so the one on screen may be wrong. */
export const Old = { args: { age: 12300 } };

export const TimeLimit = { args: { ...withoutImage, status: 'time-limit' } };

export const CameraError = {
  args: { ...withoutImage, status: 'camera-error' },
};
