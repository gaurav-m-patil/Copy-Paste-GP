/**
 * WebRTC Peer Mesh & E2EE Transport Layer
 * Fixes:
 * - ECDH P-256 + HKDF-SHA-256 key exchange on PIN connect (solves PIN decryption failure)
 * - URL-hash AES-256-GCM key support for QR / Invite links
 * - True multi-device mesh relay with msgId deduplication
 * - Binary frame transport with WebRTC bufferedAmount backpressure
 * - Configurable STUN/TURN & custom PeerJS signaling server
 */

import {
  initAesKey,
  generateEcdhKeyPair,
  exportEcdhPublicKey,
  deriveSharedAesKey,
  encryptJson,
  decryptJson,
  encryptBytes,
  decryptBytes
} from '../crypto/e2ee.js';
import {
  FRAME_HANDSHAKE,
  FRAME_ENC_JSON,
  FRAME_ENC_CHUNK,
  encodeHandshakeFrame,
  packEncryptedFrame,
  packFileChunkPlaintext,
  unpackFileChunkPlaintext,
  parseIncomingFrame
} from './binaryProtocol.js';

const MAX_BUFFERED_AMOUNT = 512 * 1024; // 512 KB backpressure ceiling
const SEEN_MSG_LIMIT = 500;

export class PeerMesh {
  /**
   * @param {object} callbacks
   * @param {(state: any) => void} callbacks.onStateChange
   * @param {(msg: any, fromPeerId: string) => void} callbacks.onMessage
   * @param {(fileId: string, chunkBytes: Uint8Array) => void} callbacks.onFileChunk
   * @param {(msg: string, variant?: string) => void} callbacks.onNotify
   */
  constructor({ onStateChange, onMessage, onFileChunk, onNotify }) {
    this.onStateChange = onStateChange;
    this.onMessage = onMessage;
    this.onFileChunk = onFileChunk;
    this.onNotify = onNotify;

    this.peer = null;
    this.myShortId = null;
    this.deviceName = 'Device';
    this.roomAesKey = null;
    this.rawRoomKeyB64 = null;

    /** @type {Map<string, { conn: any, aesKey: CryptoKey|null, ecdhPair: CryptoKeyPair|null, name: string, ready: boolean, roomSalt: string }>} */
    this.peers = new Map();
    this.seenMsgIds = new Set();
    this.seenQueue = [];
  }

  /**
   * Initialize crypto and PeerJS instance.
   * @param {object} opts
   * @param {string|null} opts.existingKeyB64
   * @param {string|null} opts.customShortId
   * @param {string} opts.deviceName
   * @param {{ turnUrl?: string, turnUser?: string, turnPass?: string, peerHost?: string, peerPort?: string }} opts.netSettings
   */
  async start({ existingKeyB64 = null, customShortId = null, deviceName = 'Device', netSettings = {} }) {
    this.deviceName = deviceName;
    const { key, rawKeyB64 } = await initAesKey(existingKeyB64);
    this.roomAesKey = key;
    this.rawRoomKeyB64 = rawKeyB64;

    this.myShortId = customShortId || Math.floor(100000 + Math.random() * 900000).toString();
    const peerId = `copypaste-gp-${this.myShortId}`;

    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' }
    ];

    if (netSettings.turnUrl && netSettings.turnUrl.trim()) {
      const turnEntry = { urls: netSettings.turnUrl.trim() };
      if (netSettings.turnUser) turnEntry.username = netSettings.turnUser.trim();
      if (netSettings.turnPass) turnEntry.credential = netSettings.turnPass.trim();
      iceServers.push(turnEntry);
    }

    const peerOptions = {
      config: { iceServers }
    };

    if (netSettings.peerHost && netSettings.peerHost.trim()) {
      peerOptions.host = netSettings.peerHost.trim();
      if (netSettings.peerPort) peerOptions.port = Number(netSettings.peerPort);
      peerOptions.secure = true;
    }

