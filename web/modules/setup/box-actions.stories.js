import React from 'react';
import { MantineProvider } from '@mantine/core';
import '@mantine/core/styles/baseline.css';
import '@mantine/core/styles/default-css-variables.css';
import '@mantine/core/styles/global.css';
import '@mantine/core/styles/UnstyledButton.css';
import '@mantine/core/styles/Button.css';
import '@mantine/core/styles/Group.css';

import { BoxActions } from './box-actions';

const meta = {
  title: 'Setup/BoxActions',
  component: BoxActions,
  args: {
    send: () => {},
    onDisconnect: () => {},
  },
  decorators: [
    (Story) => (
      <MantineProvider>
        <Story />
      </MantineProvider>
    ),
  ],
};

export default meta;

export const Default = {};
