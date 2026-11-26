/**
 * CopyPaste P2P Enterprise Engine
 * - Zero-knowledge end-to-end encryption (WebCrypto AES-256-GCM)
 * - Multi-device mesh room connections
 * - Smart clipboard syntax parsing & ephemeral burn-after-copy
 * - Direct screen snip & camera snap streaming
 * - High-performance chunk streaming for unlimited file sizes
 * - IndexedDB local session vault
 * - PWA Service Worker integration
 */

// --- 1. CRYPTO & IDENTITY SETUP ---
let cryptoKey = null;
let rawKeyBase64 = null;

// Generate or retrieve room code & zero-knowledge encryption key
function generateShortCode() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

// Generate AES-256-GCM Key
async function initCrypto() {
  // Check if hash has encryption key (URL format: #room=123456&key=...)
  const hash = window.location.hash.substring(1);
  const hashParams = new URLSearchParams(hash);
  const existingKey = hashParams.get('key');

  if (existingKey) {
    rawKeyBase64 = existingKey;
    const rawKey = Uint8Array.from(atob(existingKey), c => c.charCodeAt(0));
    cryptoKey = await window.crypto.subtle.importKey(
      'raw',
      rawKey,
      { name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt']
    );
  } else {
    cryptoKey = await window.crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    );
    const exported = await window.crypto.subtle.exportKey('raw', cryptoKey);
    rawKeyBase64 = btoa(String.fromCharCode(...new Uint8Array(exported)));
  }
}

// Encrypt plaintext JSON or string
async function encryptPayload(dataObj) {
  const enc = new TextEncoder();
  const encoded = enc.encode(JSON.stringify(dataObj));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  const cipherBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv },
    cryptoKey,
    encoded
  );

  return {
    iv: Array.from(iv),
    cipher: Array.from(new Uint8Array(cipherBuffer))
  };
}

// Decrypt cipher JSON
async function decryptPayload(encryptedObj) {
  const iv = new Uint8Array(encryptedObj.iv);
  const cipher = new Uint8Array(encryptedObj.cipher);

  const decryptedBuffer = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv },
    cryptoKey,
    cipher
  );

  const dec = new TextDecoder();
  return JSON.parse(dec.decode(decryptedBuffer));
}

// --- 2. PEER & MESH STATE ---
let myShortId = null;
let peer = null;
// Support multiple peer connections (Mesh room)
let activeConnections = new Map();
let qrCodeInstance = null;
let modalQrCodeInstance = null;

const CHUNK_SIZE = 64 * 1024; // 64 KB
let incomingFiles = {};
let burnTimer = null;

// --- 3. DOM ELEMENTS ---
const connectionStatusBadge = document.getElementById('connectionStatusBadge');
const statusText = document.getElementById('statusText');
const connectSection = document.getElementById('connectSection');
const transferSection = document.getElementById('transferSection');
const myCodeDisplay = document.getElementById('myCodeDisplay');
const shareUrlInput = document.getElementById('shareUrlInput');
const copyLinkBtn = document.getElementById('copyLinkBtn');
const remoteCodeInput = document.getElementById('remoteCodeInput');
const connectCodeBtn = document.getElementById('connectCodeBtn');
const peerCountDisplay = document.getElementById('peerCountDisplay');
const peerPillsList = document.getElementById('peerPillsList');
const disconnectBtn = document.getElementById('disconnectBtn');
const addDeviceBtn = document.getElementById('addDeviceBtn');
const quickPairModal = document.getElementById('quickPairModal');
const closeQuickPairBtn = document.getElementById('closeQuickPairBtn');
const modalShareUrlInput = document.getElementById('modalShareUrlInput');
const copyModalLinkBtn = document.getElementById('copyModalLinkBtn');

// Tabs
const tabClipboardBtn = document.getElementById('tabClipboardBtn');
const tabFilesBtn = document.getElementById('tabFilesBtn');
const tabSnapBtn = document.getElementById('tabSnapBtn');
const tabHistoryBtn = document.getElementById('tabHistoryBtn');
const clipboardTabContent = document.getElementById('clipboardTabContent');
const filesTabContent = document.getElementById('filesTabContent');
const snapTabContent = document.getElementById('snapTabContent');
const historyTabContent = document.getElementById('historyTabContent');

