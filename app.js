/**
 * CopyPaste P2P - Browser-to-Browser Clipboard and File Sharing
 * Uses WebRTC DataChannels via PeerJS for completely free serverless P2P transfer
 */

// Generate 6-digit random ID for easy human typing
function generateShortId() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

const myShortId = generateShortId();
const peerId = `copypaste-gp-${myShortId}`;

let peer = null;
let activeConnection = null;
let qrCodeInstance = null;

// Chunk size for file streaming (64 KB)
const CHUNK_SIZE = 64 * 1024;
let incomingFiles = {};

// UI Elements
const connectionStatusBadge = document.getElementById('connectionStatusBadge');
const statusText = document.getElementById('statusText');
const connectSection = document.getElementById('connectSection');
const transferSection = document.getElementById('transferSection');
const myCodeDisplay = document.getElementById('myCodeDisplay');
const shareUrlInput = document.getElementById('shareUrlInput');
const copyLinkBtn = document.getElementById('copyLinkBtn');
const remoteCodeInput = document.getElementById('remoteCodeInput');
const connectCodeBtn = document.getElementById('connectCodeBtn');
const connectedPeerName = document.getElementById('connectedPeerName');
const disconnectBtn = document.getElementById('disconnectBtn');

// Tabs
const tabClipboardBtn = document.getElementById('tabClipboardBtn');
const tabFilesBtn = document.getElementById('tabFilesBtn');
const clipboardTabContent = document.getElementById('clipboardTabContent');
const filesTabContent = document.getElementById('filesTabContent');

// Clipboard Elements
const clipboardTextarea = document.getElementById('clipboardTextarea');
const pasteClipboardBtn = document.getElementById('pasteClipboardBtn');
const copyReceivedBtn = document.getElementById('copyReceivedBtn');
const clearTextBtn = document.getElementById('clearTextBtn');

// File Transfer Elements
const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const progressContainer = document.getElementById('progressContainer');
const transferFileName = document.getElementById('transferFileName');
const transferPercent = document.getElementById('transferPercent');
const progressBar = document.getElementById('progressBar');
const filesList = document.getElementById('filesList');
const toastEl = document.getElementById('toast');

// Initialize PeerJS
function initPeer() {
  myCodeDisplay.textContent = myShortId;

  // Generate share link
  const url = new URL(window.location.href);
  url.searchParams.set('pair', myShortId);
  shareUrlInput.value = url.toString();

  // Render QR Code
  qrCodeInstance = new QRCode(document.getElementById('qrcode'), {
    text: url.toString(),
    width: 130,
    height: 130,
    colorDark: "#0f172a",
    colorLight: "#ffffff",
    correctLevel: QRCode.CorrectLevel.M
  });

  // Use free public PeerJS signaling server with standard Google STUN servers
  peer = new Peer(peerId, {
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' }
      ]
    }
  });

  peer.on('open', (id) => {
    updateStatus('Ready to connect', false);
    checkAutoConnectParam();
  });

  // Listen for incoming connection
  peer.on('connection', (conn) => {
    setupConnection(conn);
  });

  peer.on('error', (err) => {
    console.error('Peer error:', err);
    showToast(`Error: ${err.type || 'Connection failed'}`);
  });
}

// Auto-connect if URL has ?pair=123456
function checkAutoConnectParam() {
  const params = new URLSearchParams(window.location.search);
  const targetCode = params.get('pair');
  if (targetCode && targetCode !== myShortId) {
    showToast(`Connecting to ${targetCode}...`);
    connectToPeer(targetCode);
  }
}

// Connect to remote code
function connectToPeer(remoteShortId) {
  if (!remoteShortId || remoteShortId.length !== 6) {
    showToast('Please enter a valid 6-digit code');
    return;
  }
  const targetPeerId = `copypaste-gp-${remoteShortId}`;
  updateStatus('Connecting...', false);

  const conn = peer.connect(targetPeerId, { reliable: true });
  setupConnection(conn);
}

// Handle connection lifecycle
function setupConnection(conn) {
  activeConnection = conn;

  conn.on('open', () => {
    updateStatus('Connected', true);
    connectedPeerName.textContent = `Device (${conn.peer.replace('copypaste-gp-', '')})`;
    connectSection.classList.add('hidden');
    transferSection.classList.remove('hidden');
    showToast('Devices successfully paired!');
  });

  conn.on('data', (data) => {
    handleIncomingData(data);
  });

  conn.on('close', () => {
    handleDisconnect();
  });

  conn.on('error', (err) => {
    console.error('Connection error:', err);
    showToast('Connection interrupted.');
  });
}

function handleDisconnect() {
  activeConnection = null;
  updateStatus('Disconnected', false);
  connectSection.classList.remove('hidden');
  transferSection.classList.add('hidden');
  showToast('Device disconnected.');
}

// Update status pill badge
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

