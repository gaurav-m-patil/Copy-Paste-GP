/**
 * CopyPaste Ultra P2P — Main Application Orchestrator
 */

import { PeerMesh } from './net/mesh.js';
import { TransferQueue } from './net/transferQueue.js';
import { classifyContent, prettifyJson } from './utils/contentClassifier.js';
import { el, formatBytes, showToast } from './ui/domHelpers.js';
import {
  addVaultEntry,
  getVaultEntries,
  togglePinVaultEntry,
  clearVaultEntries,
  getSavedSpaces,
  saveSpace,
  removeSpace,
  getDeviceName,
  setDeviceName,
  getNetworkSettings,
  saveNetworkSettings
} from './storage/vaultDb.js';

// --- DOM References ---
const $ = (id) => document.getElementById(id);

const connectionStatusBadge = $('connectionStatusBadge');
const statusText = $('statusText');
const diagBadge = $('diagBadge');
const diagText = $('diagText');
const connectSection = $('connectSection');
const transferSection = $('transferSection');
const myCodeDisplay = $('myCodeDisplay');
const copyMyCodeBtn = $('copyMyCodeBtn');
const shareUrlInput = $('shareUrlInput');
const copyLinkBtn = $('copyLinkBtn');
const remoteCodeInput = $('remoteCodeInput');
const connectCodeBtn = $('connectCodeBtn');
const trustDeviceCheckbox = $('trustDeviceCheckbox');
const peerCountDisplay = $('peerCountDisplay');
const peerPillsList = $('peerPillsList');
const disconnectBtn = $('disconnectBtn');
const addDeviceBtn = $('addDeviceBtn');
const quickPairModal = $('quickPairModal');
const closeQuickPairBtn = $('closeQuickPairBtn');
const modalShareUrlInput = $('modalShareUrlInput');
const copyModalLinkBtn = $('copyModalLinkBtn');
const trustedDevicesBar = $('trustedDevicesBar');
const trustedDevicesList = $('trustedDevicesList');
const saveAsTrustedBtn = $('saveAsTrustedBtn');

// Settings Modal
const openSettingsBtn = $('openSettingsBtn');
const settingsModal = $('settingsModal');
const closeSettingsBtn = $('closeSettingsBtn');
const deviceNameInput = $('deviceNameInput');
const turnUrlInput = $('turnUrlInput');
const turnUserInput = $('turnUserInput');
const turnPassInput = $('turnPassInput');
const peerHostInput = $('peerHostInput');
const saveSettingsBtn = $('saveSettingsBtn');

// QR Scanner
const scanQrBtn = $('scanQrBtn');
const qrScannerModal = $('qrScannerModal');
const closeScannerBtn = $('closeScannerBtn');
const qrVideo = $('qrVideo');

// Mode Switchers
const modePinBtn = $('modePinBtn');
const modeQrBtn = $('modeQrBtn');
const panelPin = $('panelPin');
const panelQr = $('panelQr');

// Feature Tabs
const tabButtons = [
  $('tabClipboardBtn'),
  $('tabFilesBtn'),
  $('tabVoiceBtn'),
  $('tabSnapBtn'),
  $('tabSandboxBtn'),
  $('tabHistoryBtn')
];
const tabPanes = [
  $('clipboardTabContent'),
  $('filesTabContent'),
  $('voiceTabContent'),
  $('snapTabContent'),
  $('sandboxTabContent'),
  $('historyTabContent')
];

// Clipboard
const clipboardTextarea = $('clipboardTextarea');
const pasteClipboardBtn = $('pasteClipboardBtn');
const copyReceivedBtn = $('copyReceivedBtn');
const formatJsonBtn = $('formatJsonBtn');
const sendToSandboxBtn = $('sendToSandboxBtn');
const clearTextBtn = $('clearTextBtn');
const burnAfterCopyCheckbox = $('burnAfterCopyCheckbox');
const burnCountdownBadge = $('burnCountdownBadge');
const contentPreviewBox = $('contentPreviewBox');
const detectedTypeBadge = $('detectedTypeBadge');
const previewMeta = $('previewMeta');
const previewContent = $('previewContent');
const pastedImagePreview = $('pastedImagePreview');
const pastedImgEl = $('pastedImgEl');
const sendPastedImgBtn = $('sendPastedImgBtn');
const discardPastedImgBtn = $('discardPastedImgBtn');

// Files
const dropZone = $('dropZone');
const fileInput = $('fileInput');
const folderInput = $('folderInput');
const folderPickerBtn = $('folderPickerBtn');
const downloadZipBtn = $('downloadZipBtn');
const clearFilesBtn = $('clearFilesBtn');
const filesList = $('filesList');