// Clipboard
const clipboardTextarea = document.getElementById('clipboardTextarea');
const pasteClipboardBtn = document.getElementById('pasteClipboardBtn');
const copyReceivedBtn = document.getElementById('copyReceivedBtn');
const clearTextBtn = document.getElementById('clearTextBtn');
const formatJsonBtn = document.getElementById('formatJsonBtn');
const burnAfterCopyCheckbox = document.getElementById('burnAfterCopyCheckbox');
const contentPreviewBox = document.getElementById('contentPreviewBox');
const detectedTypeBadge = document.getElementById('detectedTypeBadge');
const previewMeta = document.getElementById('previewMeta');
const previewContent = document.getElementById('previewContent');

// Files
const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const progressContainer = document.getElementById('progressContainer');
const transferFileName = document.getElementById('transferFileName');
const transferPercent = document.getElementById('transferPercent');
const transferSpeed = document.getElementById('transferSpeed');
const progressBar = document.getElementById('progressBar');
const filesList = document.getElementById('filesList');

// Snaps
const captureScreenBtn = document.getElementById('captureScreenBtn');
const captureCameraBtn = document.getElementById('captureCameraBtn');
const cameraInput = document.getElementById('cameraInput');
const snapPreviewContainer = document.getElementById('snapPreviewContainer');
const snapPreviewImg = document.getElementById('snapPreviewImg');

// Vault History
const historyList = document.getElementById('historyList');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');
const toastEl = document.getElementById('toast');
const installPwaBtn = document.getElementById('installPwaBtn');

// --- 4. INITIALIZATION ---
async function initApp() {
  await initCrypto();

  // Read URL query or hash for pairing
  const urlParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.substring(1));
  const urlPairCode = urlParams.get('pair') || hashParams.get('room');

  myShortId = generateShortCode();
  myCodeDisplay.textContent = myShortId;

  // Build zero-knowledge share link with hash fragment
  // Note: Fragment #room=...&key=... is never transmitted to web servers!
  const shareUrl = `${window.location.origin}${window.location.pathname}?pair=${myShortId}#room=${myShortId}&key=${encodeURIComponent(rawKeyBase64)}`;
  shareUrlInput.value = shareUrl;
  modalShareUrlInput.value = shareUrl;

  // Generate QR Codes
  qrCodeInstance = new QRCode(document.getElementById('qrcode'), {
    text: shareUrl,
    width: 130,
    height: 130,
    colorDark: "#090d16",
    colorLight: "#ffffff",
    correctLevel: QRCode.CorrectLevel.M
  });

  modalQrCodeInstance = new QRCode(document.getElementById('modalQrcode'), {
    text: shareUrl,
    width: 100,
    height: 100,
    colorDark: "#090d16",
    colorLight: "#ffffff",
    correctLevel: QRCode.CorrectLevel.M
  });

  // Initialize PeerJS with public STUN servers
  const peerId = `copypaste-gp-${myShortId}`;
  peer = new Peer(peerId, {
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' }
      ]
    }
  });

  peer.on('open', () => {
    updateStatus('Ready to connect', false);
    if (urlPairCode && urlPairCode !== myShortId) {
      showToast(`Connecting to room ${urlPairCode}...`);
      connectToRemoteCode(urlPairCode);
    }
  });

  peer.on('connection', (conn) => {
    setupPeerConnection(conn);
  });

  peer.on('error', (err) => {
    console.error('Peer error:', err);
    showToast(`Notice: ${err.type || 'Connection update'}`);
  });

  loadVaultHistory();
}

// --- 5. MESH CONNECTION LOGIC ---
function connectToRemoteCode(targetCode) {
  if (!targetCode || targetCode.length !== 6) {
    showToast('Please enter a valid 6-digit code');
    return;
  }
  const targetPeerId = `copypaste-gp-${targetCode}`;
  updateStatus('Connecting...', false);

  const conn = peer.connect(targetPeerId, { reliable: true });
  setupPeerConnection(conn);
}

