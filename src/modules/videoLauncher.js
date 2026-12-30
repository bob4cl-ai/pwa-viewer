/**
 * External Video Viewer Manager.
 *
 * Videos appear in the gallery alongside images, are excluded from the built-in
 * image viewer, and are launched via an external viewer chosen by the user in
 * Settings (OS App Chooser / Web Share Sheet, OS Default Handler, installed
 * native players, or other installed PWAs via URL / custom protocol scheme).
 */

export const BUILTIN_VIDEO_APPS = [
  {
    id: 'system-chooser',
    name: 'System App Chooser (Share Sheet)',
    category: 'OS & Installed PWAs',
    description:
      'Opens your device app chooser to launch the video in any installed compatible video app or PWA.',
    mode: 'web-share',
    builtin: true,
  },
  {
    id: 'os-default',
    name: 'OS Default Video Handler',
    category: 'System',
    description:
      'Hands the video file off to your OS/ChromeOS Gallery or default media player.',
    mode: 'blob-tab',
    builtin: true,
  },
  {
    id: 'vlc-protocol',
    name: 'VLC Media Player',
    category: 'Installed App',
    description: 'Launches via vlc:// protocol handler if VLC is registered on this device.',
    mode: 'protocol',
    urlTemplate: 'vlc://{url}',
    builtin: true,
  },
  {
    id: 'mpv-protocol',
    name: 'mpv / IINA Player',
    category: 'Installed App',
    description: 'Launches via mpv:// custom URL scheme if registered on desktop/Chromebook.',
    mode: 'protocol',
    urlTemplate: 'mpv://{url}',
    builtin: true,
  },
  {
    id: 'android-mx',
    name: 'Android Video Intent (MX / Nova / VLC)',
    category: 'Android App',
    description: 'Triggers an Android video intent chooser for installed mobile video apps.',
    mode: 'android-intent',
    builtin: true,
  },
];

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

  /**
   * Launches a video item via the configured external viewer.
   * Returns a structured status object so the UI can show clean feedback or a handoff dialog.
   */
  async launchVideo(item, fileSystem, settings) {
    const app = this.getSelectedApp(settings.externalVideoAppId, settings.customVideoApps);

    // Demo placeholder videos don't carry a 50MB real MP4 stream in-repo;
    // still demonstrate the exact external launch flow transparently.
    let fileObj = null;
    let fileUrl = null;
    try {
      fileObj = await fileSystem.getFileObject(item);
      fileUrl = await fileSystem.getFileUrl(item);
    } catch {
      // handled below
    }

    // Mode 1: Web Share API with files (opens native Android/ChromeOS/Desktop app & PWA picker)
    if (app.mode === 'web-share') {
      if (fileObj && navigator.share && navigator.canShare) {
        try {
          if (navigator.canShare({ files: [fileObj] })) {
            await navigator.share({
              title: item.name,
              files: [fileObj],
            });
            return { launched: true, app, method: 'web-share' };
          }
        } catch (err) {
          if (err && err.name === 'AbortError') {
            return { cancelled: true, app };
          }
        }
      }
      // Graceful fallback dialog when browser does not expose file-level Web Share
      return {
        needsHandoffDialog: true,
        app,
        item,
        fileUrl,
        reason: item.isDemoVideo
          ? `Demo video "${item.name}" is configured to launch in "${app.name}". Mount a local folder or USB drive to hand off your real video files to an external player or installed PWA.`
          : 'This desktop browser does not expose file-level OS Share Sheet handoff directly. Open or save the video below to play it in your external app, or configure a protocol / PWA launcher in Settings.',
      };
    }

    // Mode 2: Custom Protocol (vlc://, mpv://, etc.) or External PWA URL
    if ((app.mode === 'protocol' || app.mode === 'pwa-url') && app.urlTemplate) {
      const encodedUrl = encodeURIComponent(fileUrl || item.name);
      const encodedName = encodeURIComponent(item.name);
      const targetUrl = app.urlTemplate
        .replace('{url}', encodedUrl)
        .replace('{rawUrl}', fileUrl || '')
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

      // Protocol handler launch via hidden anchor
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

    // Mode 3: Android Intent
    if (app.mode === 'android-intent') {
      if (fileObj && navigator.share && navigator.canShare && navigator.canShare({ files: [fileObj] })) {
        try {
          await navigator.share({ title: item.name, files: [fileObj] });
          return { launched: true, app, method: 'web-share' };
        } catch (err) {
          if (err && err.name === 'AbortError') return { cancelled: true, app };
        }
      }
      return {
        needsHandoffDialog: true,
        app,
        item,
        fileUrl,
        reason:
          'Android video intents require an Android browser context. You can open or save the file to launch your external player.',
      };
    }

    // Mode 4: OS Default Handler (open blob in new tab / handoff)
    if (fileUrl && !item.isDemoVideo) {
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
      reason: item.isDemoVideo
        ? `Demo video "${item.name}" is ready to hand off to "${app.name}". Mount a local folder or USB drive to launch your real video files externally.`
        : `Ready to hand "${item.name}" off to "${app.name}".`,
    };
  }
}