// Voice
const recordVoiceBtn = $('recordVoiceBtn');
const cancelVoiceBtn = $('cancelVoiceBtn');
const micIndicator = $('micIndicator');
const voiceRecordStatus = $('voiceRecordStatus');
const voiceNotesList = $('voiceNotesList');

// Snap
const captureScreenBtn = $('captureScreenBtn');
const captureCameraBtn = $('captureCameraBtn');
const cameraInput = $('cameraInput');
const snapPreviewContainer = $('snapPreviewContainer');
const snapPreviewImg = $('snapPreviewImg');
const snapDownloadBtn = $('snapDownloadBtn');

// Sandbox
const sandboxCodeArea = $('sandboxCodeArea');
const runCodeBtn = $('runCodeBtn');
const consoleOutput = $('consoleOutput');
const sandboxFrame = $('sandboxFrame');

// Vault
const vaultSearchInput = $('vaultSearchInput');
const historyList = $('historyList');
const clearHistoryBtn = $('clearHistoryBtn');

const toastEl = $('toast');
const installPwaBtn = $('installPwaBtn');

// --- App State ---
let qrCodeInstance = null;
let modalQrCodeInstance = null;
let clipboardDebounce = null;
let burnInterval = null;
let currentClipEphemeral = false;
let pendingPastedImage = null;
let diagInterval = null;

// Voice State
let mediaRecorder = null;
let micStream = null;
let voiceChunks = [];
let isVoiceCancelled = false;

// QR Scanner State
let scannerStream = null;
let scannerRaf = null;

const notify = (msg, variant = 'info') => showToast(toastEl, msg, variant);

const mesh = new PeerMesh({
  onStateChange: handleMeshStateChange,
  onMessage: handleIncomingMessage,
  onFileChunk: (fileId, chunkBytes) => transferQueue.handleIncomingChunk(fileId, chunkBytes),
  onNotify: notify
});

const transferQueue = new TransferQueue({
  mesh,
  onUpdate: renderFilesList,
  onVaultSave: async (entry) => {
    await addVaultEntry(entry);
    renderVaultHistory();
  },
  onNotify: notify
});

// --- 1. INITIALIZATION ---
async function initApp() {
  const urlParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.substring(1));
  const urlPairCode = urlParams.get('pair') || hashParams.get('room');
  const existingKey = hashParams.get('key');
  const spaceParam = urlParams.get('space');

  const netSettings = getNetworkSettings();
  const deviceName = getDeviceName();
  loadSettingsUI(deviceName, netSettings);
  renderSavedSpaces();

  await mesh.start({
    existingKeyB64: existingKey,
    customShortId: spaceParam || null,
    deviceName,
    netSettings
  });

  // Check if auto-connecting via URL
  if (urlPairCode && urlPairCode !== mesh.myShortId) {
    const checkReady = setInterval(() => {
      if (mesh.peer && mesh.peer.open) {
        clearInterval(checkReady);
        notify(`Connecting to ${urlPairCode}...`, 'info');
        mesh.connectToCode(urlPairCode, Boolean(existingKey));
      }
    }, 150);
  }

  // Handle PWA Share Target (text/url or SW shared payload)
  const sharedText = urlParams.get('text') || urlParams.get('url') || urlParams.get('title');
  if (sharedText) {
    clipboardTextarea.value = sharedText;
    updateContentPreview(sharedText);
  }

  renderVaultHistory();
}

function handleMeshStateChange({ status, myShortId, rawRoomKeyB64, peers }) {
  myCodeDisplay.textContent = myShortId || '------';

  if (myShortId && rawRoomKeyB64) {
    const shareUrl = `${window.location.origin}${window.location.pathname}?pair=${myShortId}#room=${myShortId}&key=${encodeURIComponent(rawRoomKeyB64)}`;
    shareUrlInput.value = shareUrl;
    modalShareUrlInput.value = shareUrl;
    renderQrCodes(shareUrl);
  }

  if (status === 'connected' && peers.length > 0) {
    connectionStatusBadge.classList.add('status-connected');
    connectionStatusBadge.classList.remove('status-disconnected');
    statusText.textContent = `Connected (${peers.length})`;

    connectSection.classList.add('hidden');
    transferSection.classList.remove('hidden');
    peerCountDisplay.textContent = String(peers.length);

    peerPillsList.replaceChildren(
      ...peers.map((p) => el('span', { className: 'peer-pill', textContent: `${p.name} (${p.shortId})` }))
    );

    startDiagnosticsPolling();
  } else {
    connectionStatusBadge.classList.remove('status-connected');
    connectionStatusBadge.classList.add('status-disconnected');
    statusText.textContent = status === 'connecting' ? 'Connecting...' : 'Ready';

    if (peers.length === 0) {
      connectSection.classList.remove('hidden');
      transferSection.classList.add('hidden');
      quickPairModal.classList.add('hidden');
      diagBadge.classList.add('hidden');
      stopDiagnosticsPolling();
    }
  }
}