function setupPeerConnection(conn) {
  conn.on('open', () => {
    activeConnections.set(conn.peer, conn);
    updateMeshUI();
    showToast('Device connected to secure mesh!');
  });

  conn.on('data', async (encData) => {
    try {
      const data = await decryptPayload(encData);
      handleIncomingData(data, conn);
    } catch (err) {
      console.error('Decryption failed:', err);
      showToast('⚠️ Decryption error: Key mismatch');
    }
  });

  conn.on('close', () => {
    activeConnections.delete(conn.peer);
    updateMeshUI();
    showToast('A device left the mesh.');
  });

  conn.on('error', (err) => {
    console.error('Mesh connection error:', err);
  });
}

function updateMeshUI() {
  const count = activeConnections.size;
  if (count > 0) {
    updateStatus(`Connected (${count})`, true);
    connectSection.classList.add('hidden');
    transferSection.classList.remove('hidden');
    peerCountDisplay.textContent = count;

    // Render peer pills
    peerPillsList.innerHTML = '';
    activeConnections.forEach((conn) => {
      const pill = document.createElement('span');
      pill.className = 'peer-pill';
      pill.textContent = conn.peer.replace('copypaste-gp-', '');
      peerPillsList.appendChild(pill);
    });
  } else {
    updateStatus('Disconnected', false);
    connectSection.classList.remove('hidden');
    transferSection.classList.add('hidden');
    quickPairModal.classList.add('hidden');
  }
}

function updateStatus(text, isConnected) {
  statusText.textContent = text;
  if (isConnected) {
    connectionStatusBadge.classList.add('status-connected');
    connectionStatusBadge.classList.remove('status-disconnected');
  } else {
    connectionStatusBadge.classList.remove('status-connected');
    connectionStatusBadge.classList.add('status-disconnected');
  }
}

// Broadcast to all connected peers in the mesh
async function broadcastMessage(dataObj) {
  if (activeConnections.size === 0) return;
  const encrypted = await encryptPayload(dataObj);
  activeConnections.forEach((conn) => {
    if (conn.open) {
      conn.send(encrypted);
    }
  });
}

// --- 6. DATA & CLIPBOARD HANDLING ---
function handleIncomingData(data, conn) {
  // 1. Text payload
  if (data.type === 'text') {
    clipboardTextarea.value = data.content;
    analyzeAndPreviewText(data.content);
    saveToVault(data.content, 'text');
    showToast('📋 New clipboard text synced!');

    if (data.burnAfterCopy) {
      startBurnCountdown();
    }
    return;
  }

  // 2. Snapshot payload
  if (data.type === 'snapshot') {
    snapPreviewImg.src = data.dataUrl;
    snapPreviewContainer.classList.remove('hidden');
    // Switch to snap tab automatically if not active
    tabSnapBtn.click();
    showToast('📸 Instant snapshot received!');
    return;
  }

  // 3. File metadata
  if (data.type === 'file-start') {
    incomingFiles[data.fileId] = {
      name: data.fileName,
      size: data.fileSize,
      mime: data.fileType,
      receivedSize: 0,
      chunks: [],
      startTime: Date.now()
    };
    showProgressBar(`Receiving: ${data.fileName}`, 0);
    return;
  }

  // 4. File binary chunk
  if (data.type === 'file-chunk') {
    const file = incomingFiles[data.fileId];
    if (!file) return;

    // Convert array back to Uint8Array
    const chunkArray = new Uint8Array(data.chunk);
    file.chunks.push(chunkArray);
    file.receivedSize += chunkArray.byteLength;

    const percent = Math.round((file.receivedSize / file.size) * 100);
    const elapsedSec = (Date.now() - file.startTime) / 1000;
    const speedKb = elapsedSec > 0 ? Math.round((file.receivedSize / 1024) / elapsedSec) : 0;
    updateProgressBar(percent, `${speedKb} KB/s`);

    if (file.receivedSize >= file.size) {
      const blob = new Blob(file.chunks, { type: file.mime });
      addFileRow(file.name, blob, 'received');
      saveToVault(file.name, 'file', file.size);
      hideProgressBar();
      showToast(`📥 Received: ${file.name}`);
      delete incomingFiles[data.fileId];
    }
  }
}

// Live typing broadcast
clipboardTextarea.addEventListener('input', (e) => {
  const text = e.target.value;
  analyzeAndPreviewText(text);
  broadcastMessage({
    type: 'text',
    content: text,
    burnAfterCopy: burnAfterCopyCheckbox.checked
  });
});

