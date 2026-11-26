# CopyPaste P2P 📋

> Free, browser-to-browser P2P clipboard synchronizer and file sharing web application inspired by `copypast.me`. 
> Runs 100% on **GitHub Pages** with **$0 hosting and zero server requirements**.

---

## ✨ Features

- **No Sign-Up or App Installation**: Runs purely in any modern web browser (Chrome, Safari, Firefox, Edge, iOS & Android).
- **Instant Device Pairing**:
  - Scan QR code directly with your phone.
  - Or enter a simple 6-digit PIN code.
  - Or copy and share the one-click pairing link.
- **Real-Time Clipboard Sync**: Type or paste passwords, code blocks, links, or text — it syncs immediately to the other device.
- **Drag-and-Drop File Transfers**: Send images, PDFs, videos, and documents peer-to-peer with no size caps.
- **Private & Direct (WebRTC)**: End-to-end encrypted direct data channel between the two devices. No files or text touch any intermediary storage or database.
- **100% Free**: Uses standard WebRTC and public STUN servers.

---

## 🚀 How to Host for Free on GitHub Pages

1. **Push this repository to GitHub**:
   ```bash
   git init
   git add .
   git commit -m "Initial commit of CopyPaste P2P"
   git branch -M main
   git remote add origin https://github.com/<YOUR-USERNAME>/<YOUR-REPO-NAME>.git
   git push -u origin main
   ```

2. **Enable GitHub Pages**:
   - Go to your repository on GitHub.
   - Click **Settings** $\rightarrow$ **Pages** (in the left sidebar).
   - Under **Build and deployment** > **Source**, choose **Deploy from a branch**.
   - Select `main` branch and `/ (root)` folder.
   - Click **Save**.

3. **Open the live URL**:
   Your site will be live within 1–2 minutes at:
   `https://<YOUR-USERNAME>.github.io/<YOUR-REPO-NAME>/`

---

## 📱 How to Use It Between 2 Devices

1. Open the website on **Device 1** (e.g., your laptop).
2. Open the website on **Device 2** (e.g., your phone) by either:
   - Scanning the on-screen QR code with your phone camera, or
   - Typing the 6-digit code shown on the other device and tapping **Connect**.
3. Once paired, you can:
   - Type or paste into the **Clipboard** tab $\rightarrow$ tap **Copy Received to Clipboard** on your other device.
   - Drag or select files in the **File Transfer** tab $\rightarrow$ download them directly on the other device.
