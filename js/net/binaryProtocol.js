/**
 * Compact Binary Frame Protocol for WebRTC DataChannels
 * Eliminates JSON-array serialization overhead on file chunks.
 *
 * Frame layout:
 * - Handshake (unencrypted ECDH public key):
 *   [1 byte: 0x00][UTF-8 JSON]
 * - Encrypted JSON control/clipboard/snap/voice message:
 *   [1 byte: 0x01][12 bytes IV][AES-GCM ciphertext]
 * - Encrypted Binary File Chunk:
 *   [1 byte: 0x02][12 bytes IV][AES-GCM ciphertext of: [2 bytes fileIdLen][fileId UTF-8][chunk bytes]]
 */

export const FRAME_HANDSHAKE = 0x00;
export const FRAME_ENC_JSON = 0x01;
export const FRAME_ENC_CHUNK = 0x02;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Build an unencrypted handshake frame.
 * @param {object} payload
 * @returns {Uint8Array}
 */
export function encodeHandshakeFrame(payload) {
  const jsonBytes = textEncoder.encode(JSON.stringify(payload));
  const frame = new Uint8Array(1 + jsonBytes.length);
  frame[0] = FRAME_HANDSHAKE;
  frame.set(jsonBytes, 1);
  return frame;
}

/**
 * Build an encrypted frame (JSON or Binary Chunk).
 * @param {number} frameType
 * @param {Uint8Array} iv
 * @param {Uint8Array} ciphertext
 * @returns {Uint8Array}
 */
export function packEncryptedFrame(frameType, iv, ciphertext) {
  const frame = new Uint8Array(1 + 12 + ciphertext.length);
  frame[0] = frameType;
  frame.set(iv, 1);
  frame.set(ciphertext, 13);
  return frame;
}

/**
 * Pack fileId + raw chunk bytes into a single binary buffer before encryption.
 * @param {string} fileId
 * @param {Uint8Array} chunkBytes
 * @returns {Uint8Array}
 */
export function packFileChunkPlaintext(fileId, chunkBytes) {
  const idBytes = textEncoder.encode(fileId);
  if (idBytes.length > 65535) {
    throw new Error('fileId too long');
  }
  const buf = new Uint8Array(2 + idBytes.length + chunkBytes.length);
  buf[0] = (idBytes.length >> 8) & 0xff;
  buf[1] = idBytes.length & 0xff;
  buf.set(idBytes, 2);
  buf.set(chunkBytes, 2 + idBytes.length);
  return buf;
}

/**
 * Unpack decrypted file chunk plaintext into { fileId, chunkBytes }.
 * @param {Uint8Array} plainBytes
 * @returns {{ fileId: string, chunkBytes: Uint8Array }}
 */
export function unpackFileChunkPlaintext(plainBytes) {
  const idLen = (plainBytes[0] << 8) | plainBytes[1];
  const fileId = textDecoder.decode(plainBytes.subarray(2, 2 + idLen));
  const chunkBytes = plainBytes.subarray(2 + idLen);
  return { fileId, chunkBytes };
}

/**
 * Parse an incoming DataChannel binary frame.
 * @param {ArrayBuffer|Uint8Array} rawData
 * @returns {{ type: number, handshake?: any, iv?: Uint8Array, ciphertext?: Uint8Array }}
 */
export function parseIncomingFrame(rawData) {
  const bytes = rawData instanceof Uint8Array ? rawData : new Uint8Array(rawData);
  if (bytes.length < 2) {
    throw new Error('Frame too short');
  }
  const type = bytes[0];

  if (type === FRAME_HANDSHAKE) {
    const handshake = JSON.parse(textDecoder.decode(bytes.subarray(1)));
    return { type, handshake };
  }

  if (type === FRAME_ENC_JSON || type === FRAME_ENC_CHUNK) {
    if (bytes.length < 14) {
      throw new Error('Encrypted frame truncated');
    }
    const iv = bytes.subarray(1, 13);
    const ciphertext = bytes.subarray(13);
    return { type, iv, ciphertext };
  }

  throw new Error(`Unknown frame type: ${type}`);
}