function renderQrCodes(url) {
  const qrEl = $('qrcode');
  const modalQrEl = $('modalQrcode');
  if (qrEl && typeof QRCode !== 'undefined') {
    qrEl.replaceChildren();
    // eslint-disable-next-line no-undef
    qrCodeInstance = new QRCode(qrEl, {
      text: url, width: 140, height: 140, colorDark: '#080c14', colorLight: '#ffffff'
    });
  }
  if (modalQrEl && typeof QRCode !== 'undefined') {
    modalQrEl.replaceChildren();
    // eslint-disable-next-line no-undef
    modalQrCodeInstance = new QRCode(modalQrEl, {
      text: url, width: 100, height: 100, colorDark: '#080c14', colorLight: '#ffffff'
    });
  }
}

function startDiagnosticsPolling() {
  stopDiagnosticsPolling();
  const poll = async () => {
    const diag = await mesh.getDiagnostics();
    diagBadge.classList.remove('hidden');
    diagText.textContent = diag.rttMs !== null ? `${diag.mode} • ${diag.rttMs}ms` : diag.mode;
  };
  poll();
  diagInterval = setInterval(poll, 4000);
}

function stopDiagnosticsPolling() {
  if (diagInterval) {
    clearInterval(diagInterval);
    diagInterval = null;
  }
}

// --- 2. INCOMING MESSAGE DISPATCHER ---
async function handleIncomingMessage(msg) {
  switch (msg.type) {
    case 'text': {
      clipboardTextarea.value = msg.content || '';
      updateContentPreview(msg.content || '');
      currentClipEphemeral = Boolean(msg.burnAfterCopy);
      burnAfterCopyCheckbox.checked = currentClipEphemeral;

      if (currentClipEphemeral) {
        notify('🔥 Ephemeral clip received (will burn 30s after copy)', 'warn');
        burnCountdownBadge.textContent = '🔥 Burns 30s after copy';
        burnCountdownBadge.classList.remove('hidden');
      } else {
        burnCountdownBadge.classList.add('hidden');
        if (msg.commitToVault) {
          await addVaultEntry({ content: msg.content, type: 'text' });
          renderVaultHistory();
        }
        notify('📋 Clipboard synced', 'info');
      }
      break;
    }

    case 'burn-wipe': {
      clearBurnTimer();
      clipboardTextarea.value = '';
      updateContentPreview('');
      currentClipEphemeral = false;
      burnCountdownBadge.classList.add('hidden');
      notify('🔥 Ephemeral clip burned across all devices', 'warn');
      break;
    }

    case 'voice-note': {
      renderVoiceNote(msg.dataUrl, 'received');
      switchTab(tabButtons[2], tabPanes[2]);
      notify('🎙️ New voice note received', 'info');
      break;
    }

    case 'snapshot': {
      showSnapshotPreview(msg.dataUrl);
      switchTab(tabButtons[3], tabPanes[3]);
      notify('📸 Snapshot received', 'info');
      break;
    }

    case 'file-start': {
      transferQueue.handleIncomingStart(msg);
      break;
    }

    case 'file-cancel': {
      transferQueue.handleIncomingCancel(msg.fileId);
      break;
    }
  }
}

// --- 3. CLIPBOARD, IMAGE PASTE & BURN-AFTER-COPY ---
clipboardTextarea.addEventListener('input', () => {
  const text = clipboardTextarea.value;
  updateContentPreview(text);
  currentClipEphemeral = burnAfterCopyCheckbox.checked;

  if (clipboardDebounce) clearTimeout(clipboardDebounce);
  clipboardDebounce = setTimeout(() => {
    mesh.broadcastJson({
      type: 'text',
      content: text,
      burnAfterCopy: burnAfterCopyCheckbox.checked,
      commitToVault: false
    });
  }, 280);
});

// Intercept Ctrl+V / Cmd+V for pasted screenshots/images!
clipboardTextarea.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;

  for (const item of items) {
    if (item.type.startsWith('image/')) {
      e.preventDefault();
      const file = item.getAsFile();
      if (!file) return;
      pendingPastedImage = file;
      const url = URL.createObjectURL(file);
      pastedImgEl.src = url;
      pastedImagePreview.classList.remove('hidden');
      notify('🖼️ Image detected in clipboard! Click "Send Image" to share.', 'info');
      return;
    }
  }
});

