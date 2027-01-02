import { describe, expect, test } from 'vitest';

import { getWifiError } from './wifi';

describe('getWifiError', () => {
  test.each([
    ['a normal network', { ssid: 'Hytta', psk: 'passord1' }],
    ['the longest password', { ssid: 'Hytta', psk: 'x'.repeat(63) }],
    ['a hashed password', { ssid: 'Hytta', psk: 'a1'.repeat(32) }],
  ])('accepts %s', (_, network) => {
    expect(getWifiError(network)).toBeNull();
  });

  test.each([
    ['no name', { ssid: '', psk: 'passord1' }, 'navnet'],
    [
      'a name over 32 bytes',
      { ssid: 'ø'.repeat(17), psk: 'passord1' },
      'langt',
    ],
    ['no password', { ssid: 'Hytta', psk: '' }, '8 til 63'],
    ['a short password', { ssid: 'Hytta', psk: 'passord' }, '8 til 63'],
    ['a long password', { ssid: 'Hytta', psk: 'x'.repeat(64) }, '8 til 63'],
    ['a quote', { ssid: 'Hytta', psk: 'pass"ord1' }, 'anførselstegn'],
  ])('refuses %s', (_, network, message) => {
    expect(getWifiError(network)).toContain(message);
  });
});