    if (this.peer) {
      this.peer.destroy();
    }

    // eslint-disable-next-line no-undef
    this.peer = new Peer(peerId, peerOptions);

    this.peer.on('open', () => {
      this.emitState('ready');
    });

    this.peer.on('connection', (conn) => {
      this.attachConnection(conn, false, this.myShortId);
    });

    this.peer.on('error', (err) => {
      const msg = err.type === 'unavailable-id'
        ? 'Room code already in use; trying another...'
        : err.type === 'peer-unavailable'
          ? 'Partner device not found or offline'
          : `Network notice: ${err.type || 'Connection error'}`;
      this.onNotify(msg, 'warn');
      if (err.type === 'unavailable-id') {
        this.myShortId = Math.floor(100000 + Math.random() * 900000).toString();
        this.start({ existingKeyB64, customShortId: this.myShortId, deviceName, netSettings });
      }
    });
  }

  /**
   * Connect to a remote 6-digit PIN or Space ID.
   * @param {string} targetCode
   * @param {boolean} hasSharedUrlKey
   */
  connectToCode(targetCode, hasSharedUrlKey = false) {
    if (!this.peer || !this.peer.open) {
      this.onNotify('Signaling not ready yet, please wait...', 'warn');
      return;
    }
    const clean = targetCode.trim();
    if (!/^[a-zA-Z0-9_-]{4,24}$/.test(clean)) {
      this.onNotify('Enter a valid 6-digit PIN or Space ID', 'warn');
      return;
    }
    if (clean === this.myShortId) {
      this.onNotify('Cannot connect a device to its own code', 'warn');
      return;
    }

    const targetPeerId = `copypaste-gp-${clean}`;
    if (this.peers.has(targetPeerId)) {
      this.onNotify('Already connected to this device', 'info');
      return;
    }

    this.emitState('connecting');
    const conn = this.peer.connect(targetPeerId, { reliable: true, serialization: 'raw' });
    this.attachConnection(conn, true, clean, hasSharedUrlKey);
  }

  /**
   * Attach lifecycle handlers and initiate E2EE handshake.
   */
  async attachConnection(conn, isInitiator, roomSalt, hasSharedUrlKey = false) {
    const ecdhPair = await generateEcdhKeyPair();
    const peerEntry = {
      conn,
      aesKey: hasSharedUrlKey ? this.roomAesKey : null,
      ecdhPair,
      name: conn.peer.replace('copypaste-gp-', ''),
      ready: false,
      roomSalt
    };

    this.peers.set(conn.peer, peerEntry);

    conn.on('open', async () => {
      const pubB64 = await exportEcdhPublicKey(ecdhPair.publicKey);
      const handshakePayload = {
        kind: 'ecdh-hello',
        pubKey: pubB64,
        deviceName: this.deviceName,
        hasUrlKey: Boolean(hasSharedUrlKey)
      };
      conn.send(encodeHandshakeFrame(handshakePayload));

      if (hasSharedUrlKey) {
        peerEntry.aesKey = this.roomAesKey;
        peerEntry.ready = true;
        this.emitState('connected');
      }
    });

    conn.on('data', async (rawData) => {
      try {
        const buffer = rawData instanceof Blob ? await rawData.arrayBuffer() : rawData;
        const frame = parseIncomingFrame(buffer);

        if (frame.type === FRAME_HANDSHAKE) {
          await this.handleHandshake(conn.peer, peerEntry, frame.handshake);
          return;
        }

        const key = peerEntry.aesKey || this.roomAesKey;
        if (!key) {
          this.onNotify('Waiting for E2EE key exchange...', 'warn');
          return;
        }

        if (frame.type === FRAME_ENC_JSON) {
          const msg = await decryptJson(key, frame.iv, frame.ciphertext);
          if (msg.msgId && this.isDuplicate(msg.msgId)) return;

          // Mesh gossip: relay to other connected peers (excluding sender)
          if (msg.relay !== false && this.peers.size > 1) {
            this.relayJson(msg, conn.peer);
          }

          if (msg.type === 'peer-list') {
            this.handlePeerListGossip(msg.peers);
            return;
          }

          this.onMessage(msg, conn.peer);
          return;
        }

        if (frame.type === FRAME_ENC_CHUNK) {
          const plainBytes = await decryptBytes(key, frame.iv, frame.ciphertext);
          const { fileId, chunkBytes } = unpackFileChunkPlaintext(plainBytes);
          this.onFileChunk(fileId, chunkBytes);
          // Relay binary chunks to other peers in mesh rooms
          if (this.peers.size > 1) {
            this.relayBinaryChunk(fileId, chunkBytes, conn.peer);
          }
        }
      } catch (err) {
        console.error('Frame processing error:', err);
      }
    });

    conn.on('close', () => {
      this.peers.delete(conn.peer);
      this.emitState(this.peers.size > 0 ? 'connected' : 'ready');
      this.onNotify(`${peerEntry.name} disconnected`, 'info');
    });

    conn.on('error', (err) => {
      console.error('DataChannel error:', err);
      this.onNotify(`Connection issue with ${peerEntry.name}`, 'warn');
    });
  }

  async handleHandshake(peerId, peerEntry, handshake) {
    if (handshake.kind !== 'ecdh-hello') return;

    if (handshake.deviceName) {
      peerEntry.name = handshake.deviceName;
    }

    // If partner joined with our URL #key=, both sides already share this.roomAesKey.
    // Otherwise (PIN pairing), derive a shared AES-256 key via ECDH + HKDF.
    if (handshake.hasUrlKey) {
      peerEntry.aesKey = this.roomAesKey;
    } else if (!peerEntry.aesKey) {
      peerEntry.aesKey = await deriveSharedAesKey(
        peerEntry.ecdhPair.privateKey,
        handshake.pubKey,
        peerEntry.roomSalt
      );
    }

    peerEntry.ready = true;
    this.emitState('connected');
    this.onNotify(`🔒 E2EE paired with ${peerEntry.name}`, 'success');

    // Share peer list for multi-device mesh discovery
    if (this.peers.size > 1) {
      const peerIds = Array.from(this.peers.keys()).map((id) => id.replace('copypaste-gp-', ''));
      this.sendJsonToPeer(peerId, { type: 'peer-list', peers: peerIds, relay: false });
    }
  }

  handlePeerListGossip(peerCodes) {
    if (!Array.isArray(peerCodes)) return;
    for (const code of peerCodes) {
      if (code !== this.myShortId && !this.peers.has(`copypaste-gp-${code}`)) {
        // Connect if our shortId is lexicographically smaller to avoid duplicate simultaneous dials
        if (this.myShortId < code) {
          this.connectToCode(code, false);
        }
      }
    }
  }

  isDuplicate(msgId) {
    if (this.seenMsgIds.has(msgId)) return true;
    this.seenMsgIds.add(msgId);
    this.seenQueue.push(msgId);
    if (this.seenQueue.length > SEEN_MSG_LIMIT) {
      const oldest = this.seenQueue.shift();
      this.seenMsgIds.delete(oldest);
    }
    return false;
  }

  async sendJsonToPeer(peerId, payload) {
    const entry = this.peers.get(peerId);
    if (!entry || !entry.ready || !entry.conn.open) return;
    const key = entry.aesKey || this.roomAesKey;
    const { iv, ciphertext } = await encryptJson(key, payload);
    entry.conn.send(packEncryptedFrame(FRAME_ENC_JSON, iv, ciphertext));
  }

  async broadcastJson(payload) {
    const msgId = `${this.myShortId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const fullPayload = { ...payload, msgId };
    this.isDuplicate(msgId);

    const promises = [];
    for (const [peerId, entry] of this.peers.entries()) {
      if (entry.ready && entry.conn.open) {
        promises.push(this.sendJsonToPeer(peerId, fullPayload));
      }
    }
    await Promise.all(promises);
  }

  async relayJson(msg, excludePeerId) {
    for (const [peerId, entry] of this.peers.entries()) {
      if (peerId !== excludePeerId && entry.ready && entry.conn.open) {
        await this.sendJsonToPeer(peerId, msg);
      }
    }
  }

  /**
   * Broadcast a binary file chunk with WebRTC bufferedAmount backpressure.
   * @param {string} fileId
   * @param {Uint8Array} chunkBytes
   */
  async broadcastFileChunk(fileId, chunkBytes) {
    const plainChunk = packFileChunkPlaintext(fileId, chunkBytes);
    for (const [, entry] of this.peers.entries()) {
      if (!entry.ready || !entry.conn.open) continue;
      await this.waitForChannelDrain(entry.conn);
      const key = entry.aesKey || this.roomAesKey;
      const { iv, ciphertext } = await encryptBytes(key, plainChunk);
      entry.conn.send(packEncryptedFrame(FRAME_ENC_CHUNK, iv, ciphertext));
    }
  }

  async relayBinaryChunk(fileId, chunkBytes, excludePeerId) {
    const plainChunk = packFileChunkPlaintext(fileId, chunkBytes);
    for (const [peerId, entry] of this.peers.entries()) {
      if (peerId === excludePeerId || !entry.ready || !entry.conn.open) continue;
      await this.waitForChannelDrain(entry.conn);
      const key = entry.aesKey || this.roomAesKey;
      const { iv, ciphertext } = await encryptBytes(key, plainChunk);
      entry.conn.send(packEncryptedFrame(FRAME_ENC_CHUNK, iv, ciphertext));
    }
  }

  waitForChannelDrain(conn) {
    const dc = conn.dataChannel;
    if (!dc || dc.bufferedAmount <= MAX_BUFFERED_AMOUNT) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const check = () => {
        if (!conn.open || dc.bufferedAmount <= MAX_BUFFERED_AMOUNT / 2) {
          resolve();
        } else {
          setTimeout(check, 20);
        }
      };
      setTimeout(check, 20);
    });
  }

  /**
   * Query WebRTC connection diagnostics (Direct P2P vs Relayed TURN + RTT).
   * @returns {Promise<{ mode: string, rttMs: number|null }>}
   */
  async getDiagnostics() {
    for (const [, entry] of this.peers.entries()) {
      const pc = entry.conn?.peerConnection;
      if (!pc || typeof pc.getStats !== 'function') continue;
      try {
        const stats = await pc.getStats();
        let activePair = null;
        const candidates = new Map();
        stats.forEach((report) => {
          if (report.type === 'remote-candidate' || report.type === 'local-candidate') {
            candidates.set(report.id, report);
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            activePair = report;
          }
        });
        if (activePair) {
          const local = candidates.get(activePair.localCandidateId);
          const remote = candidates.get(activePair.remoteCandidateId);
          const isRelayed = local?.candidateType === 'relay' || remote?.candidateType === 'relay';
          const rttMs = activePair.currentRoundTripTime != null
            ? Math.round(activePair.currentRoundTripTime * 1000)
            : null;
          return { mode: isRelayed ? 'Relayed (TURN)' : 'Direct P2P', rttMs };
        }
      } catch {
        // Ignore stats error
      }
    }
    return { mode: 'WebRTC', rttMs: null };
  }

  disconnectAll() {
    for (const [, entry] of this.peers.entries()) {
      entry.conn.close();
    }
    this.peers.clear();
    this.emitState('ready');
  }

  emitState(status) {
    const peerList = Array.from(this.peers.entries())
      .filter(([, e]) => e.ready)
      .map(([id, e]) => ({ id, shortId: id.replace('copypaste-gp-', ''), name: e.name }));
    this.onStateChange({
      status,
      myShortId: this.myShortId,
      rawRoomKeyB64: this.rawRoomKeyB64,
      peers: peerList
    });
  }
}
