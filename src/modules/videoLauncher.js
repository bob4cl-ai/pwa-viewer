/**
 * External Video Viewer Manager.
 *
 * Videos appear in the gallery alongside images, are excluded from the built-in
 * image viewer, and are launched via an external viewer chosen by the user in
 * Settings (OS App Chooser / Web Share Sheet, OS Default Handler, installed
 * native players, or other installed PWAs via URL / custom protocol scheme).
 */

const WEB_SHARE_VIDEO_EXTS = new Set(['mp4', 'm4v', 'webm', 'ogv', 'ogm', 'mpeg', 'mpg']);

export const BUILTIN_VIDEO_APPS = [
  {
    id: 'system-chooser',
    name: 'System App Chooser (Share Sheet)',
    category: 'OS & Installed PWAs',
    description:
      'Recommended for local & USB files on Android/ChromeOS — hands the real video file to VLC, MX, or installed PWAs.',
    mode: 'web-share',
    builtin: true,
  },
  {
    id: 'os-default',
    name: 'OS Default Video Handler',
    category: 'System',
    description:
      'Opens the video in a browser/OS media tab or hands it off to your default player.',
    mode: 'blob-tab',
    builtin: true,
  },
  {
    id: 'vlc-protocol',
    name: 'VLC Media Player',
    category: 'Installed App',
    description:
      'Uses OS file handoff for local/USB videos (since VLC cannot read browser blob: URLs) and vlc:// for network streams.',
    mode: 'protocol',
    urlTemplate: 'vlc://{rawUrl}',
    builtin: true,
  },
  {
    id: 'mpv-protocol',
    name: 'mpv / IINA Player',
    category: 'Installed App',
    description:
      'Uses OS file handoff for local/USB videos and mpv:// custom scheme for HTTP/HTTPS streams.',
    mode: 'protocol',
    urlTemplate: 'mpv://{rawUrl}',
    builtin: true,
  },
  {
    id: 'android-mx',
    name: 'Android Video Intent (MX / Nova / VLC)',
    category: 'Android App',
    description: 'Shares the real video file to installed Android video players via the OS chooser.',
    mode: 'android-intent',
    builtin: true,
  },
];

function prepareShareableFile(fileObj, item) {
  if (!fileObj) return null;
  // Ensure a clean standard video MIME type when OS/filesystem returns empty MIME
  const desiredMime =
    fileObj.type && fileObj.type.startsWith('video/')
      ? fileObj.type
      : item.ext === 'm4v'
        ? 'video/mp4'
        : item.mime || 'video/mp4';

  if (fileObj.type === desiredMime) return fileObj;
  try {
    return new File([fileObj], fileObj.name || item.name, {
      type: desiredMime,
      lastModified: fileObj.lastModified || item.lastModified || Date.now(),
    });
  } catch {
    return fileObj;
  }
}

export class VideoLauncher {
  constructor() {
    this.detectedRelatedApps = [];
  }

  /**
   * Uses navigator.getInstalledRelatedApps() where supported to discover
   * installed related PWAs or platform companion apps.
   */
  async scanInstalledApps() {
    if (typeof navigator.getInstalledRelatedApps !== 'function') {
      return { supported: false, apps: [] };
    }
    try {
      const related = await navigator.getInstalledRelatedApps();
      this.detectedRelatedApps = (related || []).map((app, idx) => ({
        id: `related-${idx}-${app.id || app.url || 'app'}`,
        name: app.id || app.url || `Installed App #${idx + 1}`,
        category: `Detected (${app.platform || 'PWA'})`,
        description: app.url || 'Detected via Installed Related Apps API',
        mode: app.url ? 'pwa-url' : 'web-share',
        urlTemplate: app.url ? `${app.url}?media={url}` : '',
        builtin: false,
        detected: true,
      }));
      return { supported: true, apps: this.detectedRelatedApps };
    } catch {
      return { supported: false, apps: [] };
    }
  }

  getAllApps(customApps = []) {
    return [...BUILTIN_VIDEO_APPS, ...this.detectedRelatedApps, ...(customApps || [])];
  }

  getSelectedApp(selectedId, customApps = []) {
    const all = this.getAllApps(customApps);
    return all.find((a) => a.id === selectedId) || BUILTIN_VIDEO_APPS[0];
  }

