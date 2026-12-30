import {
  classifyFile,
  getExtension,
  getMimeType,
  naturalCompare,
} from './mediaTypes.js';
import {
  loadPersistedHandles,
  persistHandleRoot,
  removePersistedHandleRoot,
} from './storage.js';

/**
 * Built-in demo library & simulated mounted removable USB drive
 * so users can explore nested folder trees, high-res photos, low-res BMP/PNG,
 * animated GIFs, and external video launching immediately on first run.
 */
function createDemoRoots() {
  const now = Date.now();
  const day = 86400000;

  const sampleLibraryTree = {
    name: 'Sample Library',
    folders: [
      {
        name: 'Landscapes',
        folders: [
          {
            name: 'Coastal & Twilight',
            folders: [],
            files: [
              {
                name: 'coastal-lighthouse.jpg',
                url: './sample-media/coastal-lighthouse.jpg',
                size: 318420,
                lastModified: now - day * 2,
                width: 1248,
                height: 832,
              },
              {
                name: 'lighthouse-beacon.gif',
                url: './sample-media/lighthouse-beacon.gif',
                size: 1642800,
                lastModified: now - day * 1,
                width: 720,
                height: 480,
                animated: true,
              },
              {
                name: 'ocean-storm-4k.mp4',
                url: './sample-media/ocean-storm-poster.jpg',
                posterUrl: './sample-media/ocean-storm-poster.jpg',
                size: 48240000,
                lastModified: now - day * 1,
                duration: '01:42',
                isDemoVideo: true,
              },
            ],
          },
        ],
        files: [
          {
            name: 'alpine-dawn.jpg',
            url: './sample-media/alpine-dawn.jpg',
            size: 294110,
            lastModified: now - day * 5,
            width: 1344,
            height: 756,
          },
          {
            name: 'redwood-canopy.jpg',
            url: './sample-media/redwood-canopy.jpg',
            size: 356900,
            lastModified: now - day * 4,
            width: 756,
            height: 1344,
          },
          {
            name: 'alpine-timelapse.webm',
            url: './sample-media/alpine-timelapse-poster.jpg',
            posterUrl: './sample-media/alpine-timelapse-poster.jpg',
            size: 31450000,
            lastModified: now - day * 3,
            duration: '00:54',
            isDemoVideo: true,
          },
        ],
      },
      {
        name: 'Architecture & Craft',
        folders: [],
        files: [
          {
            name: 'museum-daylight.png',
            url: './sample-media/museum-daylight.png',
            size: 1420300,
            lastModified: now - day * 7,
            width: 1152,
            height: 864,
          },
          {
            name: 'kyoto-rain.jpg',
            url: './sample-media/kyoto-rain.jpg',
            size: 312400,
            lastModified: now - day * 6,
            width: 864,
            height: 1152,
          },
          {
            name: 'ceramic-studio.png',
            url: './sample-media/ceramic-studio.png',
            size: 1218500,
            lastModified: now - day * 5,
            width: 1024,
            height: 1024,
          },
        ],
      },
      {
        name: 'Animations & Low-Res',
        folders: [],
        files: [
          {
            name: 'lighthouse-beacon.gif',
            url: './sample-media/lighthouse-beacon.gif',
            size: 1642800,
            lastModified: now - day * 1,
            width: 720,
            height: 480,
            animated: true,
          },
          {
            name: 'kyoto-lanterns.gif',
            url: './sample-media/kyoto-lanterns.gif',
            size: 1384500,
            lastModified: now - day * 2,
            width: 540,
            height: 720,
            animated: true,
          },
          {
            name: 'ceramic-study-small.bmp',
            url: './sample-media/ceramic-study-small.bmp',
            size: 388854,
            lastModified: now - day * 9,
            width: 360,
            height: 360,
          },
          {
            name: 'lighthouse-thumbnail.png',
            url: './sample-media/lighthouse-thumbnail.png',
            size: 112400,
            lastModified: now - day * 8,
            width: 320,
            height: 214,
          },
        ],
      },
    ],
    files: [
      {
        name: 'alpine-dawn.jpg',
        url: './sample-media/alpine-dawn.jpg',
        size: 294110,
        lastModified: now - day * 5,
        width: 1344,
        height: 756,
      },
      {
        name: 'kyoto-rain.jpg',
        url: './sample-media/kyoto-rain.jpg',
        size: 312400,
        lastModified: now - day * 4,
        width: 864,
        height: 1152,
      },
      {
        name: 'museum-daylight.png',
        url: './sample-media/museum-daylight.png',
        size: 1420300,
        lastModified: now - day * 3,
        width: 1152,
        height: 864,
      },
      {
        name: 'redwood-canopy.jpg',
        url: './sample-media/redwood-canopy.jpg',
        size: 356900,
        lastModified: now - day * 3,
        width: 756,
        height: 1344,
      },
      {
        name: 'coastal-lighthouse.jpg',
        url: './sample-media/coastal-lighthouse.jpg',
        size: 318420,
        lastModified: now - day * 2,
        width: 1248,
        height: 832,
      },
      {
        name: 'ceramic-studio.png',
        url: './sample-media/ceramic-studio.png',
        size: 1218500,
        lastModified: now - day * 2,
        width: 1024,
        height: 1024,
      },
      {
        name: 'lighthouse-beacon.gif',
        url: './sample-media/lighthouse-beacon.gif',
        size: 1642800,
        lastModified: now - day * 1,
        width: 720,
        height: 480,
        animated: true,
      },
      {
        name: 'ceramic-study-small.bmp',
        url: './sample-media/ceramic-study-small.bmp',
        size: 388854,
        lastModified: now - day * 6,
        width: 360,
        height: 360,
      },
      {
        name: 'alpine-timelapse.mp4',
        url: './sample-media/alpine-timelapse-poster.jpg',
        posterUrl: './sample-media/alpine-timelapse-poster.jpg',
        size: 31450000,
        lastModified: now - day * 1,
        duration: '00:54',
        isDemoVideo: true,
      },
    ],
  };

  const removableDemoTree = {
    name: 'USB Drive (Demo)',
    folders: [
      {
        name: 'DCIM',
        folders: [
          {
            name: '100_KYOTO',
            folders: [],
            files: [
              {
                name: 'DSCF0412.jpg',
                url: './sample-media/kyoto-rain.jpg',
                size: 312400,
                lastModified: now - day * 10,
                width: 864,
                height: 1152,
              },
              {
                name: 'DSCF0419_lanterns.gif',
                url: './sample-media/kyoto-lanterns.gif',
                size: 1384500,
                lastModified: now - day * 10,
                width: 540,
                height: 720,
                animated: true,
              },
              {
                name: 'DSCF0422_street_clip.mov',
                url: './sample-media/ocean-storm-poster.jpg',
                posterUrl: './sample-media/ocean-storm-poster.jpg',
                size: 74120000,
                lastModified: now - day * 10,
                duration: '02:18',
                isDemoVideo: true,
              },
            ],
          },
          {
            name: '101_PACIFIC',
            folders: [],
            files: [
              {
                name: 'IMG_8801.jpg',
                url: './sample-media/coastal-lighthouse.jpg',
                size: 318420,
                lastModified: now - day * 8,
                width: 1248,
                height: 832,
              },
              {
                name: 'IMG_8804.jpg',
                url: './sample-media/redwood-canopy.jpg',
                size: 356900,
                lastModified: now - day * 8,
                width: 756,
                height: 1344,
              },
            ],
          },
        ],
        files: [],
      },
    ],
    files: [
      {
        name: 'backup-thumbnail.png',
        url: './sample-media/lighthouse-thumbnail.png',
        size: 112400,
        lastModified: now - day * 12,
        width: 320,
        height: 214,
      },
    ],
  };

  return [
    {
      id: 'demo-local',
      name: 'Sample Library',
      source: 'demo',
      kind: 'local',
      removable: false,
      status: 'ready',
      tree: sampleLibraryTree,
    },
    {
      id: 'demo-usb',
      name: 'USB Drive (Demo)',
      source: 'demo',
      kind: 'removable',
      removable: true,
      status: 'ready',
      tree: removableDemoTree,
    },
  ];
}

