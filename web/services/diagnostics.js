const KEY = /^[a-zA-Z][a-zA-Z0-9]*$/;
const MAX_KEYS = 50;
const MAX_TEXT_LENGTH = 300;
const MAX_TOTAL_LENGTH = 8000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanObject(object, depth) {
  const entries = [];

  for (const [key, value] of Object.entries(object).slice(0, MAX_KEYS)) {
    if (!KEY.test(key)) {
      continue;
    }
    if (typeof value === 'string') {
      entries.push([key, value.slice(0, MAX_TEXT_LENGTH)]);
    } else if (typeof value === 'boolean' || Number.isFinite(value)) {
      entries.push([key, value]);
    } else if (isPlainObject(value) && depth > 1) {
      const cleaned = cleanObject(value, depth - 1);
      if (cleaned) {
        entries.push([key, cleaned]);
      }
    }
  }

  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/**
 * What a box says about itself, safe to store. The fields are not checked
 * against a list, so new box code can add some without a change here. Anyone
 * can post to the API, so names, types and size are limited.
 *
 * Never throws: bad diagnostics must not stop a snapshot from being stored.
 *
 * @returns {object|null} groups of values, or null if nothing can be stored
 */
export function cleanDiagnostics(diagnostics) {
  if (!isPlainObject(diagnostics)) {
    return null;
  }

  const cleaned = cleanObject(diagnostics, 2);

  if (cleaned && JSON.stringify(cleaned).length > MAX_TOTAL_LENGTH) {
    console.warn('[addSnapshot] Diagnostics are too large, not stored');
    return null;
  }

  return cleaned;
}
