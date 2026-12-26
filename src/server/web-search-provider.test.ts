import { describe, expect, it } from 'vitest';
import { extractCanonicalDomain, sanitizeExternalUrl } from './web-search-provider';

describe('web-search-provider URL hygiene', () => {
  it('allows clean https/http URLs and extracts canonical domain', () => {
    expect(sanitizeExternalUrl('https://www.google.com/search?q=omni')).toBe('https://www.google.com/search?q=omni');
    expect(extractCanonicalDomain('https://www.lovabull.example/shop')).toBe('lovabull.example');
  });

  it('blocks unsafe schemes and private/loopback hosts', () => {
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalUrl('data:text/html,<h1>x</h1>')).toBeNull();
    expect(sanitizeExternalUrl('http://localhost:3000/secret')).toBeNull();
    expect(sanitizeExternalUrl('http://127.0.0.1/admin')).toBeNull();
    expect(sanitizeExternalUrl('http://192.168.1.5/')).toBeNull();
  });
});