export class FileSystemManager {
  constructor() {
    this.roots = createDemoRoots();
    this.objectUrlCache = new Map();
    this.fsaSupported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;
  }

  async init() {
    const persisted = await loadPersistedHandles();
    for (const rec of persisted) {
      if (!rec.handle) continue;
      let status = 'needs-permission';
      try {
        const perm = await rec.handle.queryPermission({ mode: 'read' });
        status = perm === 'granted' ? 'ready' : 'needs-permission';
      } catch {
        status = 'disconnected';
      }
      this.roots.push({
        id: rec.id,
        name: rec.name || rec.handle.name,
        source: 'fsa',
        kind: rec.kind || 'local',
        removable: rec.kind === 'removable',
        status,
        handle: rec.handle,
      });
    }
    return this.roots;
  }

  getRoots() {
    return this.roots;
  }

  getRootById(id) {
    return this.roots.find((r) => r.id === id) || null;
  }

  /**
   * Opens the OS native directory picker (supports local folders and mounted USB/SD removable drives).
   */
  async mountNativeFolder({ removable = false } = {}) {
    if (!this.fsaSupported) {
      return { unsupported: true };
    }
    try {
      const handle = await window.showDirectoryPicker({
        id: removable ? 'pwa-viewer-removable' : 'pwa-viewer-local',
        mode: 'read',
      });

      // Check if an identical root is already mounted
      for (const existing of this.roots) {
        if (existing.source === 'fsa' && existing.handle) {
          try {
            if (await existing.handle.isSameEntry(handle)) {
              existing.status = 'ready';
              return { root: existing, alreadyMounted: true };
            }
          } catch {
            // ignore disconnected handle comparison errors
          }
        }
      }

      const id = `fsa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const root = {
        id,
        name: handle.name,
        source: 'fsa',
        kind: removable ? 'removable' : 'local',
        removable,
        status: 'ready',
        handle,
      };
      this.roots.push(root);
      await persistHandleRoot({
        id,
        name: root.name,
        kind: root.kind,
        handle,
        addedAt: Date.now(),
      });
      return { root };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { cancelled: true };
      }
      throw err;
    }
  }

  /**
   * Fallback folder mount using <input type="file" webkitdirectory> for browsers without File System Access API.
   */
  mountWebkitFiles(fileList, { removable = false } = {}) {
    const files = Array.from(fileList || []);
    if (!files.length) return null;

    const firstRel = files[0].webkitRelativePath || files[0].name;
    const rootName = firstRel.includes('/') ? firstRel.split('/')[0] : 'Selected Folder';
    const tree = { name: rootName, folders: [], files: [] };

    const getOrCreateFolder = (parent, segName) => {
      let folder = parent.folders.find((f) => f.name === segName);
      if (!folder) {
        folder = { name: segName, folders: [], files: [] };
        parent.folders.push(folder);
      }
      return folder;
    };

    for (const file of files) {
      const rel = file.webkitRelativePath || file.name;
      const parts = rel.split('/').filter(Boolean);
      const subParts = parts.length > 1 ? parts.slice(1, -1) : [];
      const filename = parts[parts.length - 1] || file.name;
      if (classifyFile(filename) === 'unsupported') continue;

      let cursor = tree;
      for (const seg of subParts) {
        cursor = getOrCreateFolder(cursor, seg);
      }
      cursor.files.push({
        name: filename,
        file,
        size: file.size,
        lastModified: file.lastModified,
      });
    }

    const id = `webkit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const root = {
      id,
      name: rootName,
      source: 'webkit',
      kind: removable ? 'removable' : 'local',
      removable,
      status: 'ready',
      tree,
    };
    this.roots.push(root);
    return root;
  }

  async unmountRoot(id) {
    const idx = this.roots.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    const root = this.roots[idx];
    if (root.source === 'demo') return false;
    this.roots.splice(idx, 1);
    if (root.source === 'fsa') {
      await removePersistedHandleRoot(id);
    }
    return true;
  }

  async ensureRootPermission(root, interactive = true) {
    if (root.source !== 'fsa' || !root.handle) return true;
    try {
      const current = await root.handle.queryPermission({ mode: 'read' });
      if (current === 'granted') {
        root.status = 'ready';
        return true;
      }
      if (!interactive) {
        root.status = 'needs-permission';
        return false;
      }
      const next = await root.handle.requestPermission({ mode: 'read' });
      root.status = next === 'granted' ? 'ready' : 'needs-permission';
      return next === 'granted';
    } catch (err) {
      root.status = 'disconnected';
      return false;
    }
  }

  /**
   * Lists subfolders and compatible media files inside (rootId, pathSegments).
   */
  async readDirectory(rootId, pathSegments = [], { showHidden = false, interactive = true } = {}) {
    const root = this.getRootById(rootId);
    if (!root) {
      throw new Error('Selected drive or folder is no longer available.');
    }

    if (root.source === 'demo' || root.source === 'webkit') {
      let node = root.tree;
      for (const seg of pathSegments) {
        const next = node.folders.find((f) => f.name === seg);
        if (!next) throw new Error(`Folder "${seg}" was not found.`);
        node = next;
      }

      const folders = node.folders
        .filter((f) => showHidden || !f.name.startsWith('.'))
        .map((f) => ({
          name: f.name,
          path: [...pathSegments, f.name],
          itemCount: f.files.length + f.folders.length,
          folderCount: f.folders.length,
          mediaCount: f.files.length,
          coverUrl: this._findFirstPreviewUrl(f),
        }))
        .sort((a, b) => naturalCompare(a.name, b.name));

      const files = [];
      for (const f of node.files) {
        if (!showHidden && f.name.startsWith('.')) continue;
        const kind = classifyFile(f.name);
        if (kind === 'unsupported') continue;
        const ext = getExtension(f.name);
        files.push({
          id: `${rootId}/${[...pathSegments, f.name].join('/')}`,
          rootId,
          path: [...pathSegments],
          name: f.name,
          ext,
          kind,
          mime: getMimeType(f.name),
          size: f.size || 0,
          lastModified: f.lastModified || 0,
          width: f.width || null,
          height: f.height || null,
          duration: f.duration || null,
          animated: Boolean(f.animated || ext === 'gif'),
          isDemoVideo: Boolean(f.isDemoVideo),
          posterUrl: f.posterUrl || null,
          staticUrl: f.url || null,
          fileObj: f.file || null,
          handle: null,
        });
      }

      return { root, path: [...pathSegments], folders, files };
    }

    // Native File System Access API
    const granted = await this.ensureRootPermission(root, interactive);
    if (!granted) {
      const err = new Error(
        root.status === 'disconnected'
          ? `"${root.name}" appears to be disconnected or unmounted. Reconnect the drive and try again.`
          : `Permission is required to read "${root.name}".`
      );
      err.code = root.status === 'disconnected' ? 'DISCONNECTED' : 'NEEDS_PERMISSION';
      throw err;
    }

    let dirHandle = root.handle;
    try {
      for (const seg of pathSegments) {
        dirHandle = await dirHandle.getDirectoryHandle(seg);
      }
    } catch (err) {
      root.status = err.name === 'NotFoundError' ? 'ready' : 'disconnected';
      throw new Error(`Could not open folder "${pathSegments.join('/')}".`);
    }

    const folders = [];
    const files = [];

    try {
      for await (const [name, entry] of dirHandle.entries()) {
        if (!showHidden && name.startsWith('.')) continue;

        if (entry.kind === 'directory') {
          folders.push({
            name,
            path: [...pathSegments, name],
            itemCount: null,
            folderCount: null,
            mediaCount: null,
            coverUrl: null,
            handle: entry,
          });
        } else if (entry.kind === 'file') {
          const kind = classifyFile(name);
          if (kind === 'unsupported') continue;
          let size = 0;
          let lastModified = 0;
          let fileObj = null;
          try {
            fileObj = await entry.getFile();
            size = fileObj.size;
            lastModified = fileObj.lastModified;
          } catch {
            // keep defaults if metadata read fails
          }
          const ext = getExtension(name);
          files.push({
            id: `${rootId}/${[...pathSegments, name].join('/')}`,
            rootId,
            path: [...pathSegments],
            name,
            ext,
            kind,
            mime: getMimeType(name),
            size,
            lastModified,
            width: null,
            height: null,
            duration: null,
            animated: ext === 'gif',
            handle: entry,
            fileObj,
            staticUrl: null,
          });
        }
      }
    } catch (err) {
      root.status = 'disconnected';
      const e = new Error(
        `Unable to read "${root.name}". If this is a removable drive, check that it is still mounted.`
      );
      e.code = 'DISCONNECTED';
      throw e;
    }

    folders.sort((a, b) => naturalCompare(a.name, b.name));
    return { root, path: [...pathSegments], folders, files };
  }

  /**
   * Lists immediate child directories for sidebar tree expansion.
   */
  async listSubfolders(rootId, pathSegments = [], showHidden = false) {
    const root = this.getRootById(rootId);
    if (!root) return [];

    if (root.source === 'demo' || root.source === 'webkit') {
      let node = root.tree;
      for (const seg of pathSegments) {
        const next = node.folders.find((f) => f.name === seg);
        if (!next) return [];
        node = next;
      }
      return node.folders
        .filter((f) => showHidden || !f.name.startsWith('.'))
        .map((f) => ({
          name: f.name,
          path: [...pathSegments, f.name],
          hasChildren: f.folders.some((sub) => showHidden || !sub.name.startsWith('.')),
        }))
        .sort((a, b) => naturalCompare(a.name, b.name));
    }

    if (root.source === 'fsa' && root.handle) {
      try {
        const perm = await root.handle.queryPermission({ mode: 'read' });
        if (perm !== 'granted') return [];
        let dir = root.handle;
        for (const seg of pathSegments) {
          dir = await dir.getDirectoryHandle(seg);
        }
        const subs = [];
        for await (const [name, entry] of dir.entries()) {
          if (entry.kind === 'directory' && (showHidden || !name.startsWith('.'))) {
            subs.push({
              name,
              path: [...pathSegments, name],
              hasChildren: true, // lazy-expanded on click
            });
          }
        }
        return subs.sort((a, b) => naturalCompare(a.name, b.name));
      } catch {
        return [];
      }
    }
    return [];
  }

  _findFirstPreviewUrl(folderNode) {
    for (const f of folderNode.files || []) {
      const kind = classifyFile(f.name);
      if (kind === 'image') {
        if (f.url) return f.url;
        if (f.file) return this.getOrCreateBlobUrl(`webkit-preview:${f.name}:${f.size}`, f.file);
      }
      if (kind === 'video' && f.posterUrl) return f.posterUrl;
    }
    for (const sub of folderNode.folders || []) {
      const nested = this._findFirstPreviewUrl(sub);
      if (nested) return nested;
    }
    return null;
  }

  getOrCreateBlobUrl(key, fileOrBlob) {
    if (this.objectUrlCache.has(key)) {
      return this.objectUrlCache.get(key);
    }
    const url = URL.createObjectURL(fileOrBlob);
    this.objectUrlCache.set(key, url);
    return url;
  }

  /**
   * Resolves a displayable URL (preserves native animated GIF playback without re-encoding).
   */
  async getFileUrl(item) {
    if (item.staticUrl) return item.staticUrl;
    if (this.objectUrlCache.has(item.id)) return this.objectUrlCache.get(item.id);
    const file = await this.getFileObject(item);
    if (!file) return null;
    return this.getOrCreateBlobUrl(item.id, file);
  }

  async getFileObject(item) {
    if (item.fileObj) return item.fileObj;
    if (item.handle) {
      const file = await item.handle.getFile();
      item.fileObj = file;
      return file;
    }
    if (item.staticUrl) {
      const res = await fetch(item.staticUrl);
      const blob = await res.blob();
      return new File([blob], item.name, { type: item.mime || blob.type });
    }
    return null;
  }

  /**
   * Periodically prune old blob URLs if cache grows huge while keeping active view fast.
   */
  clearUnusedUrls(activeIds = new Set()) {
    if (this.objectUrlCache.size < 160) return;
    for (const [key, url] of this.objectUrlCache.entries()) {
      if (!activeIds.has(key)) {
        URL.revokeObjectURL(url);
        this.objectUrlCache.delete(key);
      }
    }
  }
}