sendPastedImgBtn.addEventListener('click', () => {
  if (!pendingPastedImage) return;
  const namedFile = new File([pendingPastedImage], `pasted-image-${Date.now()}.png`, {
    type: pendingPastedImage.type || 'image/png'
  });
  transferQueue.enqueueSend(namedFile);
  discardPastedImg();
  switchTab(tabButtons[1], tabPanes[1]);
});

discardPastedImgBtn.addEventListener('click', discardPastedImg);

function discardPastedImg() {
  if (pastedImgEl.src.startsWith('blob:')) URL.revokeObjectURL(pastedImgEl.src);
  pastedImgEl.src = '';
  pendingPastedImage = null;
  pastedImagePreview.classList.add('hidden');
}

function updateContentPreview(text) {
  const info = classifyContent(text);
  if (info.kind === 'empty') {
    contentPreviewBox.classList.add('hidden');
    return;
  }

  contentPreviewBox.classList.remove('hidden');
  detectedTypeBadge.textContent = info.label;
  previewMeta.textContent = info.meta;
  previewContent.replaceChildren();

  if (info.kind === 'url' && info.safeUrl) {
    previewContent.appendChild(
      el('a', {
        href: info.safeUrl,
        target: '_blank',
        rel: 'noopener noreferrer',
        className: 'safe-preview-link',
        textContent: info.safeUrl
      })
    );
  } else {
    previewContent.textContent = info.preview;
  }
}

pasteClipboardBtn.addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    clipboardTextarea.value = text;
    updateContentPreview(text);
    await mesh.broadcastJson({
      type: 'text',
      content: text,
      burnAfterCopy: burnAfterCopyCheckbox.checked,
      commitToVault: !burnAfterCopyCheckbox.checked
    });
    if (!burnAfterCopyCheckbox.checked) {
      await addVaultEntry({ content: text, type: 'text' });
      renderVaultHistory();
    }
    notify('📋 Pasted & synced!', 'success');
  } catch {
    notify('Clipboard read permission denied by browser', 'warn');
  }
});

copyReceivedBtn.addEventListener('click', async () => {
  const val = clipboardTextarea.value;
  if (!val) {
    notify('Nothing to copy', 'warn');
    return;
  }
  try {
    await navigator.clipboard.writeText(val);
    notify('📄 Copied to clipboard!', 'success');
  } catch {
    clipboardTextarea.select();
    document.execCommand('copy');
    notify('📄 Copied to clipboard!', 'success');
  }

  if (currentClipEphemeral || burnAfterCopyCheckbox.checked) {
    startBurnCountdown();
  } else {
    await addVaultEntry({ content: val, type: 'text' });
    renderVaultHistory();
  }
});

function startBurnCountdown() {
  clearBurnTimer();
  let remaining = 30;
  burnCountdownBadge.classList.remove('hidden');
  burnCountdownBadge.textContent = `🔥 Burning in ${remaining}s`;

  burnInterval = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearBurnTimer();
      clipboardTextarea.value = '';
      updateContentPreview('');
      currentClipEphemeral = false;
      burnCountdownBadge.classList.add('hidden');
      mesh.broadcastJson({ type: 'burn-wipe' });
      notify('🔥 Ephemeral clip burned!', 'warn');
    } else {
      burnCountdownBadge.textContent = `🔥 Burning in ${remaining}s`;
    }
  }, 1000);
}

function clearBurnTimer() {
  if (burnInterval) {
    clearInterval(burnInterval);
    burnInterval = null;
  }
}

formatJsonBtn.addEventListener('click', () => {
  try {
    const formatted = prettifyJson(clipboardTextarea.value);
    clipboardTextarea.value = formatted;
    updateContentPreview(formatted);
    mesh.broadcastJson({ type: 'text', content: formatted, burnAfterCopy: burnAfterCopyCheckbox.checked });
    notify('✨ JSON formatted!', 'success');
  } catch {
    notify('Invalid JSON syntax', 'warn');
  }
});

sendToSandboxBtn.addEventListener('click', () => {
  sandboxCodeArea.value = clipboardTextarea.value;
  switchTab(tabButtons[4], tabPanes[4]);
  notify('⚡ Loaded into Sandbox', 'info');
});

clearTextBtn.addEventListener('click', () => {
  clearBurnTimer();
  clipboardTextarea.value = '';
  updateContentPreview('');
  burnCountdownBadge.classList.add('hidden');
  mesh.broadcastJson({ type: 'text', content: '' });
});

