import { icons } from './icons.js';
import { formatFileSize } from './mediaTypes.js';

const ZOOM_LABELS = {
  'fit-width': 'Fit Width',
  'fit-both': 'Fit Screen',
  'fit-reduce': 'Fit (Reduce Only)',
  'actual-size': 'Actual Size',
};

/**
 * Full-Screen Image Viewer for PWA Viewer.
 *
 * Strictly displays images only (videos are excluded).
 * Supports:
 * - Two navigation styles:
 *   1. 'vertical' (default): Continuous webpage-like smooth scrolling from image to image
 *   2. 'horizontal': Traditional single-image stage with side-to-side swiping
 * - Four configurable default zoom modes:
 *   1. 'fit-width' (default)
 *   2. 'fit-both' (height & width)
 *   3. 'fit-reduce' (scales down large images, never upscales smaller images)
 *   4. 'actual-size' (1:1 natural pixel dimensions)
 * - Touch screen 2-finger pinch-to-zoom + pan
 * - Multi-touch touchpad pinch-to-zoom (wheel + ctrlKey, Safari GestureEvent)
 * - Rotated coordinate projection when ignoring OS orientation lock
 */
export class ImageViewer {
  constructor(rootEl, fileSystem, orientationManager, callbacks = {}) {
    this.rootEl = rootEl;
    this.fs = fileSystem;
    this.orientation = orientationManager;
    this.callbacks = callbacks; // { onOpenSettings, onClose, onZoomModeChange }

    this.isOpen = false;
    this.images = [];
    this.currentIndex = 0;
    this.settings = null;

    this.hudVisible = true;
    this.zoomScale = 1; // Multiplier relative to active defaultZoomMode
    this.panX = 0;
    this.panY = 0;

    // Vertical mode state
    this._vScrollEl = null;
    this._vTrackEl = null;
    this._vItemEls = [];
    this._vImgEls = [];
    this._vObserver = null;
    this._scrollRaf = 0;
    this._isProgrammaticScroll = false;

    // Horizontal mode state
    this._hStageEl = null;
    this._hCanvasEl = null;
    this._hImgEl = null;
    this._preloadCache = new Map();

    // Pointer / Touch / Pinch state
    this._pinchActive = false;
    this._pinchStartDist = 0;
    this._pinchStartScale = 1;
    this._pinchStartMid = { x: 0, y: 0 };
    this._pinchStartScroll = { x: 0, y: 0 };
    this._pinchStartPan = { x: 0, y: 0 };

    this._dragActive = false;
    this._dragStartX = 0;
    this._dragStartY = 0;
    this._dragBasePanX = 0;
    this._dragBasePanY = 0;
    this._swipeOffsetX = 0;
    this._swipeStartTime = 0;
    this._lastTapTime = 0;
    this._gestureMoved = false;

    // Smooth keyboard scroll physics state (vertical mode)
    this._heldKeyDir = 0; // -1 = ArrowUp, 1 = ArrowDown, 0 = none
    this._kbScrollVel = 0;
    this._kbScrollRaf = 0;
    this._kbLastTs = 0;

    this._boundKeyDown = this._onKeyDown.bind(this);
    this._boundKeyUp = this._onKeyUp.bind(this);
    this._boundWindowBlur = this._stopKeyboardScroll.bind(this);
    this._boundResize = this._onResize.bind(this);
  }

  open(images, startIndex, settings) {
    // Safety guard: strictly exclude any non-image items
    this.images = (images || []).filter((it) => it.kind === 'image');
    if (!this.images.length) return;

    this.settings = settings;
    this.currentIndex = Math.max(0, Math.min(startIndex, this.images.length - 1));
    this.isOpen = true;
    this.hudVisible = true;
    this.zoomScale = 1;
    this.panX = 0;
    this.panY = 0;
    this._stopKeyboardScroll();

    this.rootEl.classList.add('viewer--open');
    this.rootEl.classList.remove('viewer--hud-hidden');
    this.rootEl.setAttribute('aria-hidden', 'false');

    window.addEventListener('keydown', this._boundKeyDown);
    window.addEventListener('keyup', this._boundKeyUp);
    window.addEventListener('blur', this._boundWindowBlur);
    window.addEventListener('resize', this._boundResize);

    this._renderShell();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this._stopKeyboardScroll();
    this._cleanupObservers();
    window.removeEventListener('keydown', this._boundKeyDown);
    window.removeEventListener('keyup', this._boundKeyUp);
    window.removeEventListener('blur', this._boundWindowBlur);
    window.removeEventListener('resize', this._boundResize);

    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }

