# CopyPaste Ultra P2P 📋

> **Zero-Knowledge Encrypted Universal Device Bridge** — Share text, screenshots, folders, voice notes, and hardware snapshots directly browser-to-browser across any network.
> **100% Free • Hosted on GitHub Pages • Zero Server Storage • No Sign-Up Required**

---

## ✨ Enterprise Architecture & Features

1. **Dual-Mode Zero-Knowledge E2EE**:
   - **6-Digit PIN Pairing**: Automatic **ECDH (P-256) + HKDF-SHA-256** key exchange over WebRTC establishes a fresh AES-256-GCM session key.
   - **QR Code & Invite Link**: Embeds an ephemeral 256-bit AES-GCM key in the URL hash fragment (`#room=...&key=...`), which is never sent to any server.
2. **Compact Binary Streaming & Transfer Queue**:
   - Raw `ArrayBuffer` encrypted binary frames (no JSON array bloat) with WebRTC `bufferedAmount` backpressure.
   - Sequential per-file transfer queue with live speed (`KB/s`), cancel support, and **SHA-256 byte-for-byte integrity verification**.
3. **True Folder Drop + `.zip` Export**:
   - Drag and drop nested folders anywhere on the window; download individual files or export all received folders as a single `.zip` preserving directory structure.
4. **Smart Clipboard + `Ctrl+V` Image Paste**:
   - Debounced real-time text sync with auto-detection for **JSON**, **Web URLs**, **Code**, and **Markdown**.
   - Paste screenshots directly with `Ctrl+V` / `Cmd+V` to preview and send.
   - **Burn After Copy (30s)** with synced live countdown across devices.
5. **Isolated Code Sandbox**:
   - Runs JavaScript snippets inside a strict `<iframe sandbox="allow-scripts">` with zero access to the parent app, storage, or crypto keys.
6. **Push-to-Talk Voice Notes & Hardware Snapshots**:
   - Cross-browser voice memos (WebM/MP4/OGG) and Screen Snip / Camera Snapshot sharing.
7. **Local IndexedDB Vault & Diagnostics**:
   - Searchable, pinnable local history with automatic pruning and private-mode fallback.
   - Live WebRTC diagnostics (`Direct P2P` vs `Relayed TURN` + RTT) and configurable custom TURN/Signaling settings.

---

## 🧪 Running Unit Tests

```bash
node --test tests/unit.test.mjs
```

---

## 🌐 Live GitHub Pages Site

- Repository: **https://github.com/gaurav-m-patil/Copy-Paste-GP**
- Live App: **https://gaurav-m-patil.github.io/Copy-Paste-GP/**