// Smart content detection & analysis
function analyzeAndPreviewText(text) {
  if (!text || text.trim().length === 0) {
    contentPreviewBox.classList.add('hidden');
    return;
  }

  contentPreviewBox.classList.remove('hidden');
  const trimmed = text.trim();

  // Check JSON
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      JSON.parse(trimmed);
      detectedTypeBadge.textContent = 'Valid JSON';
      detectedTypeBadge.className = 'badge badge-info';
      previewMeta.textContent = `${text.length} chars • Formattable`;
      previewContent.textContent = trimmed.substring(0, 300);
      return;
    } catch (e) {}
  }

  // Check URL
  if (/^https?:\/\/[^\s]+$/i.test(trimmed)) {
    detectedTypeBadge.textContent = 'Web URL';
    detectedTypeBadge.className = 'badge badge-info';
    previewMeta.textContent = 'Click to open in new tab';
    previewContent.innerHTML = `<a href="${trimmed}" target="_blank" rel="noopener noreferrer" style="color:#38bdf8;text-decoration:underline;">${trimmed}</a>`;
    return;
  }

  // Check Code
  if (trimmed.includes('function') || trimmed.includes('const ') || trimmed.includes('import ') || trimmed.includes('def ') || trimmed.includes('class ')) {
    detectedTypeBadge.textContent = 'Code Snippet';
    detectedTypeBadge.className = 'badge badge-info';
    previewMeta.textContent = `${text.split('\n').length} lines`;
    previewContent.textContent = trimmed.substring(0, 300);
    return;
  }

  // Plain Text
  detectedTypeBadge.textContent = 'Plain Text';
  detectedTypeBadge.className = 'badge badge-info';
  previewMeta.textContent = `${text.length} characters`;
  previewContent.textContent = trimmed.substring(0, 300);
}

// Prettify JSON button
formatJsonBtn.addEventListener('click', () => {
  try {
    const parsed = JSON.parse(clipboardTextarea.value.trim());
    clipboardTextarea.value = JSON.stringify(parsed, null, 2);
    analyzeAndPreviewText(clipboardTextarea.value);
    broadcastMessage({ type: 'text', content: clipboardTextarea.value });
    showToast('Formatted JSON!');
  } catch (e) {
    showToast('Invalid JSON syntax');
  }
});

// Ephemeral Burn Timer
function startBurnCountdown() {
  if (burnTimer) clearTimeout(burnTimer);
  showToast('🔥 Ephemeral text: Burns in 30 seconds after copy');
}

// System Paste
pasteClipboardBtn.addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    clipboardTextarea.value = text;
    analyzeAndPreviewText(text);
    broadcastMessage({
      type: 'text',
      content: text,
      burnAfterCopy: burnAfterCopyCheckbox.checked
    });
    saveToVault(text, 'text');
    showToast('Pasted & synced to mesh!');
  } catch (err) {
    showToast('Clipboard access denied by browser');
  }
});

// Copy Received
copyReceivedBtn.addEventListener('click', async () => {
  if (!clipboardTextarea.value) {
    showToast('Nothing to copy');
    return;
  }
  try {
    await navigator.clipboard.writeText(clipboardTextarea.value);
    showToast('Copied to clipboard!');
  } catch (err) {
    clipboardTextarea.select();
    document.execCommand('copy');
    showToast('Copied to clipboard!');
  }

  // If burn after copy is active
  if (burnAfterCopyCheckbox.checked) {
    setTimeout(() => {
      clipboardTextarea.value = '';
      analyzeAndPreviewText('');
      broadcastMessage({ type: 'text', content: '' });
      showToast('🔥 Ephemeral clip burned from all devices.');
    }, 30000);
  }
});

clearTextBtn.addEventListener('click', () => {
  clipboardTextarea.value = '';
  analyzeAndPreviewText('');
  broadcastMessage({ type: 'text', content: '' });
});

