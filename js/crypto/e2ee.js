/**
 * Zero-Knowledge End-to-End Encryption Module (WebCrypto)
 * Supports:
 * 1. URL-hash AES-256-GCM shared key (QR / Invite link)
 * 2. Ephemeral ECDH (P-256) + HKDF-SHA-256 key agreement (6-digit PIN pairing)
 * 3. Direct binary ArrayBuffer encryption/decryption (zero JSON array bloat)
 * 4. SHA-256 file integrity checksums
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Convert ArrayBuffer or Uint8Array to URL-safe Base64.
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {string}
 */
export function toBase64Url(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Convert URL-safe or standard Base64 to Uint8Array.
 * @param {string} b64
 * @returns {Uint8Array}
 */
export function fromBase64Url(b64) {
  const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Generate or import an AES-256-GCM key.
 * @param {string|null} existingKeyB64
 * @returns {Promise<{ key: CryptoKey, rawKeyB64: string }>}
 */
export async function initAesKey(existingKeyB64 = null) {
  if (existingKeyB64) {
    const raw = fromBase64Url(existingKeyB64);
    if (raw.byteLength !== 32) {
      throw new Error('Invalid AES-256 key length');
    }
    const key = await crypto.subtle.importKey(
      'raw',
      raw,
      { name: 'AES-GCM' },
      true,
      ['encrypt', 'decrypt']
    );
    return { key, rawKeyB64: toBase64Url(raw) };
  }

  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const exported = await crypto.subtle.exportKey('raw', key);
  return { key, rawKeyB64: toBase64Url(exported) };
}

/**
 * Generate an ephemeral ECDH P-256 keypair for PIN-based key agreement.
 * @returns {Promise<CryptoKeyPair>}
 */
export async function generateEcdhKeyPair() {
  return crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
}

/**
 * Export an ECDH public key to Base64URL (SPKI).
 * @param {CryptoKey} publicKey
 * @returns {Promise<string>}
 */
export async function exportEcdhPublicKey(publicKey) {
  const spki = await crypto.subtle.exportKey('spki', publicKey);
  return toBase64Url(spki);
}

/**
 * Derive a shared AES-256-GCM key from local ECDH private key, remote public key, and room PIN salt.
 * @param {CryptoKey} privateKey
 * @param {string} remotePubB64
 * @param {string} roomSalt
 * @returns {Promise<CryptoKey>}
 */
export async function deriveSharedAesKey(privateKey, remotePubB64, roomSalt) {
  const remoteBytes = fromBase64Url(remotePubB64);
  const remoteKey = await crypto.subtle.importKey(
    'spki',
    remoteBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: remoteKey },
    privateKey,
    256
  );

  const hkdfKey = await crypto.subtle.importKey(
    'raw',
    sharedBits,
    { name: 'HKDF' },
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: textEncoder.encode(`copypaste-ultra:${roomSalt}`),
      info: textEncoder.encode('p2p-session-aes-256-gcm')
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypt raw bytes with AES-256-GCM.
 * Returns { iv: Uint8Array(12), ciphertext: Uint8Array }.
 * @param {CryptoKey} key
 * @param {Uint8Array|ArrayBuffer} plaintextBytes
 * @returns {Promise<{ iv: Uint8Array, ciphertext: Uint8Array }>}
 */
export async function encryptBytes(key, plaintextBytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const input = plaintextBytes instanceof Uint8Array ? plaintextBytes : new Uint8Array(plaintextBytes);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    input
  );
  return { iv, ciphertext: new Uint8Array(cipherBuffer) };
}

/**
 * Decrypt raw bytes with AES-256-GCM.
 * @param {CryptoKey} key
 * @param {Uint8Array} iv
 * @param {Uint8Array|ArrayBuffer} ciphertext
 * @returns {Promise<Uint8Array>}
 */
export async function decryptBytes(key, iv, ciphertext) {
  const cipherInput = ciphertext instanceof Uint8Array ? ciphertext : new Uint8Array(ciphertext);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    cipherInput
  );
  return new Uint8Array(plainBuffer);
}

/**
 * Encrypt a JSON-serializable object into UTF-8 bytes + AES-256-GCM.
 * @param {CryptoKey} key
 * @param {unknown} obj
 * @returns {Promise<{ iv: Uint8Array, ciphertext: Uint8Array }>}
 */
export async function encryptJson(key, obj) {
  const bytes = textEncoder.encode(JSON.stringify(obj));
  return encryptBytes(key, bytes);
}

/**
 * Decrypt AES-256-GCM bytes back into a parsed JSON object.
 * @param {CryptoKey} key
 * @param {Uint8Array} iv
 * @param {Uint8Array|ArrayBuffer} ciphertext
 * @returns {Promise<any>}
 */
export async function decryptJson(key, iv, ciphertext) {
  const plainBytes = await decryptBytes(key, iv, ciphertext);
  return JSON.parse(textDecoder.decode(plainBytes));
}

/**
 * Compute SHA-256 hex digest of an ArrayBuffer or Uint8Array.
 * @param {ArrayBuffer|Uint8Array} data
 * @returns {Promise<string>}
 */
export async function computeSha256(data) {
  const input = data instanceof Uint8Array ? data : new Uint8Array(data);
  const hashBuffer = await crypto.subtle.digest('SHA-256', input);
  const hashArray = new Uint8Array(hashBuffer);
  let hex = '';
  for (let i = 0; i < hashArray.length; i++) {
    hex += hashArray[i].toString(16).padStart(2, '0');
  }
  return hex;
}
