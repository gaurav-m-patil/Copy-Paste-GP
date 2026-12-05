import test from 'node:test';
import assert from 'node:assert/strict';

import {
  initAesKey,
  generateEcdhKeyPair,
  exportEcdhPublicKey,
  deriveSharedAesKey,
  encryptJson,
  decryptJson,
  encryptBytes,
  decryptBytes,
  computeSha256
} from '../js/crypto/e2ee.js';

import {
  FRAME_HANDSHAKE,
  FRAME_ENC_JSON,
  FRAME_ENC_CHUNK,
  encodeHandshakeFrame,
  packEncryptedFrame,
  packFileChunkPlaintext,
  unpackFileChunkPlaintext,
  parseIncomingFrame
} from '../js/net/binaryProtocol.js';

import {
  parseSafeHttpUrl,
  classifyContent,
  prettifyJson
} from '../js/utils/contentClassifier.js';

import { crc32, buildZipBlob } from '../js/utils/zipBuilder.js';

test('E2EE: AES-256-GCM key generation, import, and JSON round-trip', async () => {
  const { key: keyA, rawKeyB64 } = await initAesKey();
  const { key: keyB } = await initAesKey(rawKeyB64);

  const payload = { type: 'text', content: 'Hello Secret 🔐', burnAfterCopy: true };
  const { iv, ciphertext } = await encryptJson(keyA, payload);
  const decrypted = await decryptJson(keyB, iv, ciphertext);

  assert.deepEqual(decrypted, payload);

  // Wrong key must fail
  const { key: wrongKey } = await initAesKey();
  await assert.rejects(() => decryptJson(wrongKey, iv, ciphertext));
});

test('E2EE: ECDH P-256 + HKDF-SHA-256 PIN-authenticated key exchange', async () => {
  const alice = await generateEcdhKeyPair();
  const bob = await generateEcdhKeyPair();

  const alicePub = await exportEcdhPublicKey(alice.publicKey);
  const bobPub = await exportEcdhPublicKey(bob.publicKey);

  const pin = '482910';
  const aliceAes = await deriveSharedAesKey(alice.privateKey, bobPub, pin);
  const bobAes = await deriveSharedAesKey(bob.privateKey, alicePub, pin);

  const { iv, ciphertext } = await encryptJson(aliceAes, { msg: 'PIN works!' });
  const result = await decryptJson(bobAes, iv, ciphertext);
  assert.equal(result.msg, 'PIN works!');

  // Mismatched PIN salt must fail decryption
  const eveAes = await deriveSharedAesKey(bob.privateKey, alicePub, '999999');
  await assert.rejects(() => decryptJson(eveAes, iv, ciphertext));
});

test('E2EE: SHA-256 digest matches known vector', async () => {
  const bytes = new TextEncoder().encode('abc');
  const hash = await computeSha256(bytes);
  assert.equal(hash, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('BinaryProtocol: handshake and encrypted chunk framing round-trip', async () => {
  const hs = encodeHandshakeFrame({ kind: 'ecdh-hello', pubKey: 'xyz' });
  const parsedHs = parseIncomingFrame(hs);
  assert.equal(parsedHs.type, FRAME_HANDSHAKE);
  assert.equal(parsedHs.handshake.pubKey, 'xyz');

  const { key } = await initAesKey();
  const chunkPlain = packFileChunkPlaintext('file-123', new Uint8Array([10, 20, 30, 40]));
  const { iv, ciphertext } = await encryptBytes(key, chunkPlain);
  const wireFrame = packEncryptedFrame(FRAME_ENC_CHUNK, iv, ciphertext);

  const parsedChunkFrame = parseIncomingFrame(wireFrame);
  assert.equal(parsedChunkFrame.type, FRAME_ENC_CHUNK);

  const decryptedPlain = await decryptBytes(key, parsedChunkFrame.iv, parsedChunkFrame.ciphertext);
  const unpacked = unpackFileChunkPlaintext(decryptedPlain);
  assert.equal(unpacked.fileId, 'file-123');
  assert.deepEqual(Array.from(unpacked.chunkBytes), [10, 20, 30, 40]);
});

test('BinaryProtocol: handles 0-byte empty file chunk', () => {
  const packed = packFileChunkPlaintext('empty-file', new Uint8Array(0));
  const unpacked = unpackFileChunkPlaintext(packed);
  assert.equal(unpacked.fileId, 'empty-file');
  assert.equal(unpacked.chunkBytes.length, 0);
});

test('ContentClassifier: classifies types and blocks unsafe URLs', () => {
  assert.equal(classifyContent('').kind, 'empty');
  assert.equal(classifyContent('{"a":1}').kind, 'json');
  assert.equal(classifyContent('https://github.com/gaurav-m-patil').kind, 'url');
  assert.equal(classifyContent('const x = 42;').kind, 'code');
  assert.equal(classifyContent('# Heading\n- item').kind, 'markdown');
  assert.equal(classifyContent('hello world').kind, 'text');

  // Security: javascript: and data: URLs must be rejected
  assert.equal(parseSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(parseSafeHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(classifyContent('javascript:alert(1)').kind, 'text');

  assert.equal(prettifyJson('{"a":1}'), '{\n  "a": 1\n}');
});

test('ZipBuilder: CRC32 known vector and valid ZIP archive structure', async () => {
  const check = crc32(new TextEncoder().encode('123456789'));
  assert.equal(check, 0xcbf43926);

  const zipBlob = buildZipBlob([
    { path: 'folder/hello.txt', data: new TextEncoder().encode('world') },
    { path: 'root.txt', data: new TextEncoder().encode('123') }
  ]);
  const buf = new Uint8Array(await zipBlob.arrayBuffer());
  // Local file header signature PK\x03\x04
  assert.equal(buf[0], 0x50);
  assert.equal(buf[1], 0x4b);
  assert.equal(buf[2], 0x03);
  assert.equal(buf[3], 0x04);
  assert.ok(buf.length > 60);
});