// --- 4. FILES, FOLDERS & GLOBAL DROP ---
function renderFilesList(items) {
  filesList.replaceChildren();
  const hasReceivedDone = items.some((i) => i.direction === 'received' && i.status === 'done');
  downloadZipBtn.classList.toggle('hidden', !hasReceivedDone);
  clearFilesBtn.classList.toggle('hidden', items.length === 0);

  if (items.length === 0) {
    filesList.appendChild(el('li', { className: 'empty-state', textContent: 'No files transferred yet.' }));
    return;
  }

  for (const item of items) {
    const icon = item.path.includes('/') ? '📁' : (item.direction === 'sent' ? '📤' : '📥');
    const badgeText = item.status === 'done'
      ? (item.verified ? '✓ SHA-256' : '⚠️ Hash Mismatch')
      : item.status === 'cancelled'
        ? 'Cancelled'
        : `${item.progress}% • ${item.speedKbps} KB/s`;

    const metaChildren = [
      el('div', { className: 'file-name', title: item.path, textContent: item.path }),
      el('div', { className: 'file-size-row' }, [
        el('span', { className: 'file-size', textContent: `${formatBytes(item.size)} • ${item.direction === 'sent' ? 'Sent' : 'Received'}` }),
        el('span', {
          className: `sha256-verified-badge ${item.status === 'done' && !item.verified ? 'badge-warn' : ''}`,
          textContent: badgeText
        })
      ])
    ];

    if (item.status === 'sending' || item.status === 'receiving') {
      metaChildren.push(
        el('div', { className: 'mini-progress-track' }, [
          el('div', { className: 'mini-progress-bar', style: `width:${item.progress}%` })
        ])
      );
    }

    const actions = [];
    if (item.status === 'done' && item.url) {
      actions.push(
        el('a', {
          href: item.url,
          download: item.name,
          className: 'btn-action btn-sm',
          textContent: 'Download'
        })
      );
    } else if (item.status === 'queued' || item.status === 'sending' || item.status === 'receiving') {
      actions.push(
        el('button', {
          className: 'btn-tiny btn-danger-tiny',
          textContent: 'Cancel',
          onClick: () => transferQueue.cancelItem(item.fileId)
        })
      );
    }

    const row = el('li', { className: 'file-item' }, [
      el('div', { className: 'file-details' }, [
        el('span', { className: 'file-icon', textContent: icon }),
        el('div', { className: 'file-meta-col' }, metaChildren)
      ]),
      ...actions
    ]);

    filesList.appendChild(row);
  }
}

async function parseDropEntry(entry, path = '') {
  if (entry.isFile) {
    entry.file((file) => transferQueue.enqueueSend(file, path));
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    const readBatch = () => {
      reader.readEntries(async (entries) => {
        if (entries.length > 0) {
          const nextPath = path ? `${path}/${entry.name}` : entry.name;
          for (const child of entries) {
            await parseDropEntry(child, nextPath);
          }
          readBatch();
        }
      });
    };
    readBatch();
  }
}

async function handleDropEvent(e) {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  if (mesh.peers.size === 0) {
    notify('Connect to a device first to drop files', 'warn');
    return;
  }
  switchTab(tabButtons[1], tabPanes[1]);

  const items = e.dataTransfer?.items;
  if (items && items.length > 0) {
    for (const item of items) {
      const entry = item.webkitGetAsEntry ? item.webkitGetAsEntry() : null;
      if (entry) {
        await parseDropEntry(entry);
      } else if (item.getAsFile) {
        const f = item.getAsFile();
        if (f) transferQueue.enqueueSend(f);
      }
    }
  } else if (e.dataTransfer?.files?.length) {
    Array.from(e.dataTransfer.files).forEach((f) => transferQueue.enqueueSend(f));
  }
}

dropZone.addEventListener('click', () => fileInput.click());
folderPickerBtn.addEventListener('click', () => folderInput.click());
dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', handleDropEvent);

// Global window drag-drop when connected
window.addEventListener('dragover', (e) => {
  if (mesh.peers.size > 0) e.preventDefault();
});
window.addEventListener('drop', (e) => {
  if (mesh.peers.size > 0 && !dropZone.contains(e.target)) {
    handleDropEvent(e);
  }
});

fileInput.addEventListener('change', (e) => {
  Array.from(e.target.files || []).forEach((f) => transferQueue.enqueueSend(f));
  fileInput.value = '';
});

folderInput.addEventListener('change', (e) => {
  Array.from(e.target.files || []).forEach((f) => {
    const rel = f.webkitRelativePath ? f.webkitRelativePath.split('/').slice(0, -1).join('/') : '';
    transferQueue.enqueueSend(f, rel);
  });
  folderInput.value = '';
});

downloadZipBtn.addEventListener('click', async () => {
  notify('📦 Building ZIP archive...', 'info');
  const zipBlob = await transferQueue.buildReceivedZip();
  if (!zipBlob) return;
  const url = URL.createObjectURL(zipBlob);
  const a = el('a', { href: url, download: `copypaste-files-${Date.now()}.zip` });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});

