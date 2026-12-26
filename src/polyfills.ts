// Ensure crypto.randomUUID exists before @neondatabase/auth executes top-level initialization
// inside restricted/non-secure browser, frozen Crypto, or iframe contexts.
function fallbackRandomUuid(): `${string}-${string}-${string}-${string}-${string}` {
  const bytes = new Uint8Array(16);
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  try {
    if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
      cryptoObj.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
  } catch {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
}

if (typeof globalThis !== 'undefined') {
  const orig = globalThis.crypto;
  if (!orig || typeof orig.randomUUID !== 'function') {
    if (orig) {
      try {
        Object.defineProperty(orig, 'randomUUID', {
          value: fallbackRandomUuid,
          configurable: true,
          writable: true,
        });
      } catch {
        // Try prototype and wrapper fallbacks below.
      }
    }

    if (typeof Crypto !== 'undefined' && Crypto.prototype && (!orig || typeof orig.randomUUID !== 'function')) {
      try {
        Object.defineProperty(Crypto.prototype, 'randomUUID', {
          value: fallbackRandomUuid,
          configurable: true,
          writable: true,
        });
      } catch {
        // Ignore read-only Crypto.prototype.
      }
    }

    if (!globalThis.crypto || typeof globalThis.crypto.randomUUID !== 'function') {
      try {
        const wrapper = {
          randomUUID: fallbackRandomUuid,
          getRandomValues: <T extends ArrayBufferView>(arr: T): T => {
            if (orig && typeof orig.getRandomValues === 'function') {
              return orig.getRandomValues(arr as Parameters<Crypto['getRandomValues']>[0]) as T;
            }
            if (arr && 'byteLength' in arr && typeof arr.byteLength === 'number') {
              const view = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
              for (let i = 0; i < view.length; i += 1) view[i] = Math.floor(Math.random() * 256);
            }
            return arr;
          },
          subtle: orig?.subtle,
        };
        Object.defineProperty(globalThis, 'crypto', {
          value: wrapper,
          configurable: true,
          writable: true,
        });
      } catch {
        // Ignore if globalThis.crypto itself is non-configurable.
      }
    }
  }
}
