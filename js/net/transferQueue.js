/**
 * Sequential Transfer Queue & File Stream Manager
 * - Prevents concurrent folder uploads from clobbering UI or flooding DataChannels
 * - Uses 64KB binary chunks with backpressure
 * - Computes & verifies SHA-256 checksums
 * - Supports Cancel, Download Individual, and Download All as .zip
 */

import { computeSha256 } from '../crypto/e2ee.js';
import { buildZipBlob } from '../utils/zipBuilder.js';

const CHUNK_SIZE = 64 * 1024; // 64 KB

export class TransferQueue {
  /**
   * @param {object} opts
   * @param {import('./mesh.js').PeerMesh} opts.mesh
   * @param {(items: Array<any>) => void} opts.onUpdate
   * @param {(entry: { content: string, type: 'file', size: number }) => void} opts.onVaultSave
   * @param {(msg: string, variant?: string) => void} opts.onNotify
   */
  constructor({ mesh, onUpdate, onVaultSave, onNotify }) {
    this.mesh = mesh;
    this.onUpdate = onUpdate;
    this.onVaultSave = onVaultSave;
    this.onNotify = onNotify;

    /** @type {Array<any>} */
    this.items = [];
    this.sendQueue = [];
    this.isSending = false;
    this.incomingMap = new Map();
    this.objectUrls = [];
  }

  /**
   * Enqueue a File (optionally with folder relativePath) to send.
   * @param {File} file
   * @param {string} relativePath
   */
  enqueueSend(file, relativePath = '') {
    const fileId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const filePath = relativePath ? `${relativePath}/${file.name}` : file.name;

    const record = {
      fileId,
      direction: 'sent',
      name: file.name,
      path: filePath,
      size: file.size,
      mime: file.type || 'application/octet-stream',
      status: 'queued',
      progress: 0,
      speedKbps: 0,
      verified: true,
      hash: '',
      blob: file,
      url: null,
      cancelled: false
    };

    this.items.unshift(record);
    this.sendQueue.push({ record, file });
    this.onUpdate(this.items);
    this.processQueue();
  }

  async processQueue() {
    if (this.isSending || this.sendQueue.length === 0) return;
    this.isSending = true;

    while (this.sendQueue.length > 0) {
      const { record, file } = this.sendQueue.shift();
      if (record.cancelled) continue;
      await this.sendSingleFile(record, file);
    }

    this.isSending = false;
  }

  async sendSingleFile(record, file) {
    try {
      record.status = 'hashing';
      this.onUpdate(this.items);

      const fullBuffer = await file.arrayBuffer();
      if (record.cancelled) return;

      const sha256 = await computeSha256(fullBuffer);
      record.hash = sha256;
      record.status = 'sending';
      this.onUpdate(this.items);

      await this.mesh.broadcastJson({
        type: 'file-start',
        fileId: record.fileId,
        fileName: record.name,
        filePath: record.path,
        fileSize: record.size,
        fileType: record.mime,
        hash: sha256
      });

      const bytes = new Uint8Array(fullBuffer);
      const startTime = Date.now();
      let offset = 0;

      // Handle 0-byte empty files cleanly
      if (bytes.length === 0) {
        await this.mesh.broadcastFileChunk(record.fileId, new Uint8Array(0));
      } else {
        while (offset < bytes.length) {
          if (record.cancelled) {
            await this.mesh.broadcastJson({ type: 'file-cancel', fileId: record.fileId });
            record.status = 'cancelled';
            this.onUpdate(this.items);
            return;
          }

          const end = Math.min(offset + CHUNK_SIZE, bytes.length);
          const slice = bytes.subarray(offset, end);
          await this.mesh.broadcastFileChunk(record.fileId, slice);

          offset = end;
          const elapsed = Math.max(0.05, (Date.now() - startTime) / 1000);
          record.progress = Math.round((offset / bytes.length) * 100);
          record.speedKbps = Math.round((offset / 1024) / elapsed);
          this.onUpdate(this.items);
        }
      }

      record.progress = 100;
      record.status = 'done';
      record.url = URL.createObjectURL(file);
      this.objectUrls.push(record.url);
      this.onUpdate(this.items);
      this.onVaultSave({ content: record.path, type: 'file', size: record.size });
      this.onNotify(`📤 Sent ${record.path}`, 'success');
    } catch (err) {
      console.error('Send file error:', err);
      record.status = 'error';
      this.onUpdate(this.items);
      this.onNotify(`Failed to send ${record.name}`, 'error');
    }
  }