  async _tryWebShareFile(fileObj, item, app) {
    if (!fileObj || !navigator.share || !navigator.canShare) {
      return { supported: false };
    }
    const shareFile = prepareShareableFile(fileObj, item);
    if (!shareFile) return { supported: false };

    try {
      // Pass ONLY { files } (no extra title/text) so video players like VLC receive a pure single media file
      if (!navigator.canShare({ files: [shareFile] })) {
        return {
          supported: false,
          unsupportedExt: !WEB_SHARE_VIDEO_EXTS.has((item.ext || '').toLowerCase()),
        };
      }
      await navigator.share({ files: [shareFile] });
      return { launched: true, app, method: 'web-share' };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { cancelled: true, app };
      }
      return {
        supported: false,
        errorName: err?.name || 'Error',
        errorMessage: err?.message || '',
      };
    }
  }

  /**
   * Launches a video item via the configured external viewer.
   * Returns a structured status object so the UI can show clean feedback or a handoff dialog.
   */
  async launchVideo(item, fileSystem, settings) {
    const app = this.getSelectedApp(settings.externalVideoAppId, settings.customVideoApps);

    // Never send demo placeholder videos (which only bundle a poster image) to VLC or OS share!
    if (item.isDemoVideo) {
      return {
        needsHandoffDialog: true,
        app,
        item,
        fileUrl: null,
        reason: `"${item.name}" is a built-in demo entry (poster preview only, no video stream). Mount a real local folder or USB drive from the sidebar to play your own video files in "${app.name}".`,
      };
    }

    // Use cached File synchronously if available so navigator.share keeps user-gesture activation
    let fileObj = item.fileObj || null;
    if (!fileObj) {
      try {
        fileObj = await fileSystem.getFileObject(item);
      } catch {
        fileObj = null;
      }
    }

    let fileUrl = null;
    try {
      fileUrl = await fileSystem.getFileUrl(item);
    } catch {
      fileUrl = null;
    }

    const isLocalBlob = !fileUrl || fileUrl.startsWith('blob:');

    // Mode 1 & 3: Web Share API / Android Video Intent (hands real file bytes to VLC, MX, installed PWAs)
    if (app.mode === 'web-share' || app.mode === 'android-intent') {
      const shareRes = await this._tryWebShareFile(fileObj, item, app);
      if (shareRes.launched || shareRes.cancelled) return shareRes;

      const reason = shareRes.unsupportedExt
        ? `Chrome's OS Share Sheet only permits direct file handoff for MP4, M4V, WebM, OGV, and MPEG videos (not .${(item.ext || '').toUpperCase()}). Save/open the file below to play it in VLC or your external player.`
        : shareRes.errorName === 'InvalidStateError'
          ? 'Another share request is already active. Finish or dismiss the current share sheet before opening another video.'
          : 'This browser does not allow direct OS file sharing for this video. Use "Open in New Tab" or "Save & Open in External App" below.';

      return {
        needsHandoffDialog: true,
        app,
        item,
        fileUrl,
        reason,
      };
    }

    // Mode 2: Custom Protocol (vlc://, mpv://) or External PWA URL
    if ((app.mode === 'protocol' || app.mode === 'pwa-url') && app.urlTemplate) {
      // CRITICAL: Native players like VLC & external PWAs CANNOT read browser-internal blob: URLs!
      // Sending vlc://blob:... causes VLC to fail with "file cannot be played" / "multiple media cannot be played".
      if (isLocalBlob) {
        const shareRes = await this._tryWebShareFile(fileObj, item, app);
        if (shareRes.launched || shareRes.cancelled) return shareRes;

        const reason = shareRes.unsupportedExt
          ? `Native apps like ${app.name} cannot open browser-sandboxed local blob: links via ${app.urlTemplate.split('://')[0]}://, and Chrome's Share Sheet restricts .${(item.ext || '').toUpperCase()} files. Use "Save / Open in External App" below or open the file from your device Files app in ${app.name}.`
          : `External apps like ${app.name} cannot directly read browser-sandboxed local blob: URLs via custom URL schemes (only HTTP/HTTPS streams work with ${app.urlTemplate.split('://')[0]}://). Use "Save / Hand Off to OS" below or switch to System App Chooser on Android/ChromeOS.`;

        return {
          needsHandoffDialog: true,
          app,
          item,
          fileUrl,
          reason,
        };
      }

      const encodedUrl = encodeURIComponent(fileUrl);
      const encodedName = encodeURIComponent(item.name);
      const targetUrl = app.urlTemplate
        .replace('{rawUrl}', fileUrl)
        .replace('{url}', encodedUrl)
        .replace('{name}', encodedName);

      if (app.mode === 'pwa-url') {
        const win = window.open(targetUrl, '_blank', 'noopener,noreferrer');
        return {
          launched: Boolean(win),
          app,
          targetUrl,
          needsHandoffDialog: !win,
          item,
          fileUrl,
          reason: !win ? 'Popup blocked while opening external PWA.' : undefined,
        };
      }

      const a = document.createElement('a');
      a.href = targetUrl;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return {
        launched: true,
        app,
        targetUrl,
        method: 'protocol',
      };
    }

    // Mode 4: OS Default Handler (open playable blob in new tab)
    if (fileUrl) {
      const win = window.open(fileUrl, '_blank', 'noopener,noreferrer');
      if (win) {
        return { launched: true, app, method: 'blob-tab' };
      }
    }

    return {
      needsHandoffDialog: true,
      app,
      item,
      fileUrl,
      reason: `Ready to hand "${item.name}" off to "${app.name}".`,
    };
  }
}
