import { describe, expect, it } from 'vitest';
import { computePqcDigest, getPqcPublicKeyBase64, signHybridPqcEnvelope, verifyHybridPqcEnvelope } from './pqc-crypto';

describe('pqc-crypto hybrid ML-DSA-65 envelopes', () => {
  it('signs and verifies a transaction milestone with both classical and ML-DSA-65 layers', () => {
    const payload = { transactionId: 'txn-100', milestone: 'seller_accepted', amountMinor: 2500 };
    const env = signHybridPqcEnvelope(payload);
    expect(env.version).toBe('pqc-v1');
    expect(env.algorithms.postQuantumSig).toBe('ML-DSA-65');
    expect(env.algorithms.hashPrimary).toBe('sha3-512');

    const check = verifyHybridPqcEnvelope(payload, env);
    expect(check.valid).toBe(true);
    expect(check.digestMatch).toBe(true);
    expect(check.classicalValid).toBe(true);
    expect(check.postQuantumValid).toBe(true);
  });

  it('rejects tampered payloads cleanly', () => {
    const payload = { transactionId: 'txn-200', milestone: 'delivered', amountMinor: 5000 };
    const env = signHybridPqcEnvelope(payload);
    const tampered = { ...payload, amountMinor: 100 };
    const check = verifyHybridPqcEnvelope(tampered, env);
    expect(check.valid).toBe(false);
    expect(check.digestMatch).toBe(false);
  });

  it('produces stable canonical SHA3-512 digests independent of key order', () => {
    expect(computePqcDigest({ b: 2, a: 1 })).toBe(computePqcDigest({ a: 1, b: 2 }));
    const pk = getPqcPublicKeyBase64();
    expect(pk.algorithm).toBe('ML-DSA-65');
    expect(pk.publicKey.length).toBeGreaterThan(100);
  });
});