    this.rootEl.classList.remove('viewer--open', 'viewer--hud-hidden');
    this.rootEl.setAttribute('aria-hidden', 'true');
    this.rootEl.innerHTML = '';
    if (this.callbacks.onClose) this.callbacks.onClose();
  }

  applySettings(settings) {
    const prevMode = this.settings?.viewerNavigationMode;
    const prevZoom = this.settings?.defaultZoomMode;
    this.settings = settings;
    if (!this.isOpen) return;

    if (prevMode !== settings.viewerNavigationMode) {
      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
      this._renderShell();
      return;
    }

    if (prevZoom !== settings.defaultZoomMode) {
      this.zoomScale = 1;
      this.panX = 0;
      this.panY = 0;
      this._relayoutCurrentMode();
      this._updateHud();
    }
  }

  onOrientationUpdated() {
    if (!this.isOpen) return;
    requestAnimationFrame(() => this._relayoutCurrentMode());
  }

  _getViewportSize() {
    const rect = this.rootEl.getBoundingClientRect();
    const angle = this.orientation?.appliedForcedAngle || 0;
    // When viewport-shell is CSS rotated +/-90deg, getBoundingClientRect returns
    // screen-aligned box; clientWidth/clientHeight gives true layout dimensions!
    const w = this.rootEl.clientWidth || rect.width || window.innerWidth;
    const h = this.rootEl.clientHeight || rect.height || window.innerHeight;
    return { w, h, angle };
  }

  /**
   * Computes exact base pixel dimensions for an image according to defaultZoomMode.
   */
  _computeBaseSize(natW, natH) {
    const { w: vw, h: vh } = this._getViewportSize();
    if (!natW || !natH) {
      return { w: vw, h: Math.round(vh * 0.65) };
    }
    const mode = this.settings?.defaultZoomMode || 'fit-width';

    if (mode === 'fit-width') {
      const scale = vw / natW;
      return { w: Math.round(vw), h: Math.round(natH * scale) };
    }
    if (mode === 'fit-both') {
      const scale = Math.min(vw / natW, vh / natH);
      return { w: Math.round(natW * scale), h: Math.round(natH * scale) };
    }
    if (mode === 'fit-reduce') {
      const scale = Math.min(1, vw / natW, vh / natH);
      return { w: Math.round(natW * scale), h: Math.round(natH * scale) };
    }
    // 'actual-size' (1:1 natural pixel size)
    return { w: natW, h: natH };
  }

  _cleanupObservers() {
    if (this._vObserver) {
      this._vObserver.disconnect();
      this._vObserver = null;
    }
    if (this._scrollRaf) {
      cancelAnimationFrame(this._scrollRaf);
      this._scrollRaf = 0;
    }
  }

  _renderShell() {
    this._cleanupObservers();
    const mode = this.settings?.viewerNavigationMode || 'vertical';

    this.rootEl.innerHTML = `
      <header class="viewer-hud-top" id="viewer-hud-top">
        <div class="viewer-hud-group">
          <button type="button" class="icon-btn" id="viewer-close-btn" title="Back to gallery (Esc)" aria-label="Close viewer">
            ${icons.close(20)}
          </button>
        </div>
        <div class="viewer-title-block">
          <div class="viewer-filename" id="viewer-filename"></div>
          <div class="viewer-meta" id="viewer-meta"></div>
        </div>
        <div class="viewer-hud-group">
          <button type="button" class="icon-btn" id="viewer-fullscreen-btn" title="Toggle fullscreen (F)" aria-label="Toggle fullscreen">
            ${icons.maximize(18)}
          </button>
          <button type="button" class="icon-btn" id="viewer-settings-btn" title="Viewer settings" aria-label="Open settings">
            ${icons.settings(18)}
          </button>
        </div>
      </header>

      <div id="viewer-stage-host" style="width:100%;height:100%;position:relative;overflow:hidden;"></div>

      <footer class="viewer-hud-bottom" id="viewer-hud-bottom">
        <div class="viewer-hud-group">
          <select id="viewer-zoom-mode-select" class="select-compact" aria-label="Default zoom mode">
            <option value="fit-width">Fit to Width</option>
            <option value="fit-both">Fit (Height &amp; Width)</option>
            <option value="fit-reduce">Fit (Reduce Only)</option>
            <option value="actual-size">Actual Size (1:1)</option>
          </select>
        </div>
        <div class="viewer-hud-group">
          <button type="button" class="icon-btn" id="viewer-zoom-out-btn" title="Zoom out (-)" aria-label="Zoom out">
            ${icons.zoomOut(18)}
          </button>
          <button type="button" class="zoom-readout" id="viewer-zoom-reset-btn" title="Reset zoom (0)">100%</button>
          <button type="button" class="icon-btn" id="viewer-zoom-in-btn" title="Zoom in (+)" aria-label="Zoom in">
            ${icons.zoomIn(18)}
          </button>
        </div>
      </footer>
    `;

    // Bind HUD controls
    this.rootEl.querySelector('#viewer-close-btn').addEventListener('click', () => this.close());
    this.rootEl.querySelector('#viewer-settings-btn').addEventListener('click', () => {
      if (this.callbacks.onOpenSettings) this.callbacks.onOpenSettings();
    });
    this.rootEl.querySelector('#viewer-fullscreen-btn').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        this.rootEl.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    const zoomSelect = this.rootEl.querySelector('#viewer-zoom-mode-select');
    zoomSelect.value = this.settings.defaultZoomMode || 'fit-width';
    zoomSelect.addEventListener('change', (e) => {
      const next = e.target.value;
      if (this.callbacks.onZoomModeChange) {
        this.callbacks.onZoomModeChange(next);
      }
    });

    this.rootEl.querySelector('#viewer-zoom-in-btn').addEventListener('click', () => this.adjustZoom(1.3));
    this.rootEl.querySelector('#viewer-zoom-out-btn').addEventListener('click', () => this.adjustZoom(1 / 1.3));
    this.rootEl.querySelector('#viewer-zoom-reset-btn').addEventListener('click', () => this.resetZoom());

    const host = this.rootEl.querySelector('#viewer-stage-host');
    if (mode === 'vertical') {
      this._mountVerticalMode(host);
    } else {
      this._mountHorizontalMode(host);
    }

    this._updateHud();
  }

  _updateHud() {
    if (!this.isOpen) return;
    const item = this.images[this.currentIndex];
    if (!item) return;

    const nameEl = this.rootEl.querySelector('#viewer-filename');
    const metaEl = this.rootEl.querySelector('#viewer-meta');
    const zoomEl = this.rootEl.querySelector('#viewer-zoom-reset-btn');
    const modeSelect = this.rootEl.querySelector('#viewer-zoom-mode-select');

    if (nameEl) nameEl.textContent = item.name;
    if (metaEl) {
      const dims = item.width && item.height ? `${item.width}×${item.height}` : '';
      const modeTag =
        this.settings.viewerNavigationMode === 'vertical' ? 'Continuous Scroll' : 'Swipe';
      const parts = [
        `${this.currentIndex + 1} / ${this.images.length}`,
        dims,
        item.size ? formatFileSize(item.size) : '',
        item.ext ? item.ext.toUpperCase() : '',
        modeTag,
      ].filter(Boolean);
      metaEl.textContent = parts.join(' · ');
    }
    if (zoomEl) {
      zoomEl.textContent = `${Math.round(this.zoomScale * 100)}%`;
    }
    if (modeSelect && modeSelect.value !== this.settings.defaultZoomMode) {
      modeSelect.value = this.settings.defaultZoomMode;
    }

    // Update horizontal arrow states if present
    const prevBtn = this.rootEl.querySelector('#viewer-prev-btn');
    const nextBtn = this.rootEl.querySelector('#viewer-next-btn');
    if (prevBtn) prevBtn.disabled = this.currentIndex <= 0;
    if (nextBtn) nextBtn.disabled = this.currentIndex >= this.images.length - 1;
  }

  _toggleHud() {
    this.hudVisible = !this.hudVisible;
    this.rootEl.classList.toggle('viewer--hud-hidden', !this.hudVisible);
  }

  // =========================================================================
  // VERTICAL CONTINUOUS SCROLL MODE (Default)
  // =========================================================================
  _mountVerticalMode(host) {
    host.innerHTML = `
      <div class="viewer-vertical-scroll" id="viewer-vertical-scroll" tabindex="0">
        <div class="viewer-vertical-track" id="viewer-vertical-track"></div>
      </div>
    `;

    this._vScrollEl = host.querySelector('#viewer-vertical-scroll');
    this._vTrackEl = host.querySelector('#viewer-vertical-track');
    this._vItemEls = [];
    this._vImgEls = [];

    const { w: vw, h: vh } = this._getViewportSize();
    const zoomMode = this.settings.defaultZoomMode;

    this.images.forEach((item, idx) => {
      const slot = document.createElement('div');
      slot.className = 'viewer-strip-item';
      slot.dataset.index = String(idx);
      if (zoomMode === 'fit-both' || zoomMode === 'fit-reduce') {
        slot.style.minHeight = `${vh}px`;
      } else {
        slot.style.minHeight = '120px';
      }

      const img = document.createElement('img');
      img.alt = item.name;
      img.decoding = 'async';
      img.draggable = false;

      // Apply immediate estimated sizing if dimensions are already known
      if (item.width && item.height) {
        const base = this._computeBaseSize(item.width, item.height);
        img.style.width = `${Math.round(base.w * this.zoomScale)}px`;
        img.style.height = `${Math.round(base.h * this.zoomScale)}px`;
      } else if (zoomMode === 'fit-width') {
        img.style.width = `${Math.round(vw * this.zoomScale)}px`;
        img.style.height = 'auto';
      }

      img.addEventListener('load', () => {
        if (img.naturalWidth && img.naturalHeight) {
          item.width = img.naturalWidth;
          item.height = img.naturalHeight;
          this._sizeVerticalImage(idx);
          if (idx === this.currentIndex) this._updateHud();
        }
      });

      slot.appendChild(img);
      this._vTrackEl.appendChild(slot);
      this._vItemEls.push(slot);
      this._vImgEls.push(img);
    });

    // Lazy-load images smoothly around the visible viewport
    this._vObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idx = Number(entry.target.dataset.index);
          this._ensureVerticalImageLoaded(idx);
        }
      },
      { root: this._vScrollEl, rootMargin: '1200px 0px' }
    );
    this._vItemEls.forEach((el) => this._vObserver.observe(el));

    // Eagerly load start image + immediate neighbors
    for (let i = Math.max(0, this.currentIndex - 2); i <= Math.min(this.images.length - 1, this.currentIndex + 2); i++) {
      this._ensureVerticalImageLoaded(i);
    }

    // Jump straight to the selected image
    requestAnimationFrame(() => {
      this._scrollToVerticalIndex(this.currentIndex, 'auto');
    });

    // Track active image while scrolling smoothly
    this._vScrollEl.addEventListener(
      'scroll',
      () => {
        if (this._isProgrammaticScroll) return;
        if (this._scrollRaf) return;
        this._scrollRaf = requestAnimationFrame(() => {
          this._scrollRaf = 0;
          this._syncVerticalActiveIndex();
        });
      },
      { passive: true }
    );

    // Tap to toggle HUD, double-tap to zoom
    this._vScrollEl.addEventListener('click', (e) => {
      if (this._gestureMoved) {
        this._gestureMoved = false;
        return;
      }
      const now = performance.now();
      if (now - this._lastTapTime < 280) {
        this._lastTapTime = 0;
        const targetZoom = this.zoomScale > 1.15 ? 1 : 2.2;
        this._setVerticalZoom(targetZoom, e.clientX, e.clientY);
      } else {
        this._lastTapTime = now;
        this._toggleHud();
      }
    });

    // Multi-touch trackpad pinch-to-zoom (wheel + ctrlKey)
    this._vScrollEl.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const factor = Math.exp(-e.deltaY * 0.008);
          this._setVerticalZoom(this.zoomScale * factor, e.clientX, e.clientY);
        }
      },
      { passive: false }
    );

    // Safari trackpad GestureEvent support
    this._vScrollEl.addEventListener('gesturestart', (e) => {
      e.preventDefault();
      this._pinchStartScale = this.zoomScale;
    });
    this._vScrollEl.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      this._setVerticalZoom(this._pinchStartScale * e.scale, e.clientX, e.clientY);
    });

    // Touch screen 2-finger pinch-to-zoom
    this._vScrollEl.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length === 2) {
          e.preventDefault();
          this._pinchActive = true;
          this._gestureMoved = true;
          const [t1, t2] = [e.touches[0], e.touches[1]];
          this._pinchStartDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
          this._pinchStartScale = this.zoomScale;
          this._pinchStartMid = {
            x: (t1.clientX + t2.clientX) / 2,
            y: (t1.clientY + t2.clientY) / 2,
          };
          this._pinchStartScroll = {
            x: this._vScrollEl.scrollLeft,
            y: this._vScrollEl.scrollTop,
          };
        }
      },
      { passive: false }
    );

    this._vScrollEl.addEventListener(
      'touchmove',
      (e) => {
        if (this._pinchActive && e.touches.length === 2) {
          e.preventDefault();
          const [t1, t2] = [e.touches[0], e.touches[1]];
          const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
          if (this._pinchStartDist > 0) {
            const nextScale = this._pinchStartScale * (dist / this._pinchStartDist);
            const midX = (t1.clientX + t2.clientX) / 2;
            const midY = (t1.clientY + t2.clientY) / 2;
            this._setVerticalZoom(nextScale, midX, midY);
          }
        }
      },
      { passive: false }
    );

    this._vScrollEl.addEventListener('touchend', (e) => {
      if (e.touches.length < 2) {
        this._pinchActive = false;
      }
    });
  }

  async _ensureVerticalImageLoaded(idx) {
    const img = this._vImgEls[idx];
    const item = this.images[idx];
    if (!img || !item || img.dataset.loaded === '1') return;
    img.dataset.loaded = '1';
    try {
      const url = await this.fs.getFileUrl(item);
      if (url && this.isOpen) {
        img.src = url;
      }
    } catch {
      // ignore missing file
    }
  }

  _sizeVerticalImage(idx) {
    const img = this._vImgEls[idx];
    const slot = this._vItemEls[idx];
    const item = this.images[idx];
    if (!img || !slot || !item) return;

    const { w: vw, h: vh } = this._getViewportSize();
    const zoomMode = this.settings.defaultZoomMode;
    const base = this._computeBaseSize(item.width || img.naturalWidth, item.height || img.naturalHeight);
    const targetW = Math.max(48, Math.round(base.w * this.zoomScale));
    const targetH = Math.max(48, Math.round(base.h * this.zoomScale));

    img.style.width = `${targetW}px`;
    img.style.height = `${targetH}px`;

    slot.style.minWidth = `${Math.max(vw, targetW)}px`;
    if (zoomMode === 'fit-both' || zoomMode === 'fit-reduce') {
      slot.style.minHeight = `${Math.max(vh, targetH)}px`;
    } else {
      slot.style.minHeight = `${targetH}px`;
    }
  }

  _setVerticalZoom(nextScale, anchorClientX, anchorClientY) {
    if (!this._vScrollEl) return;
    const clamped = Math.max(0.5, Math.min(8, nextScale));
    const ratio = clamped / this.zoomScale;
    if (Math.abs(ratio - 1) < 0.002) return;

    const rect = this._vScrollEl.getBoundingClientRect();
    const localX = anchorClientX != null ? anchorClientX - rect.left : this._vScrollEl.clientWidth / 2;
    const localY = anchorClientY != null ? anchorClientY - rect.top : this._vScrollEl.clientHeight / 2;

    const contentX = this._vScrollEl.scrollLeft + localX;
    const contentY = this._vScrollEl.scrollTop + localY;

    this.zoomScale = clamped;
    for (let i = 0; i < this.images.length; i++) {
      this._sizeVerticalImage(i);
    }

    this._vScrollEl.scrollLeft = Math.max(0, contentX * ratio - localX);
    this._vScrollEl.scrollTop = Math.max(0, contentY * ratio - localY);
    this._updateHud();
  }

  _scrollToVerticalIndex(index, behavior = 'smooth') {
    const slot = this._vItemEls[index];
    if (!slot || !this._vScrollEl) return;
    this.currentIndex = index;
    this._isProgrammaticScroll = true;
    this._vScrollEl.scrollTo({ top: slot.offsetTop, behavior });
    setTimeout(() => {
      this._isProgrammaticScroll = false;
    }, behavior === 'smooth' ? 360 : 60);
    this._updateHud();
  }

  _syncVerticalActiveIndex() {
    if (!this._vScrollEl || !this._vItemEls.length) return;
    const midY = this._vScrollEl.scrollTop + this._vScrollEl.clientHeight * 0.45;
    let bestIdx = this.currentIndex;
    let bestDist = Infinity;

    for (let i = 0; i < this._vItemEls.length; i++) {
      const el = this._vItemEls[i];
      const top = el.offsetTop;
      const bottom = top + el.offsetHeight;
      if (midY >= top && midY <= bottom) {
        bestIdx = i;
        break;
      }
      const dist = Math.min(Math.abs(midY - top), Math.abs(midY - bottom));
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }

    if (bestIdx !== this.currentIndex) {
      this.currentIndex = bestIdx;
      this._updateHud();
    }
  }

  // =========================================================================
  // HORIZONTAL SIDE-TO-SIDE SWIPE MODE (Traditional single image swap)
  // =========================================================================
  _mountHorizontalMode(host) {
    host.innerHTML = `
      <div class="viewer-horizontal-stage" id="viewer-horizontal-stage" tabindex="0">
        <button type="button" class="viewer-nav-arrow viewer-nav-arrow--prev" id="viewer-prev-btn" aria-label="Previous image">
          ${icons.chevronLeft(24)}
        </button>
        <div class="viewer-h-canvas" id="viewer-h-canvas">
          <img id="viewer-h-img" alt="" draggable="false" />
        </div>
        <button type="button" class="viewer-nav-arrow viewer-nav-arrow--next" id="viewer-next-btn" aria-label="Next image">
          ${icons.chevronRight(24)}
        </button>
      </div>
    `;

    this._hStageEl = host.querySelector('#viewer-horizontal-stage');
    this._hCanvasEl = host.querySelector('#viewer-h-canvas');
    this._hImgEl = host.querySelector('#viewer-h-img');

    host.querySelector('#viewer-prev-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.goHorizontal(-1);
    });
    host.querySelector('#viewer-next-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      this.goHorizontal(1);
    });

    this._hImgEl.addEventListener('load', () => {
      const item = this.images[this.currentIndex];
      if (item && this._hImgEl.naturalWidth && this._hImgEl.naturalHeight) {
        item.width = this._hImgEl.naturalWidth;
        item.height = this._hImgEl.naturalHeight;
        this._applyHorizontalTransform();
        this._updateHud();
      }
    });

    this._bindHorizontalGestures();
    this._loadHorizontalIndex(this.currentIndex);
  }

  async _loadHorizontalIndex(idx) {
    this.currentIndex = Math.max(0, Math.min(idx, this.images.length - 1));
    this.zoomScale = 1;
    this.panX = 0;
    this.panY = 0;
    this._swipeOffsetX = 0;

    const item = this.images[this.currentIndex];
    if (!item || !this._hImgEl) return;

    this._hImgEl.alt = item.name;
    this._hImgEl.style.transition = 'none';
    this._hImgEl.style.opacity = '0.25';

    const url = await this.fs.getFileUrl(item);
    if (!this.isOpen || this.images[this.currentIndex] !== item) return;

    this._hImgEl.src = url || '';
    this._applyHorizontalTransform();
    requestAnimationFrame(() => {
      if (this._hImgEl) {
        this._hImgEl.style.transition = 'opacity 140ms ease';
        this._hImgEl.style.opacity = '1';
      }
    });
    this._updateHud();

    // Silently preload adjacent ±1 images for instant swap
    [this.currentIndex - 1, this.currentIndex + 1].forEach(async (adj) => {
      if (adj < 0 || adj >= this.images.length) return;
      const adjItem = this.images[adj];
      if (this._preloadCache.has(adjItem.id)) return;
      const adjUrl = await this.fs.getFileUrl(adjItem);
      if (adjUrl) {
        const pre = new Image();
        pre.src = adjUrl;
        this._preloadCache.set(adjItem.id, pre);
      }
    });
  }

  goHorizontal(delta) {
    const next = this.currentIndex + delta;
    if (next < 0 || next >= this.images.length) return;
    this._loadHorizontalIndex(next);
  }

  _applyHorizontalTransform(animate = false) {
    if (!this._hImgEl) return;
    const item = this.images[this.currentIndex];
    const natW = item?.width || this._hImgEl.naturalWidth;
    const natH = item?.height || this._hImgEl.naturalHeight;
    const base = this._computeBaseSize(natW, natH);

    const { w: vw, h: vh } = this._getViewportSize();
    const scaledW = base.w * this.zoomScale;
    const scaledH = base.h * this.zoomScale;

    // Clamp pan within bounds of oversized image
    const maxPanX = Math.max(0, (scaledW - vw) / 2);
    const maxPanY = Math.max(0, (scaledH - vh) / 2);
    this.panX = Math.max(-maxPanX, Math.min(maxPanX, this.panX));
    this.panY = Math.max(-maxPanY, Math.min(maxPanY, this.panY));

    this._hImgEl.style.width = `${base.w}px`;
    this._hImgEl.style.height = `${base.h}px`;
    this._hImgEl.style.transition = animate ? 'transform 220ms cubic-bezier(0.22,1,0.36,1)' : 'none';
    this._hImgEl.style.transform = `translate3d(${this.panX + this._swipeOffsetX}px, ${this.panY}px, 0) scale(${this.zoomScale})`;
  }

  _bindHorizontalGestures() {
    const el = this._hStageEl;
    if (!el) return;

    // Trackpad pinch-to-zoom (wheel + ctrlKey) & wheel scroll when tall image fits width
    el.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const factor = Math.exp(-e.deltaY * 0.008);
          this._setHorizontalZoom(this.zoomScale * factor);
        } else {
          // Allow vertical panning when fit-width/actual-size image is taller than viewport
          const item = this.images[this.currentIndex];
          const base = this._computeBaseSize(item?.width, item?.height);
          const { w: vw, h: vh } = this._getViewportSize();
          const canPanY = base.h * this.zoomScale > vh + 2;
          const canPanX = base.w * this.zoomScale > vw + 2;
          if (canPanY || canPanX) {
            e.preventDefault();
            this.panX -= e.deltaX;
            this.panY -= e.deltaY;
            this._applyHorizontalTransform();
          }
        }
      },
      { passive: false }
    );

    el.addEventListener('gesturestart', (e) => {
      e.preventDefault();
      this._pinchStartScale = this.zoomScale;
    });
    el.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      this._setHorizontalZoom(this._pinchStartScale * e.scale);
    });

    // Touch events (pinch + swipe + pan)
    el.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length === 2) {
          e.preventDefault();
          this._pinchActive = true;
          this._dragActive = false;
          this._gestureMoved = true;
          const [t1, t2] = [e.touches[0], e.touches[1]];
          this._pinchStartDist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
          this._pinchStartScale = this.zoomScale;
          this._pinchStartPan = { x: this.panX, y: this.panY };
        } else if (e.touches.length === 1) {
          this._dragActive = true;
          this._gestureMoved = false;
          this._dragStartX = e.touches[0].clientX;
          this._dragStartY = e.touches[0].clientY;
          this._dragBasePanX = this.panX;
          this._dragBasePanY = this.panY;
          this._swipeOffsetX = 0;
          this._swipeStartTime = performance.now();
        }
      },
      { passive: false }
    );

    el.addEventListener(
      'touchmove',
      (e) => {
        if (this._pinchActive && e.touches.length === 2) {
          e.preventDefault();
          const [t1, t2] = [e.touches[0], e.touches[1]];
          const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
          if (this._pinchStartDist > 0) {
            this._setHorizontalZoom(this._pinchStartScale * (dist / this._pinchStartDist));
          }
          return;
        }
        if (this._dragActive && e.touches.length === 1) {
          e.preventDefault();
          const rawDx = e.touches[0].clientX - this._dragStartX;
          const rawDy = e.touches[0].clientY - this._dragStartY;
          const { dx, dy } = this.orientation ? this.orientation.remapDelta(rawDx, rawDy) : { dx: rawDx, dy: rawDy };
          if (Math.hypot(dx, dy) > 8) this._gestureMoved = true;

          const item = this.images[this.currentIndex];
          const base = this._computeBaseSize(item?.width, item?.height);
          const { w: vw, h: vh } = this._getViewportSize();
          const isHorizontallyOversized = base.w * this.zoomScale > vw + 4;
          const isVerticallyOversized = base.h * this.zoomScale > vh + 4;

          if (this.zoomScale > 1.02 || isHorizontallyOversized) {
            this.panX = this._dragBasePanX + dx;
            this.panY = this._dragBasePanY + dy;
            this._swipeOffsetX = 0;
          } else {
            // Side-to-side swipe to replace image (plus vertical pan if fit-width tall image)
            if (isVerticallyOversized && Math.abs(dy) > Math.abs(dx) * 1.15 && Math.abs(this._swipeOffsetX) < 12) {
              this.panY = this._dragBasePanY + dy;
            } else {
              this._swipeOffsetX = dx;
            }
          }
          this._applyHorizontalTransform(false);
        }
      },
      { passive: false }
    );

    el.addEventListener('touchend', (e) => {
      if (this._pinchActive && e.touches.length < 2) {
        this._pinchActive = false;
        return;
      }
      if (!this._dragActive) return;
      this._dragActive = false;

      const elapsed = Math.max(1, performance.now() - this._swipeStartTime);
      const velocity = Math.abs(this._swipeOffsetX) / elapsed;
      const shouldAdvance = Math.abs(this._swipeOffsetX) > 64 || (Math.abs(this._swipeOffsetX) > 24 && velocity > 0.45);

      if (shouldAdvance) {
        if (this._swipeOffsetX < 0 && this.currentIndex < this.images.length - 1) {
          this.goHorizontal(1);
          return;
        }
        if (this._swipeOffsetX > 0 && this.currentIndex > 0) {
          this.goHorizontal(-1);
          return;
        }
      }

      this._swipeOffsetX = 0;
      this._applyHorizontalTransform(true);
    });

    // Mouse drag support (for desktop/Chromebook horizontal swipe & zoomed pan)
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      this._dragActive = true;
      this._gestureMoved = false;
      this._dragStartX = e.clientX;
      this._dragStartY = e.clientY;
      this._dragBasePanX = this.panX;
      this._dragBasePanY = this.panY;
      this._swipeOffsetX = 0;
      this._swipeStartTime = performance.now();
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.isOpen || !this._dragActive || this.settings.viewerNavigationMode !== 'horizontal') return;
      const rawDx = e.clientX - this._dragStartX;
      const rawDy = e.clientY - this._dragStartY;
      const { dx, dy } = this.orientation ? this.orientation.remapDelta(rawDx, rawDy) : { dx: rawDx, dy: rawDy };
      if (Math.hypot(dx, dy) > 6) this._gestureMoved = true;

      if (this.zoomScale > 1.02) {
        this.panX = this._dragBasePanX + dx;
        this.panY = this._dragBasePanY + dy;
      } else {
        this._swipeOffsetX = dx;
      }
      this._applyHorizontalTransform(false);
    });

    window.addEventListener('mouseup', () => {
      if (!this.isOpen || !this._dragActive || this.settings.viewerNavigationMode !== 'horizontal') return;
      this._dragActive = false;
      if (Math.abs(this._swipeOffsetX) > 64) {
        if (this._swipeOffsetX < 0 && this.currentIndex < this.images.length - 1) {
          this.goHorizontal(1);
          return;
        }
        if (this._swipeOffsetX > 0 && this.currentIndex > 0) {
          this.goHorizontal(-1);
          return;
        }
      }
      this._swipeOffsetX = 0;
      this._applyHorizontalTransform(true);
    });

    // Click / double-click HUD toggle & zoom toggle
    el.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (this._gestureMoved) {
        this._gestureMoved = false;
        return;
      }
      const now = performance.now();
      if (now - this._lastTapTime < 280) {
        this._lastTapTime = 0;
        this._setHorizontalZoom(this.zoomScale > 1.15 ? 1 : 2.25);
      } else {
        this._lastTapTime = now;
        this._toggleHud();
      }
    });
  }

  _setHorizontalZoom(nextScale) {
    this.zoomScale = Math.max(0.5, Math.min(8, nextScale));
    if (this.zoomScale <= 1.01) {
      this.panX = 0;
      this.panY = 0;
    }
    this._applyHorizontalTransform(false);
    this._updateHud();
  }

  // =========================================================================
  // SHARED ZOOM, KEYBOARD & RESIZE CONTROLS
  // =========================================================================
  adjustZoom(factor) {
    if (!this.isOpen) return;
    if (this.settings.viewerNavigationMode === 'vertical') {
      this._setVerticalZoom(this.zoomScale * factor);
    } else {
      this._setHorizontalZoom(this.zoomScale * factor);
    }
  }

  resetZoom() {
    if (!this.isOpen) return;
    if (this.settings.viewerNavigationMode === 'vertical') {
      this._setVerticalZoom(1);
    } else {
      this.panX = 0;
      this.panY = 0;
      this._setHorizontalZoom(1);
    }
  }

  _relayoutCurrentMode() {
    if (!this.isOpen) return;
    if (this.settings.viewerNavigationMode === 'vertical') {
      for (let i = 0; i < this.images.length; i++) {
        this._sizeVerticalImage(i);
      }
      requestAnimationFrame(() => this._scrollToVerticalIndex(this.currentIndex, 'auto'));
    } else {
      this._applyHorizontalTransform(false);
    }
  }

  _onResize() {
    this._relayoutCurrentMode();
  }

  _stopKeyboardScroll() {
    this._heldKeyDir = 0;
    this._kbScrollVel = 0;
    this._kbLastTs = 0;
    if (this._kbScrollRaf) {
      cancelAnimationFrame(this._kbScrollRaf);
      this._kbScrollRaf = 0;
    }
  }

  _ensureKeyboardScrollLoop() {
    if (this._kbScrollRaf) return;
    this._kbLastTs = performance.now();

    const step = (now) => {
      if (!this.isOpen || !this._vScrollEl || this.settings.viewerNavigationMode !== 'vertical') {
        this._stopKeyboardScroll();
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - this._kbLastTs) / 1000));
      this._kbLastTs = now;

      if (this._heldKeyDir !== 0) {
        // Smoothly accelerate toward comfortable continuous glide speed
        const targetVel = this._heldKeyDir * 1150;
        const accelFactor = 1 - Math.exp(-9 * dt);
        this._kbScrollVel += (targetVel - this._kbScrollVel) * accelFactor;
      } else {
        // Soft deceleration / coast to a stop after releasing the arrow key
        this._kbScrollVel *= Math.exp(-11 * dt);
      }

      if (Math.abs(this._kbScrollVel) > 12) {
        this._vScrollEl.scrollTop += this._kbScrollVel * dt;
        this._kbScrollRaf = requestAnimationFrame(step);
      } else {
        this._kbScrollVel = 0;
        this._kbScrollRaf = 0;
      }
    };

    this._kbScrollRaf = requestAnimationFrame(step);
  }

  _onKeyUp(e) {
    if (e.key === 'ArrowDown' && this._heldKeyDir === 1) {
      this._heldKeyDir = 0;
    } else if (e.key === 'ArrowUp' && this._heldKeyDir === -1) {
      this._heldKeyDir = 0;
    }
  }

  _onKeyDown(e) {
    if (!this.isOpen) return;
    if (document.getElementById('modal-root')?.classList.contains('modal--open')) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;

    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
      return;
    }
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      this.adjustZoom(1.25);
      return;
    }
    if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      this.adjustZoom(1 / 1.25);
      return;
    }
    if (e.key === '0') {
      e.preventDefault();
      this.resetZoom();
      return;
    }
    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      if (!document.fullscreenElement) {
        this.rootEl.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
      return;
    }

    if (this.settings.viewerNavigationMode === 'horizontal') {
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        this.goHorizontal(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.goHorizontal(-1);
      }
    } else if (this._vScrollEl) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        this._heldKeyDir = dir;
        if (!e.repeat) {
          // Give a gentle smooth impulse on tap (~130px glide) without jumping to next photo
          const tapImpulse = 520;
          if (Math.sign(this._kbScrollVel) !== dir || Math.abs(this._kbScrollVel) < tapImpulse) {
            this._kbScrollVel = dir * tapImpulse;
          }
        }
        this._ensureKeyboardScrollLoop();
      } else if (e.key === ' ') {
        e.preventDefault();
        const delta = (e.shiftKey ? -1 : 1) * Math.round(this._vScrollEl.clientHeight * 0.72);
        this._vScrollEl.scrollBy({ top: delta, behavior: 'smooth' });
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        if (this.currentIndex < this.images.length - 1) {
          this._scrollToVerticalIndex(this.currentIndex + 1, 'smooth');
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        if (this.currentIndex > 0) {
          this._scrollToVerticalIndex(this.currentIndex - 1, 'smooth');
        }
      }
    }
  }
}

export { ZOOM_LABELS };