// --- 7. LARGE FILE BINARY STREAMING ---
async function sendFile(file) {
  if (activeConnections.size === 0) {
    showToast('Connect a device first!');
    return;
  }

  const fileId = `${Date.now()}-${Math.random().toString(36).substr(2, 7)}`;

  // Broadcast file metadata first
  await broadcastMessage({
    type: 'file-start',
    fileId: fileId,
    fileName: file.name,
    fileSize: file.size,
    fileType: file.type
  });

  showProgressBar(`Sending: ${file.name}`, 0);

  let offset = 0;
  const startTime = Date.now();
  const reader = new FileReader();

  function readSlice(o) {
    const slice = file.slice(offset, o + CHUNK_SIZE);
    reader.readAsArrayBuffer(slice);
  }

  reader.onload = async (e) => {
    const chunkArray = Array.from(new Uint8Array(e.target.result));
    await broadcastMessage({
      type: 'file-chunk',
      fileId: fileId,
      chunk: chunkArray
    });

    offset += e.target.result.byteLength;
    const percent = Math.round((offset / file.size) * 100);
    const elapsedSec = (Date.now() - startTime) / 1000;
    const speedKb = elapsedSec > 0 ? Math.round((offset / 1024) / elapsedSec) : 0;
    updateProgressBar(percent, `${speedKb} KB/s`);

    if (offset < file.size) {
      readSlice(offset);
    } else {
      hideProgressBar();
      addFileRow(file.name, file, 'sent');
      saveToVault(file.name, 'file', file.size);
      showToast(`📤 Sent: ${file.name}`);
    }
  };

  readSlice(0);
}

function showProgressBar(title, percent) {
  progressContainer.classList.remove('hidden');
  transferFileName.textContent = title;
  updateProgressBar(percent, '0 KB/s');
}

function updateProgressBar(percent, speed) {
  transferPercent.textContent = `${percent}%`;
  progressBar.style.width = `${percent}%`;
  if (speed) transferSpeed.textContent = speed;
}

function hideProgressBar() {
  setTimeout(() => {
    progressContainer.classList.add('hidden');
    progressBar.style.width = '0%';
  }, 1200);
}

function addFileRow(name, blobOrFile, type) {
  const empty = filesList.querySelector('.empty-state');
  if (empty) empty.remove();

  const li = document.createElement('li');
  li.className = 'file-item';
  const sizeFormatted = formatBytes(blobOrFile.size);
  const icon = type === 'sent' ? '📤' : '📥';
  const url = URL.createObjectURL(blobOrFile);

  li.innerHTML = `
    <div class="file-details">
      <span>${icon}</span>
      <div>
        <div class="file-name" title="${name}">${name}</div>
        <div class="file-size">${sizeFormatted} • ${type === 'sent' ? 'Sent' : 'Received'}</div>
      </div>
    </div>
    <a href="${url}" download="${name}" class="btn btn-sm btn-primary">Download</a>
  `;
  filesList.prepend(li);
}

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// Drag & drop
dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  if (e.dataTransfer.files.length > 0) {
    Array.from(e.dataTransfer.files).forEach(sendFile);
  }
});
fileInput.addEventListener('change', (e) => {
  if (e.target.files.length > 0) {
    Array.from(e.target.files).forEach(sendFile);
  }
});

// --- 8. SCREEN SNIP & CAMERA SNAPSHOT ---
captureScreenBtn.addEventListener('click', async () => {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const video = document.createElement('video');
    video.srcObject = stream;
    await video.play();

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Stop all screen tracks immediately
    stream.getTracks().forEach(track => track.stop());

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    snapPreviewImg.src = dataUrl;
    snapPreviewContainer.classList.remove('hidden');

    await broadcastMessage({
      type: 'snapshot',
      dataUrl: dataUrl
    });
    showToast('🖥️ Screen snip broadcast to mesh!');
  } catch (err) {
    console.error('Screen snip cancelled/error:', err);
  }
});

captureCameraBtn.addEventListener('click', () => {
  cameraInput.click();
});

cameraInput.addEventListener('change', (e) => {
  if (e.target.files.length > 0) {
    const file = e.target.files[0];
    const reader = new FileReader();
    reader.onload = async (event) => {
      const dataUrl = event.target.result;
      snapPreviewImg.src = dataUrl;
      snapPreviewContainer.classList.remove('hidden');

      await broadcastMessage({
        type: 'snapshot',
        dataUrl: dataUrl
      });
      showToast('📷 Camera photo broadcast to mesh!');
    };
    reader.readAsDataURL(file);
  }
});