clearFilesBtn.addEventListener('click', () => transferQueue.clearAll());

// --- 5. VOICE NOTES (FIXED CANCEL + SAFARI MIME SUPPORT) ---
function getSupportedAudioMime() {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

recordVoiceBtn.addEventListener('click', () => {
  if (!mediaRecorder || mediaRecorder.state === 'inactive') {
    startVoiceRecording();
  } else {
    stopVoiceRecording(false);
  }
});

cancelVoiceBtn.addEventListener('click', () => {
  stopVoiceRecording(true);
});

async function startVoiceRecording() {
  try {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = getSupportedAudioMime();
    mediaRecorder = mimeType ? new MediaRecorder(micStream, { mimeType }) : new MediaRecorder(micStream);
    voiceChunks = [];
    isVoiceCancelled = false;

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) voiceChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      if (micStream) {
        micStream.getTracks().forEach((t) => t.stop());
        micStream = null;
      }
      if (isVoiceCancelled || voiceChunks.length === 0) {
        voiceChunks = [];
        return;
      }
      const blob = new Blob(voiceChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = reader.result;
        renderVoiceNote(dataUrl, 'sent');
        await mesh.broadcastJson({ type: 'voice-note', dataUrl });
        notify('🎙️ Voice note sent!', 'success');
      };
      reader.readAsDataURL(blob);
    };

    mediaRecorder.start();
    micIndicator.classList.add('recording');
    voiceRecordStatus.textContent = 'Recording... Tap to stop & send';
    recordVoiceBtn.textContent = '⏹ Stop & Send';
    cancelVoiceBtn.classList.remove('hidden');
  } catch {
    notify('Microphone access denied or unavailable', 'warn');
  }
}

function stopVoiceRecording(cancelled) {
  isVoiceCancelled = cancelled;
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  micIndicator.classList.remove('recording');
  voiceRecordStatus.textContent = cancelled ? 'Recording cancelled' : 'Push-to-Talk Memo';
  recordVoiceBtn.textContent = 'Tap to Record Voice Note';
  cancelVoiceBtn.classList.add('hidden');
}

function renderVoiceNote(dataUrl, direction) {
  const empty = voiceNotesList.querySelector('.empty-state');
  if (empty) empty.remove();

  const item = el('div', { className: 'voice-item' }, [
    el('div', { className: 'voice-meta' }, [
      el('span', { textContent: direction === 'sent' ? '📤 My Voice Memo' : '📥 Partner Voice Memo' }),
      el('span', {
        className: 'history-time',
        textContent: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      })
    ]),
    el('audio', { controls: 'true', src: dataUrl })
  ]);
  voiceNotesList.prepend(item);
}

// --- 6. SNAPSHOTS ---
function showSnapshotPreview(dataUrl) {
  snapPreviewImg.src = dataUrl;
  snapDownloadBtn.href = dataUrl;
  snapDownloadBtn.download = `snapshot-${Date.now()}.jpg`;
  snapPreviewContainer.classList.remove('hidden');
}

captureScreenBtn.addEventListener('click', async () => {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const video = document.createElement('video');
    video.srcObject = stream;
    await video.play();

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    stream.getTracks().forEach((t) => t.stop());

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    showSnapshotPreview(dataUrl);
    await mesh.broadcastJson({ type: 'snapshot', dataUrl });
    notify('🖥️ Screen snip sent!', 'success');
  } catch {
    // User cancelled screen picker
  }
});

captureCameraBtn.addEventListener('click', () => cameraInput.click());
cameraInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (ev) => {
    const dataUrl = ev.target.result;
    showSnapshotPreview(dataUrl);
    await mesh.broadcastJson({ type: 'snapshot', dataUrl });
    notify('📷 Photo sent!', 'success');
  };
  reader.readAsDataURL(file);
  cameraInput.value = '';
});

// --- 7. ISOLATED IFRAME CODE SANDBOX (ZERO MAIN-ORIGIN ACCESS) ---
let sandboxTimeout = null;

window.addEventListener('message', (e) => {
  if (e.source !== sandboxFrame?.contentWindow) return;
  if (e.data?.type === 'sandbox-result') {
    if (sandboxTimeout) clearTimeout(sandboxTimeout);
    consoleOutput.textContent = e.data.output || '// Executed with no console output';
  }
});