  /**
   * Handle incoming file-start metadata message.
   * @param {any} msg
   */
  handleIncomingStart(msg) {
    const record = {
      fileId: msg.fileId,
      direction: 'received',
      name: msg.fileName,
      path: msg.filePath || msg.fileName,
      size: msg.fileSize || 0,
      mime: msg.fileType || 'application/octet-stream',
      expectedHash: msg.hash || '',
      status: 'receiving',
      progress: 0,
      speedKbps: 0,
      verified: false,
      hash: '',
      chunks: [],
      receivedSize: 0,
      startTime: Date.now(),
      blob: null,
      url: null,
      cancelled: false
    };

    this.incomingMap.set(msg.fileId, record);
    this.items.unshift(record);
    this.onUpdate(this.items);
  }

  /**
   * Handle incoming binary chunk.
   * @param {string} fileId
   * @param {Uint8Array} chunkBytes
   */
  async handleIncomingChunk(fileId, chunkBytes) {
    const record = this.incomingMap.get(fileId);
    if (!record || record.cancelled) return;

    record.chunks.push(chunkBytes);
    record.receivedSize += chunkBytes.byteLength;

    const elapsed = Math.max(0.05, (Date.now() - record.startTime) / 1000);
    record.progress = record.size > 0 ? Math.min(100, Math.round((record.receivedSize / record.size) * 100)) : 100;
    record.speedKbps = Math.round((record.receivedSize / 1024) / elapsed);
    this.onUpdate(this.items);

    if (record.receivedSize >= record.size) {
      const merged = new Uint8Array(record.receivedSize);
      let pos = 0;
      for (const c of record.chunks) {
        merged.set(c, pos);
        pos += c.byteLength;
      }
      record.chunks = []; // Free chunk array immediately

      const actualHash = await computeSha256(merged);
      record.hash = actualHash;
      record.verified = !record.expectedHash || record.expectedHash === actualHash;
      record.blob = new Blob([merged], { type: record.mime });
      record.url = URL.createObjectURL(record.blob);
      this.objectUrls.push(record.url);
      record.status = 'done';
      record.progress = 100;

      this.incomingMap.delete(fileId);
      this.onUpdate(this.items);
      this.onVaultSave({ content: record.path, type: 'file', size: record.size });
      this.onNotify(`📥 Received ${record.name}${record.verified ? ' (SHA-256 ✓)' : ' (Hash mismatch!)'}`, record.verified ? 'success' : 'warn');
    }
  }

  handleIncomingCancel(fileId) {
    const record = this.incomingMap.get(fileId);
    if (record) {
      record.cancelled = true;
      record.status = 'cancelled';
      record.chunks = [];
      this.incomingMap.delete(fileId);
      this.onUpdate(this.items);
    }
  }

  cancelItem(fileId) {
    const record = this.items.find((i) => i.fileId === fileId);
    if (record) {
      record.cancelled = true;
      record.status = 'cancelled';
      this.onUpdate(this.items);
    }
  }

  /**
   * Build a ZIP archive of all completed received files (preserving folder paths).
   * @returns {Promise<Blob|null>}
   */
  async buildReceivedZip() {
    const received = this.items.filter((i) => i.direction === 'received' && i.status === 'done' && i.blob);
    if (received.length === 0) return null;

    const entries = [];
    for (const item of received) {
      const buf = await item.blob.arrayBuffer();
      entries.push({ path: item.path, data: new Uint8Array(buf) });
    }
    return buildZipBlob(entries);
  }

  clearAll() {
    for (const url of this.objectUrls) {
      URL.revokeObjectURL(url);
    }
    this.objectUrls = [];
    this.items = [];
    this.sendQueue = [];
    this.incomingMap.clear();
    this.onUpdate(this.items);
  }
}
