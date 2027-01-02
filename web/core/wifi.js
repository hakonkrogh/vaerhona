// A 64 digit hex key is an already hashed password.
const HASHED_PSK = /^[0-9a-f]{64}$/i;

/**
 * Why a wifi network from the setup form cannot be used, in Norwegian, or null.
 *
 * Boxes with old code write whatever they get to their wifi file, and one
 * invalid network there makes the box lose every network. So this is checked
 * here too. An empty password is one of those cases on old boxes.
 */
export function getWifiError({ ssid, psk }) {
  const ssidBytes = new TextEncoder().encode(ssid).length;

  if (ssidBytes < 1) {
    return 'Skriv inn navnet på nettverket.';
  }
  if (ssidBytes > 32) {
    return `Navnet "${ssid}" er for langt.`;
  }
  if (/["\n\r]/.test(ssid + psk)) {
    return `Navnet og passordet for "${ssid}" kan ikke ha anførselstegn (").`;
  }

  const pskBytes = new TextEncoder().encode(psk).length;
  if (!HASHED_PSK.test(psk) && (pskBytes < 8 || pskBytes > 63)) {
    return `Passordet for "${ssid}" må ha 8 til 63 tegn.`;
  }

  return null;
}