runCodeBtn.addEventListener('click', () => {
  const code = sandboxCodeArea.value;
  consoleOutput.textContent = 'Running in isolated iframe...';
  if (sandboxTimeout) clearTimeout(sandboxTimeout);

  const sendCode = () => {
    if (sandboxFrame.contentWindow) {
      sandboxFrame.contentWindow.postMessage({ type: 'run-code', code }, '*');
    }
  };

  if (sandboxFrame.contentDocument || sandboxFrame.contentWindow) {
    sendCode();
  } else {
    sandboxFrame.addEventListener('load', sendCode, { once: true });
    sandboxFrame.src = 'sandbox.html';
  }

  sandboxTimeout = setTimeout(() => {
    sandboxFrame.src = 'sandbox.html';
    consoleOutput.textContent = '⏱️ Execution timed out (3s limit)';
  }, 3000);
});

// --- 8. VAULT HISTORY (SAFE DOM + SEARCH + PIN) ---
async function renderVaultHistory() {
  const query = vaultSearchInput?.value || '';
  const items = await getVaultEntries(query);
  historyList.replaceChildren();

  if (items.length === 0) {
    historyList.appendChild(
      el('li', { className: 'empty-state', textContent: query ? 'No matching clips found.' : 'Vault history is empty.' })
    );
    return;
  }

  for (const item of items.slice(0, 30)) {
    const prefix = item.type === 'file' ? '📁 ' : '📝 ';
    const row = el('li', { className: `history-item ${item.pinned ? 'history-pinned' : ''}` }, [
      el('div', { className: 'history-meta-col' }, [
        el('div', { className: 'history-text', textContent: `${prefix}${item.content}` }),
        el('span', { className: 'history-time', textContent: item.timestamp })
      ]),
      el('div', { className: 'history-actions' }, [
        el('button', {
          className: 'btn-tiny',
          title: item.pinned ? 'Unpin' : 'Pin',
          textContent: item.pinned ? '📌' : '📍',
          onClick: async () => {
            await togglePinVaultEntry(item.id);
            renderVaultHistory();
          }
        }),
        el('button', {
          className: 'btn-tiny',
          textContent: 'Copy',
          onClick: async () => {
            await navigator.clipboard.writeText(item.content);
            notify('Copied from vault!', 'success');
          }
        })
      ])
    ]);
    historyList.appendChild(row);
  }
}

vaultSearchInput.addEventListener('input', () => renderVaultHistory());
vaultSearchInput.addEventListener('search', () => renderVaultHistory());
vaultSearchInput.addEventListener('change', () => renderVaultHistory());

clearHistoryBtn.addEventListener('click', async () => {
  await clearVaultEntries();
  renderVaultHistory();
  notify('Vault history cleared', 'info');
});

// --- 9. SAVED SYNC SPACES & SETTINGS ---
function renderSavedSpaces() {
  const spaces = getSavedSpaces();
  trustedDevicesList.replaceChildren();
  if (spaces.length === 0) {
    trustedDevicesBar.classList.add('hidden');
    return;
  }

  trustedDevicesBar.classList.remove('hidden');
  for (const sp of spaces) {
    const chip = el('div', { className: 'trusted-chip' }, [
      el('span', {
        textContent: `💻 ${sp.name} (${sp.spaceId})`,
        onClick: () => {
          notify(`Connecting to ${sp.name}...`, 'info');
          mesh.connectToCode(sp.spaceId, false);
        }
      }),
      el('span', {
        className: 'delete-chip',
        title: 'Forget',
        textContent: '✕',
        onClick: (e) => {
          e.stopPropagation();
          removeSpace(sp.spaceId);
          renderSavedSpaces();
          notify('Removed saved space', 'info');
        }
      })
    ]);
    trustedDevicesList.appendChild(chip);
  }
}

saveAsTrustedBtn.addEventListener('click', () => {
  const firstPeer = Array.from(mesh.peers.values())[0];
  if (!firstPeer) return;
  const code = firstPeer.conn.peer.replace('copypaste-gp-', '');
  const label = window.prompt('Label this device/space (Note: works best with fixed Space IDs):', firstPeer.name);
  if (label) {
    saveSpace(label, code);
    renderSavedSpaces();
    notify(`Saved "${label}"`, 'success');
  }
});

function loadSettingsUI(deviceName, net) {
  deviceNameInput.value = deviceName;
  turnUrlInput.value = net.turnUrl || '';
  turnUserInput.value = net.turnUser || '';
  turnPassInput.value = net.turnPass || '';
  peerHostInput.value = net.peerHost || '';
}

openSettingsBtn.addEventListener('click', () => settingsModal.classList.remove('hidden'));
closeSettingsBtn.addEventListener('click', () => settingsModal.classList.add('hidden'));

saveSettingsBtn.addEventListener('click', async () => {
  setDeviceName(deviceNameInput.value);
  saveNetworkSettings({
    turnUrl: turnUrlInput.value.trim(),
    turnUser: turnUserInput.value.trim(),
    turnPass: turnPassInput.value.trim(),
    peerHost: peerHostInput.value.trim()
  });
  settingsModal.classList.add('hidden');
  notify('Settings saved! Reconnecting signaling...', 'success');
  await mesh.start({
    existingKeyB64: mesh.rawRoomKeyB64,
    customShortId: mesh.myShortId,
    deviceName: getDeviceName(),
    netSettings: getNetworkSettings()
  });
});

