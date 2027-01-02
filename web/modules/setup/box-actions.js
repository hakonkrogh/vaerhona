import { Button, Group } from '@mantine/core';

/**
 * The buttons for a connected box.
 *
 * @param {(message: object) => void} send sends a message to the box
 * @param {() => void} onDisconnect
 */
export function BoxActions({ send, onDisconnect }) {
  function changeBoxId() {
    const answer = prompt('Skriv inn box-id (tom for auto)');
    // null means the user cancelled.
    if (answer === null) {
      return;
    }

    const id = answer.trim();
    // Box code from June 2026 reads `data`, and older code reads `id`.
    send({ action: 'regenerate-boxid', id, data: id });
  }

  const secondary = [
    ['Koble fra', onDisconnect],
    ['Lag ny box-id', changeBoxId],
    ['Oppdater fastvare', () => send({ action: 'firmware-update' })],
    ['Start på nytt', () => send({ action: 'reboot' })],
    ['Skru av', () => send({ action: 'shutdown' })],
  ];

  return (
    <Group justify="space-between" gap="sm" style={{ margin: '8px 0' }}>
      <Button onClick={() => send({ action: 'take-snapshot' })}>
        Ta bilde
      </Button>
      <div>
        <Group justify="space-between" gap="md">
          {secondary.map(([label, onClick]) => (
            <Button
              key={label}
              size="xs"
              variant="light"
              type="button"
              onClick={onClick}
            >
              {label}
            </Button>
          ))}
        </Group>
      </div>
    </Group>
  );
}