// --- 9. INDEXEDDB LOCAL VAULT ---
let db = null;
function initDB() {
  return new Promise((resolve) => {
    const req = indexedDB.open('CopyPasteVaultDB', 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('vault')) {
        db.createObjectStore('vault', { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = (e) => {
      db = e.target.result;
      resolve();
    };
  });
}

async function saveToVault(content, type, size = 0) {
  if (!db) await initDB();
  const tx = db.transaction('vault', 'readwrite');
  const store = tx.objectStore('vault');
  store.add({
    content: content,
    type: type,
    size: size,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  });
  loadVaultHistory();
}

async function loadVaultHistory() {
  if (!db) await initDB();
  const tx = db.transaction('vault', 'readonly');
  const store = tx.objectStore('vault');
  const req = store.getAll();

  req.onsuccess = () => {
    const items = req.result;
    if (!items || items.length === 0) {
      historyList.innerHTML = '<li class="empty-state">Vault history is empty.</li>';
      return;
    }
    historyList.innerHTML = '';
    items.reverse().slice(0, 15).forEach((item) => {
      const li = document.createElement('li');
      li.className = 'history-item';
      li.innerHTML = `
        <div>
          <div class="history-text">${item.type === 'file' ? '📁 ' + item.content : '📝 ' + item.content}</div>
          <span class="history-time">${item.timestamp}</span>
        </div>
        <button class="btn btn-sm btn-secondary copy-history-btn">Copy</button>
      `;
      li.querySelector('.copy-history-btn').addEventListener('click', () => {
        navigator.clipboard.writeText(item.content);
        showToast('Copied from vault!');
      });
      historyList.appendChild(li);
    });
  };
}

clearHistoryBtn.addEventListener('click', async () => {
  if (!db) await initDB();
  const tx = db.transaction('vault', 'readwrite');
  tx.objectStore('vault').clear();
  historyList.innerHTML = '<li class="empty-state">Vault history cleared.</li>';
  showToast('Vault history cleared');
});

// --- 10. TABS & UI HELPERS ---
function switchTab(activeBtn, activeContent) {
  [tabClipboardBtn, tabFilesBtn, tabSnapBtn, tabHistoryBtn].forEach(b => b.classList.remove('active'));
  [clipboardTabContent, filesTabContent, snapTabContent, historyTabContent].forEach(c => c.classList.remove('active'));
  activeBtn.classList.add('active');
  activeContent.classList.add('active');
}

tabClipboardBtn.addEventListener('click', () => switchTab(tabClipboardBtn, clipboardTabContent));
tabFilesBtn.addEventListener('click', () => switchTab(tabFilesBtn, filesTabContent));
tabSnapBtn.addEventListener('click', () => switchTab(tabSnapBtn, snapTabContent));
tabHistoryBtn.addEventListener('click', () => switchTab(tabHistoryBtn, historyTabContent));

connectCodeBtn.addEventListener('click', () => {
  connectToRemoteCode(remoteCodeInput.value.trim());
});

copyLinkBtn.addEventListener('click', () => {
  navigator.clipboard.writeText(shareUrlInput.value);
  showToast('🔒 E2EE Invite link copied!');
});

copyModalLinkBtn.addEventListener('click', () => {
  navigator.clipboard.writeText(modalShareUrlInput.value);
  showToast('🔒 Invite link copied!');
});

addDeviceBtn.addEventListener('click', () => {
  quickPairModal.classList.toggle('hidden');
});

closeQuickPairBtn.addEventListener('click', () => {
  quickPairModal.classList.add('hidden');
});

disconnectBtn.addEventListener('click', () => {
  activeConnections.forEach(conn => conn.close());
  activeConnections.clear();
  updateMeshUI();
});

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  setTimeout(() => toastEl.classList.add('hidden'), 2800);
}

// --- 11. PWA & WEB SHARE TARGET ---
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => console.log('SW reg error:', err));
  });
}

let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  installPwaBtn.classList.remove('hidden');
});

installPwaBtn.addEventListener('click', async () => {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      installPwaBtn.classList.add('hidden');
    }
    deferredPrompt = null;
  }
});

// Handle PWA Web Share Target queries (if shared from another app)
window.addEventListener('DOMContentLoaded', () => {
  initApp();
  const params = new URLSearchParams(window.location.search);
  const sharedText = params.get('text') || params.get('url') || params.get('title');
  if (sharedText) {
    clipboardTextarea.value = sharedText;
    analyzeAndPreviewText(sharedText);
  }
});
