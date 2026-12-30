# PWA Viewer

A fast, offline-first, **strictly read-only Progressive Web App (PWA)** gallery for browsing and viewing image files (`png`, `jpg`, `jpeg`, `bmp`, `gif` including animated GIFs, `webp`, `avif`, `svg`, `ico`, `tiff`) across local folders and mounted removable drives (USB / SD cards), designed for **phone, tablet, and desktop / Chromebook**. It never edits, moves, renames, or deletes files.

## Features

- **Local Folders & Removable Drives**: Mount local directories and connected USB/SD removable drives using the File System Access API (with IndexedDB handle persistence and `webkitdirectory` fallback for browsers without `showDirectoryPicker`).
- **Nested Folder Navigation**: Dive deep into nested folders via gallery folder cards or the expandable sidebar folder tree, and move smoothly up the tree via the **Up (`..`)** button (`Backspace` / `Alt+Up`) or interactive breadcrumbs.
- **Full-Screen Image Viewer**:
  - **Vertical Continuous Scrolling *(default)***: Smooth webpage-like continuous scrolling from image to image with lazy loading and live HUD tracking.
  - **Side-to-Side Swiping**: Switchable in Settings for traditional single-image swipe navigation.
  - **Pinch-to-Zoom**: 2-finger touch pinch-to-zoom and multi-touch touchpad pinch (`wheel` + `ctrlKey` / WebKit `GestureEvent`), plus double-tap/double-click zoom.
  - **4 Configurable Default Zoom Modes**:
    1. **Fit to Width** *(default)*
    2. **Fit (Height & Width)**
    3. **Fit (Reduce Only)** — scales down oversized images without upscaling lower-resolution files
    4. **Actual Size (1:1)**
- **External Video Launcher**: Video files (`mp4`, `webm`, `mkv`, `mov`, `avi`, etc.) display in the gallery with play/external badges, are excluded from the image viewer, and launch via a user-selected external viewer in Settings (OS App Chooser / Web Share Sheet, OS default handler, VLC/mpv protocols, `getInstalledRelatedApps()` detection, or custom installed PWAs/URL schemes).
- **Accelerometer Orientation & Lock Override**: Detects hardware accelerometer sensors (`Accelerometer`, `DeviceMotionEvent`, `DeviceOrientationEvent`) and includes a setting to **Ignore system orientation lock**, rotating the app from raw gravity readings with remapped touch gesture axes.
- **Startup Folder**: Choose to resume in the **Last Used Folder** or always open a configured **Default Startup Folder**.

## Getting Started

```bash
npm install
npm run dev
```

To build for production:

```bash
npm run build
npm run preview
```

## Install as a PWA

Serve the production build over HTTPS (or `localhost`), open in Chrome / Edge / ChromeOS / Android, and click **Install** in the address bar or the top toolbar.
