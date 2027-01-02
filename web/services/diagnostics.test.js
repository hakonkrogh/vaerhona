import { describe, expect, it, vi } from 'vitest';

import { cleanDiagnostics } from './diagnostics';

describe('cleanDiagnostics', () => {
  it('keeps groups of values, also ones it does not know', () => {
    const diagnostics = {
      app: { version: 'abc1234' },
      disk: { freeMb: 4200, readOnly: false },
      somethingNew: { value: 1.5 },
    };

    expect(cleanDiagnostics(diagnostics)).toEqual(diagnostics);
  });

  it('drops names and values that should not be stored', () => {
    expect(
      cleanDiagnostics({
        $where: 'x',
        'a.b': 1,
        disk: { freeMb: null, $set: 1, list: [1], deep: { er: 1 }, ok: 1 },
        empty: {},
      })
    ).toEqual({ disk: { ok: 1 } });
  });

  it('shortens long text', () => {
    const cleaned = cleanDiagnostics({ lastError: 'x'.repeat(1000) });

    expect(cleaned.lastError).toHaveLength(300);
  });

  it.each([[undefined], [null], ['text'], [1], [[1]], [{}]])(
    'gives null for %j',
    (value) => {
      expect(cleanDiagnostics(value)).toBeNull();
    }
  );

  it('gives null when it is too large', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const large = Object.fromEntries(
      Array.from({ length: 50 }, (_, i) => [`key${i}`, 'x'.repeat(300)])
    );

    expect(cleanDiagnostics(large)).toBeNull();
  });
});
