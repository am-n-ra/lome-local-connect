import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

export interface HybridPqcEnvelope {
  version: 'pqc-v1';
  algorithms: {
    hashPrimary: 'sha3-512';
    hashFallback: 'sha-512';
    classicalMac: 'hmac-sha512';
    postQuantumSig: 'ML-DSA-65';
  };
  issuedAt: string;
  keyId: string;
  digestSha3_512: string;
  digestSha512: string;
  hmacSha512: string;
  mlDsa65Signature: string;
  mlDsa65PublicKey: string;
}

interface KeyMaterial {
  hmacKey: Buffer;
  pqcSecretKey: Uint8Array;
  pqcPublicKey: Uint8Array;
  keyId: string;
}

let cachedKeys: KeyMaterial | null = null;

function getOrInitKeys(): KeyMaterial {
  if (cachedKeys) return cachedKeys;
  const envSeed = process.env.OMNI_PQC_SEED?.trim();
  const masterSeed = envSeed
    ? createHash('sha3-512').update(envSeed, 'utf8').digest()
    : randomBytes(64);
  const pqcSeed = new Uint8Array(masterSeed.subarray(0, 32));
  const hmacKey = createHmac('sha512', masterSeed).update('omni:pqc-v1:hmac').digest();
  const pair = ml_dsa65.keygen(pqcSeed);
  const keyId = createHash('sha3-512').update(pair.publicKey).digest('hex').slice(0, 16);
  cachedKeys = {
    hmacKey,
    pqcSecretKey: pair.secretKey,
    pqcPublicKey: pair.publicKey,
    keyId,
  };
  return cachedKeys;
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(',')}}`;
}

export function computePqcDigest(payload: unknown): string {
  const bytes = Buffer.from(canonicalize(payload), 'utf8');
  return createHash('sha3-512').update(bytes).digest('hex');
}

export function getPqcPublicKeyBase64(): { keyId: string; algorithm: 'ML-DSA-65'; publicKey: string } {
  const keys = getOrInitKeys();
  return {
    keyId: keys.keyId,
    algorithm: 'ML-DSA-65',
    publicKey: Buffer.from(keys.pqcPublicKey).toString('base64'),
  };
}

/**
 * Signs any Omni transaction, QR issuance, or review milestone with a hybrid
 * post-quantum-ready envelope (FIPS 204 ML-DSA-65 + HMAC-SHA512 + SHA3-512).
 */
export function signHybridPqcEnvelope(payload: unknown): HybridPqcEnvelope {
  const keys = getOrInitKeys();
  const issuedAt = new Date().toISOString();
  const canonicalPayload = canonicalize({ payload, issuedAt, version: 'pqc-v1' });
  const payloadBytes = Buffer.from(canonicalPayload, 'utf8');

  const digestSha3_512 = createHash('sha3-512').update(payloadBytes).digest('hex');
  const digestSha512 = createHash('sha512').update(payloadBytes).digest('hex');
  const signingInput = Buffer.from(`${digestSha3_512}:${digestSha512}`, 'utf8');

  const hmacSha512 = createHmac('sha512', keys.hmacKey).update(signingInput).digest('hex');
  const signatureBytes = ml_dsa65.sign(new Uint8Array(signingInput), keys.pqcSecretKey);

  return {
    version: 'pqc-v1',
    algorithms: {
      hashPrimary: 'sha3-512',
      hashFallback: 'sha-512',
      classicalMac: 'hmac-sha512',
      postQuantumSig: 'ML-DSA-65',
    },
    issuedAt,
    keyId: keys.keyId,
    digestSha3_512,
    digestSha512,
    hmacSha512,
    mlDsa65Signature: Buffer.from(signatureBytes).toString('base64'),
    mlDsa65PublicKey: Buffer.from(keys.pqcPublicKey).toString('base64'),
  };
}

export function verifyHybridPqcEnvelope(payload: unknown, envelope: HybridPqcEnvelope): {
  valid: boolean;
  digestMatch: boolean;
  classicalValid: boolean;
  postQuantumValid: boolean;
} {
  try {
    if (!envelope || envelope.version !== 'pqc-v1') {
      return { valid: false, digestMatch: false, classicalValid: false, postQuantumValid: false };
    }
    const keys = getOrInitKeys();
    const canonicalPayload = canonicalize({ payload, issuedAt: envelope.issuedAt, version: 'pqc-v1' });
    const payloadBytes = Buffer.from(canonicalPayload, 'utf8');

    const expectedSha3 = createHash('sha3-512').update(payloadBytes).digest('hex');
    const expectedSha512 = createHash('sha512').update(payloadBytes).digest('hex');
    const digestMatch =
      expectedSha3 === envelope.digestSha3_512 && expectedSha512 === envelope.digestSha512;

    const signingInput = Buffer.from(`${envelope.digestSha3_512}:${envelope.digestSha512}`, 'utf8');

    const expectedHmac = Buffer.from(
      createHmac('sha512', keys.hmacKey).update(signingInput).digest('hex'),
      'hex',
    );
    const providedHmac = Buffer.from(envelope.hmacSha512, 'hex');
    const classicalValid =
      expectedHmac.length === providedHmac.length && timingSafeEqual(expectedHmac, providedHmac);

    const sigBytes = new Uint8Array(Buffer.from(envelope.mlDsa65Signature, 'base64'));
    const pubBytes = new Uint8Array(Buffer.from(envelope.mlDsa65PublicKey, 'base64'));
    const postQuantumValid = ml_dsa65.verify(sigBytes, new Uint8Array(signingInput), pubBytes);

    return {
      valid: digestMatch && classicalValid && postQuantumValid,
      digestMatch,
      classicalValid,
      postQuantumValid,
    };
  } catch {
    return { valid: false, digestMatch: false, classicalValid: false, postQuantumValid: false };
  }
}