// --- 10. IN-APP QR SCANNER (BarcodeDetector) ---
scanQrBtn.addEventListener('click', async () => {
  if (!('BarcodeDetector' in window)) {
    notify('In-app QR scan requires Chrome/Edge/Android; use your phone Camera app to scan.', 'warn');
    return;
  }
  try {
    scannerStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    qrVideo.srcObject = scannerStream;
    await qrVideo.play();
    qrScannerModal.classList.remove('hidden');

    // eslint-disable-next-line no-undef
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    const scanLoop = async () => {
      if (!scannerStream) return;
      try {
        const codes = await detector.detect(qrVideo);
        if (codes.length > 0) {
          const rawVal = codes[0].rawValue;
          stopQrScanner();
          handleScannedQrUrl(rawVal);
          return;
        }
      } catch {
        // Continue scanning
      }
      scannerRaf = requestAnimationFrame(scanLoop);
    };
    scannerRaf = requestAnimationFrame(scanLoop);
  } catch {
    notify('Camera permission denied', 'warn');
  }
});

closeScannerBtn.addEventListener('click', stopQrScanner);

function stopQrScanner() {
  if (scannerRaf) cancelAnimationFrame(scannerRaf);
  if (scannerStream) {
    scannerStream.getTracks().forEach((t) => t.stop());
    scannerStream = null;
  }
  qrScannerModal.classList.add('hidden');
}

function handleScannedQrUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const pairCode = parsed.searchParams.get('pair');
    const hashParams = new URLSearchParams(parsed.hash.substring(1));
    const key = hashParams.get('key');
    if (key) {
      window.location.hash = parsed.hash;
    }
    if (pairCode) {
      if (key) {
        // Reload with hash key so initApp picks up the exact room key
        window.location.href = parsed.href;
      } else {
        mesh.connectToCode(pairCode, false);
      }
    }
  } catch {
    if (/^\d{6}$/.test(rawUrl.trim())) {
      mesh.connectToCode(rawUrl.trim(), false);
    } else {
      notify('Invalid QR code', 'warn');
    }
  }
}

// --- 11. NAVIGATION, MODALS & PWA ---
function switchPairMode(btn, panel) {
  [modePinBtn, modeQrBtn].forEach((b) => b.classList.remove('active'));
  [panelPin, panelQr].forEach((p) => p.classList.remove('active'));
  btn.classList.add('active');
  panel.classList.add('active');
}

modePinBtn.addEventListener('click', () => switchPairMode(modePinBtn, panelPin));
modeQrBtn.addEventListener('click', () => switchPairMode(modeQrBtn, panelQr));

function switchTab(activeBtn, activePane) {
  tabButtons.forEach((b) => b.classList.remove('active'));
  tabPanes.forEach((p) => p.classList.remove('active'));
  activeBtn.classList.add('active');
  activePane.classList.add('active');
}

tabButtons.forEach((btn, idx) => {
  btn.addEventListener('click', () => switchTab(btn, tabPanes[idx]));
});

copyMyCodeBtn.addEventListener('click', () => {
  navigator.clipboard.writeText(myCodeDisplay.textContent);
  notify('PIN copied!', 'success');
});

connectCodeBtn.addEventListener('click', () => {
  const code = remoteCodeInput.value.trim();
  if (trustDeviceCheckbox.checked && code.length >= 4) {
    saveSpace(`Device ${code}`, code);
    renderSavedSpaces();
  }
  mesh.connectToCode(code, false);
});

remoteCodeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') connectCodeBtn.click();
});

copyLinkBtn.addEventListener('click', () => {
  navigator.clipboard.writeText(shareUrlInput.value);
  notify('🔒 E2EE Invite link copied!', 'success');
});

copyModalLinkBtn.addEventListener('click', () => {
  navigator.clipboard.writeText(modalShareUrlInput.value);
  notify('🔒 Invite link copied!', 'success');
});

addDeviceBtn.addEventListener('click', () => quickPairModal.classList.toggle('hidden'));
closeQuickPairBtn.addEventListener('click', () => quickPairModal.classList.add('hidden'));
disconnectBtn.addEventListener('click', () => mesh.disconnectAll());

// PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  installPwaBtn.classList.remove('hidden');
});

installPwaBtn.addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  if (outcome === 'accepted') installPwaBtn.classList.add('hidden');
  deferredPrompt = null;
});

window.addEventListener('DOMContentLoaded', initApp);