// Handle incoming messages & files
function handleIncomingData(data) {
  // 1. Text / Clipboard message
  if (data.type === 'text') {
    clipboardTextarea.value = data.content;
    showToast('New clipboard text received!');
    return;
  }

  // 2. File metadata header
  if (data.type === 'file-start') {
    incomingFiles[data.fileId] = {
      name: data.fileName,
      size: data.fileSize,
      mime: data.fileType,
      receivedSize: 0,
      chunks: []
    };
    showProgressBar(data.fileName, 0);
    return;
  }

  // 3. File chunk stream
  if (data.type === 'file-chunk') {
    const file = incomingFiles[data.fileId];
    if (!file) return;

    file.chunks.push(data.chunk);
    file.receivedSize += data.chunk.byteLength || data.chunk.size;

    const percent = Math.round((file.receivedSize / file.size) * 100);
    updateProgressBar(percent);

    // File transfer complete
    if (file.receivedSize >= file.size) {
      const blob = new Blob(file.chunks, { type: file.mime });
      addFileToDownloadList(file.name, blob, 'received');
      hideProgressBar();
      showToast(`Received ${file.name}!`);
      delete incomingFiles[data.fileId];
    }
  }
}

// Send Live Text on Type
clipboardTextarea.addEventListener('input', (e) => {
  if (activeConnection && activeConnection.open) {
    activeConnection.send({
      type: 'text',
      content: e.target.value
    });
  }
});

// System Clipboard Paste
pasteClipboardBtn.addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    clipboardTextarea.value = text;
    if (activeConnection && activeConnection.open) {
      activeConnection.send({ type: 'text', content: text });
      showToast('Pasted & synced to partner device!');
    }
  } catch (err) {
    showToast('Clipboard access denied by browser');
  }
});

// Copy Received Text to System Clipboard
copyReceivedBtn.addEventListener('click', async () => {
  if (!clipboardTextarea.value) {
    showToast('Nothing to copy');
    return;
  }
  try {
    await navigator.clipboard.writeText(clipboardTextarea.value);
    showToast('Copied to your clipboard!');
  } catch (err) {
    clipboardTextarea.select();
    document.execCommand('copy');
    showToast('Copied to your clipboard!');
  }
});

// Clear Text
clearTextBtn.addEventListener('click', () => {
  clipboardTextarea.value = '';
  if (activeConnection && activeConnection.open) {
    activeConnection.send({ type: 'text', content: '' });
  }
});

// File Transfer Streaming
function sendFile(file) {
  if (!activeConnection || !activeConnection.open) {
    showToast('Connect to a device first!');
    return;
  }

  const fileId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

  // Send metadata first
  activeConnection.send({
    type: 'file-start',
    fileId: fileId,
    fileName: file.name,
    fileSize: file.size,
    fileType: file.type
  });

  showProgressBar(`Sending: ${file.name}`, 0);

  let offset = 0;
  const reader = new FileReader();

  function readSlice(o) {
    const slice = file.slice(offset, o + CHUNK_SIZE);
    reader.readAsArrayBuffer(slice);
  }

  reader.onload = (e) => {
    if (!activeConnection || !activeConnection.open) return;

    activeConnection.send({
      type: 'file-chunk',
      fileId: fileId,
      chunk: e.target.result
    });

    offset += e.target.result.byteLength;
    const percent = Math.round((offset / file.size) * 100);
    updateProgressBar(percent);

    if (offset < file.size) {
      readSlice(offset);
    } else {
      hideProgressBar();
      addFileToDownloadList(file.name, file, 'sent');
      showToast(`Sent ${file.name}!`);
    }
  };

  readSlice(0);
}

// Progress Bar Helpers
function showProgressBar(title, percent) {
  progressContainer.classList.remove('hidden');
  transferFileName.textContent = title;
  updateProgressBar(percent);
}

function updateProgressBar(percent) {
  transferPercent.textContent = `${percent}%`;
  progressBar.style.width = `${percent}%`;
}

function hideProgressBar() {
  setTimeout(() => {
    progressContainer.classList.add('hidden');
    progressBar.style.width = '0%';
  }, 1000);
}

// Add File Row to List
function addFileToDownloadList(name, blobOrFile, type) {
  const emptyState = filesList.querySelector('.empty-state');
  if (emptyState) emptyState.remove();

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
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// Drag & Drop Handlers
dropZone.addEventListener('click', () => fileInput.click());

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});

dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('dragover');
});

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  if (e.dataTransfer.files.length > 0) {
    handleMultipleFiles(e.dataTransfer.files);
  }
});

fileInput.addEventListener('change', (e) => {
  if (e.target.files.length > 0) {
    handleMultipleFiles(e.target.files);
  }
});

function handleMultipleFiles(files) {
  for (let i = 0; i < files.length; i++) {
    sendFile(files[i]);
  }
}

// Tab Switching
tabClipboardBtn.addEventListener('click', () => {
  tabClipboardBtn.classList.add('active');
  tabFilesBtn.classList.remove('active');
  clipboardTabContent.classList.add('active');
  filesTabContent.classList.remove('active');
});

tabFilesBtn.addEventListener('click', () => {
  tabFilesBtn.classList.add('active');
  tabClipboardBtn.classList.remove('active');
  filesTabContent.classList.add('active');
  clipboardTabContent.classList.remove('active');
});

// Toast notification
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 2800);
}

// Manual Pair Button
connectCodeBtn.addEventListener('click', () => {
  const code = remoteCodeInput.value.trim();
  connectToPeer(code);
});

// Copy link button
copyLinkBtn.addEventListener('click', () => {
  navigator.clipboard.writeText(shareUrlInput.value);
  showToast('Invite link copied!');
});

// Disconnect button
disconnectBtn.addEventListener('click', () => {
  if (activeConnection) {
    activeConnection.close();
  }
  handleDisconnect();
});

// Boot
window.addEventListener('DOMContentLoaded', initPeer);
