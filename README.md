# CopyPaste P2P Enterprise 📋

> Zero-knowledge encrypted, multi-device P2P clipboard synchronizer and binary streaming app inspired by `copypast.me`.
> **100% Free • Hosted on GitHub Pages • Zero Server Logging • WebCrypto AES-256 E2EE**

---

## 🚀 Enterprise Features

1. **Zero-Knowledge Dual-Layer Encryption (WebCrypto AES-256-GCM)**:
   - Encryption keys are generated client-side in the browser.
   - Decryption keys are stored solely in the **URL hash fragment** (`#room=...&key=...`), which is **never transmitted to any web server or signaling server**.
2. **Multi-Device Mesh Rooms**:
   - Pair 2, 3, 4, or more devices into a single synchronized room.
   - Broadcast live clipboard text, code, or files to all connected devices simultaneously.
3. **Smart Clipboard**:
   - Automatic detection of **JSON, Code, URLs, and Plain Text**.
   - Built-in **JSON Prettifier / Beautifier**.
   - **Ephemeral Burn-After-Copy**: Secure passwords and sensitive tokens vanish from all screens 30 seconds after copying.
4. **Hardware Snapshots & Screen Snips**:
   - **Screen Snip**: Capture desktop or browser tab directly to another device with 1 click.
   - **Camera Snap**: Snap a document or whiteboard photo from your phone $\rightarrow$ arrives on your laptop desktop instantly.
5. **Direct Binary File Streaming**:
   - Stream files of any size via 64 KB memory-safe buffers.
   - Live transfer speed and progress indicators.
6. **Session Vault (IndexedDB)**:
   - Local, encrypted in-browser history of recent text and files.
7. **PWA (Progressive Web App) + Web Share Target**:
   - Installable on iOS, Android, Windows, and Mac as a native desktop/mobile app.
   - Supports native OS "Share to" menu.

---

## 🌐 Live Deployment on GitHub Pages

The repository is hosted at:
**https://github.com/gaurav-m-patil/Copy-Paste-GP**

Your site is live at:
👉 **https://gaurav-m-patil.github.io/Copy-Paste-GP/**
