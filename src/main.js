import './styles/tokens.css';
import './styles/app.css';

import { icons } from './modules/icons.js';
import { loadSettings, saveSettings } from './modules/storage.js';
import { FileSystemManager } from './modules/fileSystem.js';
import { OrientationManager } from './modules/orientation.js';
import { VideoLauncher } from './modules/videoLauncher.js';
import { ImageViewer } from './modules/viewer.js';
import { formatFileSize, naturalCompare } from './modules/mediaTypes.js';

const escapeHtml = (str = '') =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

class PwaViewerApp {
  constructor() {
    this.shellEl = document.getElementById('app-viewport-shell');
    this.appEl = document.getElementById('app');
    this.viewerRootEl = document.getElementById('viewer-root');
    this.modalRootEl = document.getElementById('modal-root');
    this.toastRootEl = document.getElementById('toast-root');
    this.fallbackInput = document.getElementById('fallback-folder-input');

    this.settings = loadSettings();
    this.fs = new FileSystemManager();
    this.videoLauncher = new VideoLauncher();
    this.orientation = new OrientationManager(this.shellEl, (state) => {
      this._onOrientationChange(state);
    });
    this.viewer = new ImageViewer(this.viewerRootEl, this.fs, this.orientation, {
      onOpenSettings: () => this.openSettingsModal(),
      onClose: () => {},
      onZoomModeChange: (zoomMode) => {
        this.updateSettings({ defaultZoomMode: zoomMode });
      },
    });

    // App navigation & UI state
    this.currentRootId = 'demo-local';
    this.currentPath = [];
    this.currentData = { folders: [], files: [] };
    this.currentError = null;
    this.isLoading = false;

    this.mediaFilter = 'all'; // 'all' (default) | 'images' | 'videos'
    this.sidebarCollapsedDesktop = false;
    this.sidebarOpenMobile = false;
    this.expandedTreeKeys = new Set(['demo-local', 'demo-usb']);
    this.treeChildrenCache = new Map(); // key -> Array<{name, path, hasChildren}>
    this.pendingFallbackRemovable = false;
    this.deferredInstallPrompt = null;
    this.activeModal = null; // null | 'settings' | 'video-handoff'
    this.showAddAppForm = false;
    this.videoThumbCache = new Map();
  }

  async init() {
    this._registerServiceWorker();
    this._bindPwaEvents();
    this._bindFallbackFolderInput();
    this._bindGlobalShortcuts();

    this.orientation.init({
      autoDetect: this.settings.autoDetectOrientation,
      ignoreSystemLock: this.settings.ignoreOrientationLock,
    });

    await this.fs.init();

    // Determine startup folder (Last Used Folder vs Default Startup Folder)
    const target =
      this.settings.startupMode === 'default-folder'
        ? this.settings.defaultStartupFolder
        : this.settings.lastUsedFolder;

    const validRoot =
      target && this.fs.getRootById(target.rootId) ? target.rootId : this.fs.getRoots()[0].id;
    const targetPath =
      target && target.rootId === validRoot && Array.isArray(target.path) ? [...target.path] : [];

    this._renderLayoutSkeleton();
    await this._preloadTreeRoot(validRoot);
    await this.navigate(validRoot, targetPath, { interactive: false });

    // Handle OS file-handler launch (e.g., opening an image from ChromeOS Files)
    this._initLaunchQueue();
  }

