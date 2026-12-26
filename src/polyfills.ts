// Ensure crypto.randomUUID exists before @neondatabase/auth executes top-level initialization
// inside restricted/non-secure browser or iframe contexts.
if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID !== 'function') {
  try {
    const fallbackRandomUuid = () => {
      const bytes = new Uint8Array(16);
      if (typeof globalThis.crypto.getRandomValues === 'function') {
        globalThis.crypto.getRandomValues(bytes);
      } else {
        for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
      }
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    };
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      value: fallbackRandomUuid,
      configurable: true,
    });
  } catch {
    // Ignore frozen crypto objects in hardened environments.
  }
}