  _registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }
  }

  _bindPwaEvents() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
      this._renderTopbar();
    });
    window.addEventListener('appinstalled', () => {
      this.deferredInstallPrompt = null;
      this._renderTopbar();
      this.showToast('PWA Viewer installed on your device.');
    });
  }

  _initLaunchQueue() {
    if (!('launchQueue' in window) || !window.launchQueue?.setConsumer) return;
    window.launchQueue.setConsumer(async (launchParams) => {
      if (!launchParams?.files?.length) return;
      const launchedImages = [];
      for (const fileHandle of launchParams.files) {
        try {
          const file = await fileHandle.getFile();
          const url = this.fs.getOrCreateBlobUrl(`launch:${file.name}:${file.size}`, file);
          launchedImages.push({
            id: `launch:${file.name}:${file.size}`,
            name: file.name,
            ext: file.name.split('.').pop()?.toLowerCase() || '',
            kind: 'image',
            size: file.size,
            staticUrl: url,
            fileObj: file,
          });
        } catch {
          // ignore unreadable launch file
        }
      }
      if (launchedImages.length) {
        this.viewer.open(launchedImages, 0, this.settings);
      }
    });
  }

  _bindFallbackFolderInput() {
    this.fallbackInput.addEventListener('change', async (e) => {
      const files = e.target.files;
      if (!files || !files.length) return;
      const root = this.fs.mountWebkitFiles(files, {
        removable: this.pendingFallbackRemovable,
      });
      this.fallbackInput.value = '';
      if (root) {
        this.expandedTreeKeys.add(root.id);
        await this._preloadTreeRoot(root.id);
        await this.navigate(root.id, []);
        this.showToast(`Mounted "${root.name}"`);
      }
    });
  }

  _bindGlobalShortcuts() {
    window.addEventListener('keydown', (e) => {
      if (this.activeModal && e.key === 'Escape') {
        e.preventDefault();
        this.closeModal();
        return;
      }
      if (this.viewer.isOpen || this.activeModal) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowUp')) {
        if (this.currentPath.length > 0) {
          e.preventDefault();
          this.navigateUp();
        }
      }
    });
  }

  updateSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);

    if ('autoDetectOrientation' in patch || 'ignoreOrientationLock' in patch) {
      this.orientation.updateConfig({
        autoDetect: this.settings.autoDetectOrientation,
        ignoreSystemLock: this.settings.ignoreOrientationLock,
      });
    }

    this.viewer.applySettings(this.settings);

    if ('showHiddenFiles' in patch) {
      this.treeChildrenCache.clear();
      this.navigate(this.currentRootId, this.currentPath, { interactive: false });
    } else if (
      'gridDensity' in patch ||
      'sortBy' in patch ||
      'showFilenames' in patch ||
      'externalVideoAppId' in patch ||
      'customVideoApps' in patch
    ) {
      this._renderGallery();
      this._renderTopbar();
    }

    if (this.activeModal === 'settings') {
      this._syncSettingsModal('customVideoApps' in patch);
    }
  }

  _onOrientationChange(state) {
    this._renderSidebarFooter(state);
    this.viewer.onOrientationUpdated();
    if (this.activeModal === 'settings') {
      this._syncSettingsModal(false);
    }
  }

  showToast(message, durationMs = 3000) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    this.toastRootEl.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 200ms';
      setTimeout(() => el.remove(), 220);
    }, durationMs);
  }

  // =========================================================================
  // NAVIGATION & DRIVES
  // =========================================================================
  async mountDriveOrFolder(removable = false) {
    if (this.fs.fsaSupported) {
      try {
        const res = await this.fs.mountNativeFolder({ removable });
        if (res.cancelled) return;
        if (res.root) {
          this.expandedTreeKeys.add(res.root.id);
          await this._preloadTreeRoot(res.root.id);
          await this.navigate(res.root.id, []);
          this.showToast(
            res.alreadyMounted
              ? `Switched to mounted "${res.root.name}"`
              : `Mounted ${removable ? 'removable drive' : 'folder'} "${res.root.name}"`
          );
          return;
        }
      } catch (err) {
        this.showToast(err.message || 'Could not mount selected folder.');
        return;
      }
    }

    // Fallback for mobile browsers without File System Access API
    this.pendingFallbackRemovable = removable;
    this.fallbackInput.click();
  }

  async _preloadTreeRoot(rootId) {
    const subs = await this.fs.listSubfolders(rootId, [], this.settings.showHiddenFiles);
    this.treeChildrenCache.set(rootId, subs);
  }

  async _toggleTreeNode(rootId, path) {
    const key = this._treeKey(rootId, path);
    if (this.expandedTreeKeys.has(key)) {
      this.expandedTreeKeys.delete(key);
    } else {
      this.expandedTreeKeys.add(key);
      const subs = await this.fs.listSubfolders(rootId, path, this.settings.showHiddenFiles);
      this.treeChildrenCache.set(key, subs);
    }
    this._renderSidebarTree();
  }

  _treeKey(rootId, path = []) {
    return path.length ? `${rootId}::${path.join('/')}` : rootId;
  }

  async navigate(rootId, pathSegments = [], { interactive = true } = {}) {
    this.isLoading = true;
    this.currentRootId = rootId;
    this.currentPath = [...pathSegments];
    this.currentError = null;
    this.sidebarOpenMobile = false;
    this._syncSidebarClasses();

    // Ensure ancestor tree branches are expanded & loaded for smooth sync
    this.expandedTreeKeys.add(rootId);
    let prefix = [];
    for (const seg of pathSegments) {
      const parentKey = this._treeKey(rootId, prefix);
      this.expandedTreeKeys.add(parentKey);
      if (!this.treeChildrenCache.has(parentKey)) {
        const subs = await this.fs.listSubfolders(rootId, prefix, this.settings.showHiddenFiles);
        this.treeChildrenCache.set(parentKey, subs);
      }
      prefix = [...prefix, seg];
    }

    this._renderTopbar();
    this._renderSidebarTree();

    try {
      const data = await this.fs.readDirectory(rootId, pathSegments, {
        showHidden: this.settings.showHiddenFiles,
        interactive,
      });
      this.currentData = data;
      this.currentError = null;

      // Update tree cache for current folder
      this.treeChildrenCache.set(
        this._treeKey(rootId, pathSegments),
        data.folders.map((f) => ({
          name: f.name,
          path: f.path,
          hasChildren: f.folderCount === null ? true : f.folderCount > 0,
        }))
      );

      // Persist last used folder
      this.settings.lastUsedFolder = { rootId, path: [...pathSegments] };
      saveSettings(this.settings);
    } catch (err) {
      this.currentData = { folders: [], files: [] };
      this.currentError = err;
    } finally {
      this.isLoading = false;
      this._renderTopbar();
      this._renderSidebarTree();
      this._renderGallery();
      const scroller = this.appEl.querySelector('#gallery-scroll');
      if (scroller) scroller.scrollTop = 0;
    }
  }

  navigateUp() {
    if (this.currentPath.length === 0) return;
    this.navigate(this.currentRootId, this.currentPath.slice(0, -1));
  }

  getFolderDisplayLabel(rootId, path = []) {
    const root = this.fs.getRootById(rootId);
    const rootName = root ? root.name : 'Unknown Drive';
    return path.length ? `${rootName} / ${path.join(' / ')}` : rootName;
  }

  // =========================================================================
  // LAYOUT SKELETON & RENDERERS
  // =========================================================================
  _renderLayoutSkeleton() {
    this.appEl.innerHTML = `
      <div class="sidebar-backdrop" id="sidebar-backdrop"></div>
      <aside class="sidebar" id="sidebar" aria-label="Drives and folder navigation">
        <div class="sidebar-brand">
          <div class="brand-mark">
            <img src="./icons/icon-192.png" alt="" class="brand-logo" />
            <div>
              <div class="brand-title">PWA Viewer</div>
              <span class="brand-sub">Read-Only Gallery</span>
            </div>
          </div>
          <button type="button" class="icon-btn" id="sidebar-close-mobile-btn" aria-label="Close navigation drawer" title="Close sidebar">
            ${icons.close(18)}
          </button>
        </div>

        <div class="sidebar-scroll">
          <div>
            <div class="sidebar-section-header">
              <span>Mount Storage</span>
            </div>
            <div class="mount-actions">
              <button type="button" class="mount-btn mount-btn--primary" id="mount-local-btn" title="Open a local folder from this device">
                ${icons.folderPlus(16)}
                <span>Folder</span>
              </button>
              <button type="button" class="mount-btn" id="mount-removable-btn" title="Mount a connected USB drive or SD card">
                ${icons.usb(16)}
                <span>USB / SD</span>
              </button>
            </div>
          </div>

          <div>
            <div class="sidebar-section-header">
              <span>Drives &amp; Folders</span>
            </div>
            <div class="drive-list" id="sidebar-tree"></div>
          </div>
        </div>

        <div class="sidebar-footer" id="sidebar-footer"></div>
      </aside>

      <main class="main-pane">
        <header class="topbar" id="topbar"></header>
        <section class="gallery-scroll" id="gallery-scroll" aria-label="Media gallery"></section>
      </main>
    `;

    this.appEl.querySelector('#sidebar-backdrop').addEventListener('click', () => {
      this.sidebarOpenMobile = false;
      this._syncSidebarClasses();
    });
    this.appEl.querySelector('#sidebar-close-mobile-btn').addEventListener('click', () => {
      if (window.innerWidth <= 960) {
        this.sidebarOpenMobile = false;
      } else {
        this.sidebarCollapsedDesktop = true;
      }
      this._syncSidebarClasses();
    });
    this.appEl.querySelector('#mount-local-btn').addEventListener('click', () => {
      this.mountDriveOrFolder(false);
    });
    this.appEl.querySelector('#mount-removable-btn').addEventListener('click', () => {
      this.mountDriveOrFolder(true);
    });

    this._renderSidebarFooter(this.orientation.getState());
  }

  _syncSidebarClasses() {
    const sb = this.appEl.querySelector('#sidebar');
    const bd = this.appEl.querySelector('#sidebar-backdrop');
    if (!sb || !bd) return;
    sb.classList.toggle('sidebar--collapsed', this.sidebarCollapsedDesktop);
    sb.classList.toggle('sidebar--mobile-open', this.sidebarOpenMobile);
    bd.classList.toggle('sidebar-backdrop--visible', this.sidebarOpenMobile);
  }

  _renderSidebarFooter(orientState) {
    const footer = this.appEl.querySelector('#sidebar-footer');
    if (!footer) return;
    const dotClass =
      orientState.appliedForcedAngle !== 0
        ? 'sensor-dot sensor-dot--override'
        : orientState.hasHardwareSensor
          ? 'sensor-dot sensor-dot--live'
          : 'sensor-dot';
    const label =
      orientState.appliedForcedAngle !== 0
        ? `Override ${orientState.appliedForcedAngle}° (${orientState.orientationLabel})`
        : orientState.hasHardwareSensor
          ? `Sensor · ${orientState.orientationLabel}`
          : `${orientState.orientationLabel} · No Sensor`;

    footer.innerHTML = `
      <div class="sensor-pill" title="Accelerometer orientation status">
        <span style="display:inline-flex;align-items:center;gap:7px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
          <span class="${dotClass}"></span>
          <span>${escapeHtml(label)}</span>
        </span>
        <button type="button" id="footer-open-settings-btn" style="color:var(--accent);font-weight:500;font-size:11.5px;">Config</button>
      </div>
    `;
    footer.querySelector('#footer-open-settings-btn').addEventListener('click', () => {
      this.openSettingsModal();
    });
  }

  _renderSidebarTree() {
    const host = this.appEl.querySelector('#sidebar-tree');
    if (!host) return;
    const roots = this.fs.getRoots();

    const renderBranch = (rootId, path, depth) => {
      const key = this._treeKey(rootId, path);
      if (!this.expandedTreeKeys.has(key)) return '';
      const children = this.treeChildrenCache.get(key) || [];
      if (!children.length) return '';

      return `<div class="tree-children">
        ${children
          .map((child) => {
            const childKey = this._treeKey(rootId, child.path);
            const isExpanded = this.expandedTreeKeys.has(childKey);
            const isActive =
              this.currentRootId === rootId &&
              this.currentPath.length === child.path.length &&
              this.currentPath.every((s, i) => s === child.path[i]);

            return `
              <div class="tree-node">
                <div class="tree-node-row ${isActive ? 'tree-node-row--active' : ''}">
                  <button
                    type="button"
                    class="tree-toggle ${isExpanded ? 'tree-toggle--open' : ''} ${child.hasChildren ? '' : 'tree-toggle--placeholder'}"
                    data-tree-toggle="${escapeHtml(rootId)}"
                    data-tree-path="${escapeHtml(JSON.stringify(child.path))}"
                    aria-label="Toggle folder ${escapeHtml(child.name)}"
                  >${icons.chevronRight(14)}</button>
                  <button
                    type="button"
                    class="tree-node-btn"
                    data-tree-nav="${escapeHtml(rootId)}"
                    data-tree-path="${escapeHtml(JSON.stringify(child.path))}"
                  >
                    <span class="tree-node-icon">${icons.folder(15)}</span>
                    <span class="tree-node-label">${escapeHtml(child.name)}</span>
                  </button>
                </div>
                ${renderBranch(rootId, child.path, depth + 1)}
              </div>
            `;
          })
          .join('')}
      </div>`;
    };

    host.innerHTML = roots
      .map((root) => {
        const isExpanded = this.expandedTreeKeys.has(root.id);
        const isActive = this.currentRootId === root.id && this.currentPath.length === 0;
        const statusBadge =
          root.status === 'needs-permission'
            ? '<span class="drive-badge drive-badge--warn">Unlock</span>'
            : root.status === 'disconnected'
              ? '<span class="drive-badge drive-badge--danger">Unmounted</span>'
              : root.removable
                ? '<span class="drive-badge">USB</span>'
                : '';

        return `
          <div class="tree-node">
            <div class="tree-node-row ${isActive ? 'tree-node-row--active' : ''}">
              <button
                type="button"
                class="tree-toggle ${isExpanded ? 'tree-toggle--open' : ''}"
                data-tree-toggle="${escapeHtml(root.id)}"
                data-tree-path="[]"
                aria-label="Expand ${escapeHtml(root.name)}"
              >${icons.chevronRight(14)}</button>
              <button
                type="button"
                class="tree-node-btn"
                data-tree-nav="${escapeHtml(root.id)}"
                data-tree-path="[]"
              >
                <span class="tree-node-icon">${root.removable ? icons.usb(16) : icons.hardDrive(16)}</span>
                <span class="tree-node-label">${escapeHtml(root.name)}</span>
                ${statusBadge}
              </button>
              ${
                root.source !== 'demo'
                  ? `<button type="button" class="drive-remove-btn" data-unmount-root="${escapeHtml(root.id)}" title="Remove shortcut from sidebar (files on disk are untouched)" aria-label="Remove ${escapeHtml(root.name)} from sidebar">${icons.close(14)}</button>`
                  : ''
              }
            </div>
            ${renderBranch(root.id, [], 1)}
          </div>
        `;
      })
      .join('');

    host.querySelectorAll('[data-tree-toggle]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const rootId = btn.dataset.treeToggle;
        const path = JSON.parse(btn.dataset.treePath || '[]');
        this._toggleTreeNode(rootId, path);
      });
    });

    host.querySelectorAll('[data-tree-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rootId = btn.dataset.treeNav;
        const path = JSON.parse(btn.dataset.treePath || '[]');
        this.navigate(rootId, path);
      });
    });

    host.querySelectorAll('[data-unmount-root]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.unmountRoot;
        const removed = await this.fs.unmountRoot(id);
        if (removed) {
          this.showToast('Storage unmounted.');
          if (this.currentRootId === id) {
            await this.navigate(this.fs.getRoots()[0].id, []);
          } else {
            this._renderSidebarTree();
          }
        }
      });
    });
  }

  _renderTopbar() {
    const topbar = this.appEl.querySelector('#topbar');
    if (!topbar) return;
    const root = this.fs.getRootById(this.currentRootId);
    const rootLabel = root ? root.name : 'Library';
    const canGoUp = this.currentPath.length > 0;

    const crumbs = [
      `<button type="button" class="crumb-btn ${this.currentPath.length === 0 ? 'crumb-btn--current' : ''}" data-crumb-depth="0">
        ${root?.removable ? icons.usb(15) : icons.hardDrive(15)}
        <span>${escapeHtml(rootLabel)}</span>
      </button>`,
    ];

    this.currentPath.forEach((seg, idx) => {
      const isLast = idx === this.currentPath.length - 1;
      crumbs.push(`<span class="crumb-sep">${icons.chevronRight(14)}</span>`);
      crumbs.push(
        `<button type="button" class="crumb-btn ${isLast ? 'crumb-btn--current' : ''}" data-crumb-depth="${idx + 1}">
          <span>${escapeHtml(seg)}</span>
        </button>`
      );
    });

    topbar.innerHTML = `
      <button type="button" class="icon-btn" id="toggle-sidebar-btn" title="Toggle folders sidebar" aria-label="Toggle sidebar">
        ${icons.menu(20)}
      </button>
      <button type="button" class="icon-btn" id="nav-up-btn" ${canGoUp ? '' : 'disabled'} title="Up one folder level (Backspace)" aria-label="Up one folder">
        ${icons.arrowUp(18)}
      </button>

      <nav class="breadcrumbs-wrap" aria-label="Folder path">
        ${crumbs.join('')}
      </nav>

      <div class="topbar-actions">
        <select id="sort-select" class="select-compact hide-on-phone" aria-label="Sort media">
          <option value="name-asc">Name A–Z</option>
          <option value="name-desc">Name Z–A</option>
          <option value="date-desc">Newest</option>
          <option value="size-desc">Largest</option>
        </select>

        <button type="button" class="icon-btn" id="refresh-folder-btn" title="Refresh folder" aria-label="Refresh folder">
          ${icons.refresh(17)}
        </button>

        ${
          this.deferredInstallPrompt
            ? `<button type="button" class="pill-btn pill-btn--accent" id="install-pwa-btn" title="Install PWA Viewer">
                ${icons.download(15)}
                <span class="hide-on-phone">Install</span>
              </button>`
            : ''
        }

        <button type="button" class="icon-btn icon-btn--accent" id="open-settings-btn" title="Settings" aria-label="Open settings">
          ${icons.settings(18)}
        </button>
      </div>
    `;

    topbar.querySelector('#toggle-sidebar-btn').addEventListener('click', () => {
      if (window.innerWidth <= 960) {
        this.sidebarOpenMobile = !this.sidebarOpenMobile;
      } else {
        this.sidebarCollapsedDesktop = !this.sidebarCollapsedDesktop;
      }
      this._syncSidebarClasses();
    });

    topbar.querySelector('#nav-up-btn').addEventListener('click', () => this.navigateUp());

    topbar.querySelectorAll('[data-crumb-depth]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const depth = Number(btn.dataset.crumbDepth);
        this.navigate(this.currentRootId, this.currentPath.slice(0, depth));
      });
    });

    const sortSel = topbar.querySelector('#sort-select');
    if (sortSel) {
      sortSel.value = this.settings.sortBy;
      sortSel.addEventListener('change', (e) => {
        this.updateSettings({ sortBy: e.target.value });
      });
    }

    topbar.querySelector('#refresh-folder-btn').addEventListener('click', () => {
      this.treeChildrenCache.delete(this._treeKey(this.currentRootId, this.currentPath));
      this.navigate(this.currentRootId, this.currentPath);
    });

    const installBtn = topbar.querySelector('#install-pwa-btn');
    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        if (!this.deferredInstallPrompt) return;
        this.deferredInstallPrompt.prompt();
        await this.deferredInstallPrompt.userChoice;
        this.deferredInstallPrompt = null;
        this._renderTopbar();
      });
    }

    topbar.querySelector('#open-settings-btn').addEventListener('click', () => {
      this.openSettingsModal();
    });
  }

  _getSortedFilteredFiles() {
    const raw = [...(this.currentData.files || [])];
    const sortBy = this.settings.sortBy;

    raw.sort((a, b) => {
      if (sortBy === 'name-desc') return naturalCompare(b.name, a.name);
      if (sortBy === 'size-desc') return (b.size || 0) - (a.size || 0);
      if (sortBy === 'date-desc') return (b.lastModified || 0) - (a.lastModified || 0);
      return naturalCompare(a.name, b.name);
    });

    if (this.mediaFilter === 'images') return raw.filter((f) => f.kind === 'image');
    if (this.mediaFilter === 'videos') return raw.filter((f) => f.kind === 'video');
    return raw;
  }

  _renderGallery() {
    const host = this.appEl.querySelector('#gallery-scroll');
    if (!host) return;

    const root = this.fs.getRootById(this.currentRootId);
    const title = this.currentPath.length
      ? this.currentPath[this.currentPath.length - 1]
      : root?.name || 'Gallery';

    if (this.currentError) {
      const needsPerm = this.currentError.code === 'NEEDS_PERMISSION';
      host.innerHTML = `
        <div class="state-card">
          <div class="state-icon">${needsPerm ? icons.folder(24) : icons.usb(24)}</div>
          <h1 class="state-title">${needsPerm ? 'Read-Only Folder Access' : 'Drive Unavailable'}</h1>
          <p class="state-desc">${escapeHtml(this.currentError.message)}${
            needsPerm
              ? ' PWA Viewer is strictly read-only (it never edits or deletes files). Select "Allow on every visit" when Chrome prompts—or install PWA Viewer as an app—so access persists across sessions.'
              : ''
          }</p>
          <div class="inline-row">
            <button type="button" class="pill-btn pill-btn--accent" id="retry-permission-btn">
              ${needsPerm ? 'Allow Read Access' : 'Retry'}
            </button>
            <button type="button" class="pill-btn" id="fallback-demo-btn">Open Sample Library</button>
          </div>
        </div>
      `;
      host.querySelector('#retry-permission-btn').addEventListener('click', () => {
        this.navigate(this.currentRootId, this.currentPath, { interactive: true });
      });
      host.querySelector('#fallback-demo-btn').addEventListener('click', () => {
        this.navigate('demo-local', []);
      });
      return;
    }

    const folders = this.currentData.folders || [];
    const allFiles = this.currentData.files || [];
    const imageCount = allFiles.filter((f) => f.kind === 'image').length;
    const videoCount = allFiles.filter((f) => f.kind === 'video').length;
    const visibleFiles = this._getSortedFilteredFiles();
    const viewerImagesOnly = visibleFiles.filter((f) => f.kind === 'image');
    const selectedVideoApp = this.videoLauncher.getSelectedApp(
      this.settings.externalVideoAppId,
      this.settings.customVideoApps
    );

    const gridClass =
      this.settings.gridDensity === 'compact'
        ? 'media-grid media-grid--compact'
        : this.settings.gridDensity === 'large'
          ? 'media-grid media-grid--large'
          : 'media-grid';

    const countsText = [
      folders.length ? `${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}` : '',
      imageCount ? `${imageCount} ${imageCount === 1 ? 'image' : 'images'}` : '',
      videoCount ? `${videoCount} ${videoCount === 1 ? 'video' : 'videos'}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Empty folder';

    host.innerHTML = `
      <div class="gallery-meta-bar">
        <div class="folder-heading-group">
          <h1 class="folder-title">${escapeHtml(title)}</h1>
          <span class="folder-counts">${escapeHtml(countsText)}</span>
        </div>

        <div class="filter-chips" role="tablist" aria-label="Filter compatible media">
          <button type="button" class="filter-chip ${this.mediaFilter === 'all' ? 'filter-chip--active' : ''}" data-filter="all">
            All (${allFiles.length})
          </button>
          <button type="button" class="filter-chip ${this.mediaFilter === 'images' ? 'filter-chip--active' : ''}" data-filter="images">
            Images (${imageCount})
          </button>
          <button type="button" class="filter-chip ${this.mediaFilter === 'videos' ? 'filter-chip--active' : ''}" data-filter="videos">
            Videos (${videoCount})
          </button>
        </div>
      </div>

      ${
        folders.length
          ? `
        <div class="section-label">Folders</div>
        <div class="folders-grid" id="folders-grid">
          ${folders
            .map(
              (f, idx) => `
            <button type="button" class="folder-card" data-folder-idx="${idx}">
              <div class="folder-thumb">
                ${f.coverUrl ? `<img src="${escapeHtml(f.coverUrl)}" alt="" loading="lazy" />` : icons.folder(24)}
              </div>
              <div class="folder-card-info">
                <div class="folder-card-name">${escapeHtml(f.name)}</div>
                <div class="folder-card-meta">${
                  f.itemCount != null ? `${f.itemCount} items` : 'Open folder'
                }</div>
              </div>
            </button>
          `
            )
            .join('')}
        </div>
      `
          : ''
      }

      ${
        visibleFiles.length
          ? `
        <div class="section-label">Media</div>
        <div class="${gridClass}" id="media-grid">
          ${visibleFiles
            .map((file, idx) => {
              const isVideo = file.kind === 'video';
              const badgeHtml = isVideo
                ? `<span class="type-badge type-badge--video">${icons.film(11)} ${escapeHtml(file.ext)}</span>`
                : file.ext === 'gif'
                  ? `<span class="type-badge type-badge--gif">GIF</span>`
                  : `<span class="type-badge">${escapeHtml(file.ext)}</span>`;

              const dimsText =
                file.width && file.height
                  ? `${file.width}×${file.height}`
                  : isVideo && file.duration
                    ? file.duration
                    : '';

              return `
                <button
                  type="button"
                  class="media-card"
                  data-media-idx="${idx}"
                  aria-label="${isVideo ? 'Open video externally: ' : 'View image: '}${escapeHtml(file.name)}"
                >
                  <div class="media-thumb-box">
                    <img
                      class="media-thumb-img"
                      data-thumb-id="${escapeHtml(file.id)}"
                      alt="${escapeHtml(file.name)}"
                      loading="lazy"
                      decoding="async"
                    />
                    <div class="media-badge-row">
                      ${badgeHtml}
                    </div>
                    ${
                      isVideo
                        ? `
                      <div class="video-play-overlay">
                        <div class="video-play-circle">${icons.play(18)}</div>
                      </div>
                      <div class="video-ext-hint" title="Plays in ${escapeHtml(selectedVideoApp.name)}">
                        ${icons.externalLink(11)}
                        <span>External</span>
                      </div>
                    `
                        : ''
                    }
                  </div>
                  ${
                    this.settings.showFilenames
                      ? `
                    <div class="media-card-caption">
                      <div class="media-card-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</div>
                      <div class="media-card-sub">
                        <span>${escapeHtml(dimsText || file.ext.toUpperCase())}</span>
                        <span>${escapeHtml(formatFileSize(file.size))}</span>
                      </div>
                    </div>
                  `
                      : ''
                  }
                </button>
              `;
            })
            .join('')}
        </div>
      `
          : !folders.length
            ? `
        <div class="state-card">
          <div class="state-icon">${icons.image(24)}</div>
          <h2 class="state-title">No compatible media in this folder</h2>
          <p class="state-desc">Supported images (PNG, JPG, BMP, GIF, WebP, AVIF, SVG) and videos (MP4, WebM, MOV, MKV) appear here automatically.</p>
          <div class="inline-row">
            ${
              this.currentPath.length
                ? '<button type="button" class="pill-btn" id="empty-go-up-btn">Go Up a Folder</button>'
                : ''
            }
            <button type="button" class="pill-btn pill-btn--accent" id="empty-mount-btn">Mount Local Folder</button>
          </div>
        </div>
      `
            : ''
      }
    `;

    // Bind filter chips
    host.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mediaFilter = btn.dataset.filter;
        this._renderGallery();
      });
    });

    // Bind subfolder diving
    host.querySelectorAll('[data-folder-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const folder = folders[Number(btn.dataset.folderIdx)];
        if (folder) this.navigate(this.currentRootId, folder.path);
      });
    });

    // Bind empty state buttons
    host.querySelector('#empty-go-up-btn')?.addEventListener('click', () => this.navigateUp());
    host.querySelector('#empty-mount-btn')?.addEventListener('click', () => this.mountDriveOrFolder(false));

    // Hydrate thumbnails and bind media clicks
    host.querySelectorAll('[data-media-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.mediaIdx);
      const item = visibleFiles[idx];
      const imgEl = btn.querySelector('.media-thumb-img');

      this._hydrateThumbnail(item, imgEl);

      btn.addEventListener('click', () => {
        if (item.kind === 'video') {
          this._handleVideoClick(item);
        } else {
          // Open full-screen image viewer using ONLY images (videos excluded!)
          const imageIdx = viewerImagesOnly.findIndex((x) => x.id === item.id);
          this.viewer.open(viewerImagesOnly, Math.max(0, imageIdx), this.settings);
        }
      });
    });
  }

  async _hydrateThumbnail(item, imgEl) {
    if (!item || !imgEl) return;
    if (item.kind === 'image') {
      const url = await this.fs.getFileUrl(item);
      if (url) imgEl.src = url;
      return;
    }

    // Video thumbnail: use posterUrl if present or extract first video frame via offscreen <video>
    if (item.posterUrl) {
      imgEl.src = item.posterUrl;
      return;
    }
    if (this.videoThumbCache.has(item.id)) {
      imgEl.src = this.videoThumbCache.get(item.id);
      return;
    }

    try {
      const url = await this.fs.getFileUrl(item);
      if (!url) return;
      const vid = document.createElement('video');
      vid.src = url;
      vid.muted = true;
      vid.playsInline = true;
      vid.preload = 'metadata';
      vid.currentTime = 0.5;
      await new Promise((resolve) => {
        const done = () => resolve();
        vid.onloadeddata = done;
        vid.onerror = done;
        setTimeout(done, 1800);
      });
      if (vid.videoWidth && vid.videoHeight) {
        const canvas = document.createElement('canvas');
        canvas.width = 400;
        canvas.height = Math.round((400 * vid.videoHeight) / vid.videoWidth);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        this.videoThumbCache.set(item.id, dataUrl);
        imgEl.src = dataUrl;
      }
    } catch {
      // keep sleek dark video placeholder
    }
  }

  // =========================================================================
  // EXTERNAL VIDEO LAUNCHER FLOW
  // =========================================================================
  async _handleVideoClick(item) {
    if (this._videoLaunchBusy) return;
    this._videoLaunchBusy = true;
    try {
      const result = await this.videoLauncher.launchVideo(item, this.fs, this.settings);
      if (result.cancelled) return;
      if (result.launched && !result.needsHandoffDialog) {
        this.showToast(`Sent "${item.name}" to ${result.app.name}`);
        return;
      }
      this.openVideoHandoffDialog(result);
    } finally {
      setTimeout(() => {
        this._videoLaunchBusy = false;
      }, 400);
    }
  }

  openVideoHandoffDialog(result) {
    this.activeModal = 'video-handoff';
    this.modalRootEl.classList.add('modal--open', 'modal--center');
    this.modalRootEl.setAttribute('aria-hidden', 'false');

    const { item, app, reason, fileUrl } = result;
    this.modalRootEl.innerHTML = `
      <div class="dialog-card" role="dialog" aria-modal="true" aria-labelledby="handoff-title">
        <div class="panel-header">
          <h2 class="panel-title" id="handoff-title">External Video Launch</h2>
          <button type="button" class="icon-btn" id="close-modal-btn" aria-label="Close dialog">${icons.close(18)}</button>
        </div>
        <div class="panel-body">
          <div class="setting-group">
            <div class="setting-label">${escapeHtml(item.name)}</div>
            <div class="setting-help">${escapeHtml(reason)}</div>
          </div>

          <div class="setting-group">
            <div class="setting-row">
              <div>
                <div class="setting-label">Configured Viewer</div>
                <div class="setting-help">${escapeHtml(app.name)} (${escapeHtml(app.category)})</div>
              </div>
              <button type="button" class="pill-btn" id="handoff-change-app-btn">Change App</button>
            </div>
          </div>

          <div class="inline-row" style="justify-content:flex-end;flex-wrap:wrap;">
            ${
              fileUrl && !item.isDemoVideo
                ? `<a class="pill-btn" href="${escapeHtml(fileUrl)}" target="_blank" rel="noopener noreferrer">Open in New Tab</a>
                   <a class="pill-btn pill-btn--accent" href="${escapeHtml(fileUrl)}" download="${escapeHtml(item.name)}">Save / Hand Off to OS</a>`
                : `<button type="button" class="pill-btn pill-btn--accent" id="handoff-ok-btn">Got It</button>`
            }
          </div>
        </div>
      </div>
    `;

    this.modalRootEl.onclick = (e) => {
      if (e.target === this.modalRootEl) this.closeModal();
    };
    this.modalRootEl.querySelector('#close-modal-btn').addEventListener('click', () => this.closeModal());
    this.modalRootEl.querySelector('#handoff-ok-btn')?.addEventListener('click', () => this.closeModal());
    this.modalRootEl.querySelector('#handoff-change-app-btn').addEventListener('click', () => {
      this.openSettingsModal('video-section');
    });
  }

  // =========================================================================
  // SETTINGS DRAWER (Mounts once; updates controls in-place without scroll jump)
  // =========================================================================
  openSettingsModal(scrollToId = null) {
    this.activeModal = 'settings';
    this.modalRootEl.classList.remove('modal--center');
    this.modalRootEl.classList.add('modal--open');
    this.modalRootEl.setAttribute('aria-hidden', 'false');
    this._mountSettingsModal();

    if (scrollToId) {
      requestAnimationFrame(() => {
        this.modalRootEl.querySelector(`#${scrollToId}`)?.scrollIntoView({ behavior: 'smooth' });
      });
    }
  }

  closeModal() {
    this.activeModal = null;
    this.showAddAppForm = false;
    this.modalRootEl.classList.remove('modal--open', 'modal--center');
    this.modalRootEl.setAttribute('aria-hidden', 'true');
    this.modalRootEl.innerHTML = '';
    this.modalRootEl.onclick = null;
  }

  _mountSettingsModal() {
    const s = this.settings;
    const orient = this.orientation.getState();
    const currentFolderLabel = this.getFolderDisplayLabel(this.currentRootId, this.currentPath);
    const defaultFolderLabel =
      s.defaultStartupFolder?.label ||
      this.getFolderDisplayLabel(s.defaultStartupFolder?.rootId, s.defaultStartupFolder?.path);

    this.modalRootEl.innerHTML = `
      <aside class="settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-heading">
        <div class="panel-header">
          <h2 class="panel-title" id="settings-heading">Settings</h2>
          <button type="button" class="icon-btn" id="settings-close-btn" aria-label="Close settings">
            ${icons.close(18)}
          </button>
        </div>

        <div class="panel-body" id="settings-panel-body">
          <!-- 1. DEFAULT ZOOM MODE -->
          <section class="setting-group">
            <h3 class="setting-group-title">Default Image Zoom</h3>
            <div class="option-grid">
              ${[
                {
                  id: 'fit-width',
                  title: 'Fit to Width',
                  desc: 'Fills viewport width; tall images scroll naturally.',
                },
                {
                  id: 'fit-both',
                  title: 'Fit (Height & Width)',
                  desc: 'Scales up or down so the whole image fits on screen.',
                },
                {
                  id: 'fit-reduce',
                  title: 'Fit (Reduce Only)',
                  desc: 'Shrinks large images; low-res files stay at 1:1 size.',
                },
                {
                  id: 'actual-size',
                  title: 'Actual Size (1:1)',
                  desc: 'Displays exact natural pixels; pan/scroll if larger.',
                },
              ]
                .map(
                  (opt) => `
                <button
                  type="button"
                  class="option-card ${s.defaultZoomMode === opt.id ? 'option-card--selected' : ''}"
                  data-set-zoom="${opt.id}"
                >
                  <span class="option-card-title">${opt.title}</span>
                  <span class="option-card-desc">${opt.desc}</span>
                </button>
              `
                )
                .join('')}
            </div>
          </section>

          <!-- 2. IMAGE NAVIGATION STYLE -->
          <section class="setting-group">
            <h3 class="setting-group-title">Image Navigation Style</h3>
            <div class="option-grid">
              <button
                type="button"
                class="option-card ${s.viewerNavigationMode === 'vertical' ? 'option-card--selected' : ''}"
                data-set-nav="vertical"
              >
                <span class="option-card-title">${icons.scrollVertical(15)} Vertical Scroll</span>
                <span class="option-card-desc">Smooth continuous webpage-style scrolling between images.</span>
              </button>
              <button
                type="button"
                class="option-card ${s.viewerNavigationMode === 'horizontal' ? 'option-card--selected' : ''}"
                data-set-nav="horizontal"
              >
                <span class="option-card-title">${icons.swipeHorizontal(15)} Side-to-Side Swipe</span>
                <span class="option-card-desc">Traditional single image; swipe left or right to replace.</span>
              </button>
            </div>
          </section>

          <!-- 3. ORIENTATION & ACCELEROMETER -->
          <section class="setting-group">
            <h3 class="setting-group-title">Orientation &amp; Accelerometer</h3>

            <div class="setting-row">
              <div>
                <div class="setting-label">Auto-adjust via accelerometer</div>
                <div class="setting-help">Recognizes device gravity sensor to adapt portrait &amp; landscape.</div>
              </div>
              <label class="switch">
                <input type="checkbox" id="toggle-auto-orient" ${s.autoDetectOrientation ? 'checked' : ''} />
                <span class="switch-track"></span>
              </label>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-label">Ignore system orientation lock</div>
                <div class="setting-help">Rotates the app using raw accelerometer gravity even if the home screen is locked.</div>
              </div>
              <label class="switch">
                <input type="checkbox" id="toggle-ignore-lock" ${s.ignoreOrientationLock ? 'checked' : ''} />
                <span class="switch-track"></span>
              </label>
            </div>

            <div class="sensor-card">
              <div class="sensor-telemetry">
                <span id="sensor-status-source">${orient.hasHardwareSensor ? `Sensor: ${orient.sensorSource}` : 'Hardware sensor: Not detected'}</span>
                <span id="sensor-status-label">${orient.orientationLabel}</span>
              </div>
              <div class="sensor-telemetry" id="sensor-live-telemetry">
                OS: ${orient.osAngle}° · Physical: ${orient.physicalAngle}° · Override: ${orient.appliedForcedAngle}°
              </div>
              <div id="sensor-perm-slot" ${this.orientation.needsExplicitPermission() ? '' : 'hidden'}>
                <button type="button" class="pill-btn pill-btn--accent" id="request-sensor-perm-btn">Enable Motion Sensor Permission</button>
              </div>
              <div class="setting-help" style="margin-top:2px;">Simulate physical rotation (test override on desktop):</div>
              <div class="angle-btn-row">
                ${[
                  { label: 'Auto', val: null },
                  { label: '0° Port', val: 0 },
                  { label: '90° Land', val: 90 },
                  { label: '-90° Land', val: -90 },
                ]
                  .map(
                    (b) => `
                  <button
                    type="button"
                    class="angle-btn ${orient.simulatedAngle === b.val ? 'angle-btn--active' : ''}"
                    data-sim-angle="${b.val === null ? 'auto' : b.val}"
                  >${b.label}</button>
                `
                  )
                  .join('')}
              </div>
            </div>
          </section>

          <!-- 4. EXTERNAL VIDEO VIEWER -->
          <section class="setting-group" id="video-section">
            <div class="setting-row">
              <h3 class="setting-group-title" style="margin:0;">External Video Viewer</h3>
              <button type="button" class="pill-btn" id="scan-apps-btn" style="height:28px;font-size:11.5px;padding:0 9px;">
                Detect Installed Apps
              </button>
            </div>
            <div class="setting-help">
              Video files show in the gallery (excluded from the image viewer) and play in your chosen external app or PWA.
            </div>

            <div id="video-apps-dynamic"></div>
          </section>

          <!-- 5. STARTUP FOLDER -->
          <section class="setting-group">
            <h3 class="setting-group-title">Startup Folder</h3>
            <div class="option-grid">
              <button
                type="button"
                class="option-card ${s.startupMode === 'last-used' ? 'option-card--selected' : ''}"
                data-set-startup="last-used"
              >
                <span class="option-card-title">Last Used Folder</span>
                <span class="option-card-desc">Automatically resumes in the folder you viewed last.</span>
              </button>
              <button
                type="button"
                class="option-card ${s.startupMode === 'default-folder' ? 'option-card--selected' : ''}"
                data-set-startup="default-folder"
              >
                <span class="option-card-title">Default Folder</span>
                <span class="option-card-desc">Always opens in your chosen home folder on launch.</span>
              </button>
            </div>

            <div class="sensor-card">
              <div class="setting-label" style="font-size:12.5px;">Default Startup Folder Path</div>
              <div class="setting-help" id="startup-default-path" style="font-family:var(--font-mono);font-size:11.5px;word-break:break-all;">
                ${escapeHtml(defaultFolderLabel)}
              </div>
              <div class="inline-row" style="flex-wrap:wrap;margin-top:4px;">
                <button type="button" class="pill-btn" id="set-current-startup-btn" title="Set to ${escapeHtml(currentFolderLabel)}">
                  ${icons.home(14)} Use Current Folder
                </button>
                <button type="button" class="pill-btn" id="browse-startup-folder-btn">
                  ${icons.folderPlus(14)} Pick Local Folder
                </button>
              </div>
            </div>
          </section>

          <!-- 6. GALLERY DISPLAY -->
          <section class="setting-group">
            <h3 class="setting-group-title">Gallery Display</h3>
            <div class="setting-row">
              <span class="setting-label">Thumbnail density</span>
              <select class="select-compact" id="setting-grid-density">
                <option value="compact">Compact</option>
                <option value="comfortable">Comfortable</option>
                <option value="large">Large</option>
              </select>
            </div>
            <div class="setting-row">
              <span class="setting-label">Show filenames under thumbnails</span>
              <label class="switch">
                <input type="checkbox" id="toggle-show-filenames" ${s.showFilenames ? 'checked' : ''} />
                <span class="switch-track"></span>
              </label>
            </div>
            <div class="setting-row">
              <span class="setting-label">Show hidden files &amp; folders</span>
              <label class="switch">
                <input type="checkbox" id="toggle-show-hidden" ${s.showHiddenFiles ? 'checked' : ''} />
                <span class="switch-track"></span>
              </label>
            </div>
          </section>
        </div>
      </aside>
    `;

    this._renderVideoAppsSection();

    this.modalRootEl.onclick = (e) => {
      if (e.target === this.modalRootEl) this.closeModal();
    };
    this.modalRootEl.querySelector('#settings-close-btn').addEventListener('click', () => this.closeModal());

    // Zoom mode buttons
    this.modalRootEl.querySelectorAll('[data-set-zoom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.updateSettings({ defaultZoomMode: btn.dataset.setZoom });
      });
    });

    // Navigation style buttons
    this.modalRootEl.querySelectorAll('[data-set-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.updateSettings({ viewerNavigationMode: btn.dataset.setNav });
      });
    });

    // Orientation toggles
    this.modalRootEl.querySelector('#toggle-auto-orient').addEventListener('change', (e) => {
      this.updateSettings({ autoDetectOrientation: e.target.checked });
    });
    this.modalRootEl.querySelector('#toggle-ignore-lock').addEventListener('change', async (e) => {
      const enabled = e.target.checked;
      if (enabled && this.orientation.needsExplicitPermission()) {
        await this.orientation.requestSensorPermission();
      }
      this.updateSettings({ ignoreOrientationLock: enabled });
    });
    this.modalRootEl.querySelector('#request-sensor-perm-btn')?.addEventListener('click', async () => {
      const ok = await this.orientation.requestSensorPermission();
      this.showToast(ok ? 'Accelerometer permission granted.' : 'Sensor permission denied.');
      this._syncSettingsModal(false);
    });

    // Desktop orientation simulator buttons
    this.modalRootEl.querySelectorAll('[data-sim-angle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const raw = btn.dataset.simAngle;
        const val = raw === 'auto' ? null : Number(raw);
        if (val !== null && !this.settings.ignoreOrientationLock) {
          this.updateSettings({ ignoreOrientationLock: true, autoDetectOrientation: true });
        }
        this.orientation.setSimulatedAngle(val);
        this._syncSettingsModal(false);
      });
    });

    // Video app detection
    this.modalRootEl.querySelector('#scan-apps-btn').addEventListener('click', async () => {
      const res = await this.videoLauncher.scanInstalledApps();
      if (!res.supported) {
        this.showToast(
          'Browser restricts silent app enumeration; use System App Chooser or add custom PWAs/protocols.'
        );
      } else if (!res.apps.length) {
        this.showToast('No related installed PWAs reported. Use System App Chooser or add a custom PWA.');
      } else {
        this.showToast(`Detected ${res.apps.length} installed compatible app(s).`);
      }
      this._renderVideoAppsSection();
    });

    // Startup folder controls
    this.modalRootEl.querySelectorAll('[data-set-startup]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.updateSettings({ startupMode: btn.dataset.setStartup });
      });
    });
    this.modalRootEl.querySelector('#set-current-startup-btn').addEventListener('click', () => {
      const label = this.getFolderDisplayLabel(this.currentRootId, this.currentPath);
      this.updateSettings({
        startupMode: 'default-folder',
        defaultStartupFolder: {
          rootId: this.currentRootId,
          path: [...this.currentPath],
          label,
        },
      });
      this.showToast(`Default startup folder set to "${label}".`);
    });
    this.modalRootEl.querySelector('#browse-startup-folder-btn').addEventListener('click', async () => {
      if (this.fs.fsaSupported) {
        try {
          const res = await this.fs.mountNativeFolder({ removable: false });
          if (res.root) {
            this.expandedTreeKeys.add(res.root.id);
            await this._preloadTreeRoot(res.root.id);
            this.updateSettings({
              startupMode: 'default-folder',
              defaultStartupFolder: {
                rootId: res.root.id,
                path: [],
                label: res.root.name,
              },
            });
            this._renderSidebarTree();
            this.showToast(`Default startup folder set to "${res.root.name}".`);
          }
        } catch (err) {
          this.showToast(err.message || 'Could not select startup folder.');
        }
      } else {
        this.showToast('Mount a folder from the sidebar first, then click "Use Current Folder".');
      }
    });

    // Gallery display controls
    const densitySel = this.modalRootEl.querySelector('#setting-grid-density');
    densitySel.value = s.gridDensity;
    densitySel.addEventListener('change', (e) => {
      this.updateSettings({ gridDensity: e.target.value });
    });
    this.modalRootEl.querySelector('#toggle-show-filenames').addEventListener('change', (e) => {
      this.updateSettings({ showFilenames: e.target.checked });
    });
    this.modalRootEl.querySelector('#toggle-show-hidden').addEventListener('change', (e) => {
      this.updateSettings({ showHiddenFiles: e.target.checked });
    });
  }

  _renderVideoAppsSection() {
    const container = this.modalRootEl.querySelector('#video-apps-dynamic');
    if (!container) return;
    const s = this.settings;
    const allVideoApps = this.videoLauncher.getAllApps(s.customVideoApps);

    container.innerHTML = `
      <div class="video-app-list">
        ${allVideoApps
          .map(
            (app) => `
          <div class="video-app-item ${s.externalVideoAppId === app.id ? 'video-app-item--selected' : ''}" data-select-video-app="${escapeHtml(app.id)}" role="button" tabindex="0">
            <div class="video-app-meta">
              <div class="video-app-name">
                <span>${escapeHtml(app.name)}</span>
                <span class="drive-badge">${escapeHtml(app.category)}</span>
              </div>
              <div class="video-app-sub">${escapeHtml(app.description || app.urlTemplate || '')}</div>
            </div>
            ${
              !app.builtin && !app.detected
                ? `<button type="button" class="icon-btn" data-delete-video-app="${escapeHtml(app.id)}" title="Remove custom app" aria-label="Remove ${escapeHtml(app.name)}" style="width:30px;height:30px;">${icons.trash(14)}</button>`
                : `<span class="video-app-check-slot" style="color:var(--accent);display:inline-flex;">${s.externalVideoAppId === app.id ? icons.check(16) : ''}</span>`
            }
          </div>
        `
          )
          .join('')}
      </div>

      <div style="margin-top:10px;">
        ${
          this.showAddAppForm
            ? `
          <form class="inline-form" id="add-video-app-form">
            <input type="text" class="field-input" id="custom-app-name" placeholder="App or PWA name (e.g. Nova Video PWA)" required />
            <select class="field-select" id="custom-app-mode">
              <option value="pwa-url">Installed PWA / Web App URL</option>
              <option value="protocol">Custom App Protocol Scheme (e.g. vlc://)</option>
            </select>
            <input type="text" class="field-input" id="custom-app-template" placeholder="URL or scheme template (use {url} or {name})" required />
            <div class="inline-row" style="justify-content:flex-end;">
              <button type="button" class="pill-btn" id="cancel-add-app-btn">Cancel</button>
              <button type="submit" class="pill-btn pill-btn--accent">Save Viewer</button>
            </div>
          </form>
        `
            : `
          <button type="button" class="pill-btn" id="show-add-app-btn" style="justify-content:center;width:100%;">
            ${icons.plus(15)} Add Custom App or PWA
          </button>
        `
        }
      </div>
    `;

    container.querySelectorAll('[data-select-video-app]').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('[data-delete-video-app]')) return;
        this.updateSettings({ externalVideoAppId: row.dataset.selectVideoApp });
      });
    });

    container.querySelectorAll('[data-delete-video-app]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.deleteVideoApp;
        const nextCustom = (this.settings.customVideoApps || []).filter((a) => a.id !== id);
        const nextSelected =
          this.settings.externalVideoAppId === id ? 'system-chooser' : this.settings.externalVideoAppId;
        this.updateSettings({ customVideoApps: nextCustom, externalVideoAppId: nextSelected });
      });
    });

    container.querySelector('#show-add-app-btn')?.addEventListener('click', () => {
      this.showAddAppForm = true;
      this._renderVideoAppsSection();
    });
    container.querySelector('#cancel-add-app-btn')?.addEventListener('click', () => {
      this.showAddAppForm = false;
      this._renderVideoAppsSection();
    });
    container.querySelector('#add-video-app-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = container.querySelector('#custom-app-name').value.trim();
      const mode = container.querySelector('#custom-app-mode').value;
      const urlTemplate = container.querySelector('#custom-app-template').value.trim();
      if (!name || !urlTemplate) return;
      const newApp = {
        id: `custom-${Date.now()}`,
        name,
        category: mode === 'pwa-url' ? 'Custom PWA' : 'Custom App',
        description: urlTemplate,
        mode,
        urlTemplate,
        builtin: false,
      };
      this.showAddAppForm = false;
      this.updateSettings({
        customVideoApps: [...(this.settings.customVideoApps || []), newApp],
        externalVideoAppId: newApp.id,
      });
      this.showToast(`Added "${name}" as external video viewer.`);
    });
  }

  /**
   * Synchronizes every Settings control in-place without destroying the panel DOM
   * or resetting scroll position.
   */
  _syncSettingsModal(rebuildVideoApps = false) {
    if (this.activeModal !== 'settings') return;
    const s = this.settings;
    const orient = this.orientation.getState();

    this.modalRootEl.querySelectorAll('[data-set-zoom]').forEach((btn) => {
      btn.classList.toggle('option-card--selected', btn.dataset.setZoom === s.defaultZoomMode);
    });

    this.modalRootEl.querySelectorAll('[data-set-nav]').forEach((btn) => {
      btn.classList.toggle('option-card--selected', btn.dataset.setNav === s.viewerNavigationMode);
    });

    this.modalRootEl.querySelectorAll('[data-set-startup]').forEach((btn) => {
      btn.classList.toggle('option-card--selected', btn.dataset.setStartup === s.startupMode);
    });

    const autoOrientEl = this.modalRootEl.querySelector('#toggle-auto-orient');
    if (autoOrientEl) autoOrientEl.checked = Boolean(s.autoDetectOrientation);
    const ignoreLockEl = this.modalRootEl.querySelector('#toggle-ignore-lock');
    if (ignoreLockEl) ignoreLockEl.checked = Boolean(s.ignoreOrientationLock);
    const showFilesEl = this.modalRootEl.querySelector('#toggle-show-filenames');
    if (showFilesEl) showFilesEl.checked = Boolean(s.showFilenames);
    const showHiddenEl = this.modalRootEl.querySelector('#toggle-show-hidden');
    if (showHiddenEl) showHiddenEl.checked = Boolean(s.showHiddenFiles);
    const densityEl = this.modalRootEl.querySelector('#setting-grid-density');
    if (densityEl) densityEl.value = s.gridDensity;

    const srcEl = this.modalRootEl.querySelector('#sensor-status-source');
    if (srcEl) {
      srcEl.textContent = orient.hasHardwareSensor
        ? `Sensor: ${orient.sensorSource}`
        : 'Hardware sensor: Not detected';
    }
    const labelEl = this.modalRootEl.querySelector('#sensor-status-label');
    if (labelEl) labelEl.textContent = orient.orientationLabel;
    const telemetryEl = this.modalRootEl.querySelector('#sensor-live-telemetry');
    if (telemetryEl) {
      telemetryEl.textContent = `OS: ${orient.osAngle}° · Physical: ${orient.physicalAngle}° · Override: ${orient.appliedForcedAngle}°`;
    }
    const permSlot = this.modalRootEl.querySelector('#sensor-perm-slot');
    if (permSlot) permSlot.hidden = !this.orientation.needsExplicitPermission();

    this.modalRootEl.querySelectorAll('[data-sim-angle]').forEach((btn) => {
      const raw = btn.dataset.simAngle;
      const val = raw === 'auto' ? null : Number(raw);
      btn.classList.toggle('angle-btn--active', orient.simulatedAngle === val);
    });

    const startupPathEl = this.modalRootEl.querySelector('#startup-default-path');
    if (startupPathEl) {
      startupPathEl.textContent =
        s.defaultStartupFolder?.label ||
        this.getFolderDisplayLabel(s.defaultStartupFolder?.rootId, s.defaultStartupFolder?.path);
    }

    if (rebuildVideoApps) {
      this._renderVideoAppsSection();
    } else {
      this.modalRootEl.querySelectorAll('[data-select-video-app]').forEach((row) => {
        const selected = row.dataset.selectVideoApp === s.externalVideoAppId;
        row.classList.toggle('video-app-item--selected', selected);
        const checkSlot = row.querySelector('.video-app-check-slot');
        if (checkSlot) checkSlot.innerHTML = selected ? icons.check(16) : '';
      });
    }
  }
}

const app = new PwaViewerApp();
app.init();
