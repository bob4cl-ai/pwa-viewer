/**
 * Fast Viewport-Lazy Thumbnail Engine for PWA Viewer.
 *
 * Prevents UI freezes and memory spikes when opening large local or USB folders:
 * 1. IntersectionObserver queues thumbnails ONLY for cards entering the viewport
 *    (and drops pending jobs if the user scrolls past them before decoding starts).
 * 2. Concurrency-limited worker queue (max 4 simultaneous file reads/decodes) so
 *    disk I/O and the main thread stay 100% responsive.
 * 3. Uses createImageBitmap(..., { resizeWidth: 360 }) + OffscreenCanvas to produce
 *    tiny (~15 KB) thumbnails off-main-thread instead of decoding full 12MP photos
 *    into the gallery DOM. Animated GIFs and SVGs keep direct URLs so animations play.
 * 4. Bounded LRU cache (300 entries) automatically revokes oldest thumbnail blob URLs.
 */
export class ThumbnailManager {
  constructor(fileSystem, { maxConcurrency = 4, maxCacheEntries = 300, thumbWidth = 360 } = {}) {
    this.fs = fileSystem;
    this.maxConcurrency = maxConcurrency;
    this.maxCacheEntries = maxCacheEntries;
    this.thumbWidth = thumbWidth;

    this.cache = new Map(); // item.id -> { url, size, lastModified }
    this.queue = []; // Array<{ item, imgEl, onMeta, gen }>
    this.queuedIds = new Set();
    this.activeCount = 0;
    this.generation = 0;
    this.observer = null;
    this._elMap = new WeakMap(); // cardEl -> { item, imgEl, onMeta }
    this._canBitmapResize =
      typeof createImageBitmap === 'function' && typeof OffscreenCanvas !== 'undefined';
  }

  /**
   * Cancels all pending work from the previous folder and binds a fresh
   * IntersectionObserver to the gallery scroll container.
   */
  resetForContainer(scrollRootEl) {
    this.generation++;
    this.queue.length = 0;
    this.queuedIds.clear();

    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    if (!scrollRootEl) return;

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const meta = this._elMap.get(entry.target);
          if (!meta) continue;

          if (entry.isIntersecting) {
            this._enqueue(meta);
          } else {
            // If user scrolled past before it even started decoding, drop from queue
            this._dequeue(meta.item.id);
          }
        }
      },
      {
        root: scrollRootEl,
        rootMargin: '420px 0px',
      }
    );
  }

  observeCard(cardEl, item, imgEl, onMeta) {
    if (!cardEl || !item || !imgEl) return;

    // Instant cache hit (or lightweight static demo URL)
    if (item.staticUrl) {
      imgEl.src = item.staticUrl;
      imgEl.classList.add('media-thumb-img--loaded');
      return;
    }
    const cached = this.cache.get(item.id);
    if (cached) {
      // Touch LRU order
      this.cache.delete(item.id);
      this.cache.set(item.id, cached);
      imgEl.src = cached.url;
      imgEl.classList.add('media-thumb-img--loaded');
      if (onMeta && cached.size) onMeta(cached.size);
      return;
    }

    this._elMap.set(cardEl, { item, imgEl, onMeta });
    if (this.observer) {
      this.observer.observe(cardEl);
    } else {
      this._enqueue({ item, imgEl, onMeta });
    }
  }

  _enqueue({ item, imgEl, onMeta }) {
    if (imgEl.dataset.thumbDone === '1') return;
    if (this.cache.has(item.id)) {
      const cached = this.cache.get(item.id);
      imgEl.src = cached.url;
      imgEl.dataset.thumbDone = '1';
      imgEl.classList.add('media-thumb-img--loaded');
      if (onMeta && cached.size) onMeta(cached.size);
      return;
    }
    if (this.queuedIds.has(item.id)) return;
    this.queuedIds.add(item.id);
    this.queue.push({ item, imgEl, onMeta, gen: this.generation });
    this._pump();
  }

  _dequeue(itemId) {
    if (!this.queuedIds.has(itemId)) return;
    this.queuedIds.delete(itemId);
    const idx = this.queue.findIndex((j) => j.item.id === itemId);
    if (idx !== -1) this.queue.splice(idx, 1);
  }

  _pump() {
    while (this.activeCount < this.maxConcurrency && this.queue.length > 0) {
      const job = this.queue.shift();
      this.queuedIds.delete(job.item.id);
      if (job.gen !== this.generation) continue;
      this.activeCount++;
      this._processJob(job).finally(() => {
        this.activeCount--;
        this._pump();
      });
    }
  }

  async _processJob(job) {
    const { item, imgEl, onMeta, gen } = job;
    if (gen !== this.generation) return;

    try {
      const file = await this.fs.getFileObject(item);
      if (!file || gen !== this.generation) return;

      const thumbUrl = await this._createThumbnailUrl(item, file);
      if (!thumbUrl || gen !== this.generation) return;

      this._storeCache(item.id, {
        url: thumbUrl,
        size: file.size || item.size || 0,
        lastModified: file.lastModified || item.lastModified || 0,
      });

      imgEl.src = thumbUrl;
      imgEl.dataset.thumbDone = '1';
      imgEl.classList.add('media-thumb-img--loaded');
      if (onMeta && file.size) onMeta(file.size);
    } catch {
      // Keep neutral placeholder on unreadable/corrupt image
    }
  }

  async _createThumbnailUrl(item, file) {
    // Preserve native animation for GIFs and vector sharpness for SVGs/ICOs
    if (item.ext === 'gif' || item.ext === 'svg' || item.ext === 'ico') {
      return URL.createObjectURL(file);
    }

    // Fast off-main-thread downscale via createImageBitmap + OffscreenCanvas
    if (this._canBitmapResize) {
      let bitmap = null;
      try {
        bitmap = await createImageBitmap(file, {
          resizeWidth: this.thumbWidth,
          resizeQuality: 'low',
        });
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        bitmap = null;

        let blob;
        try {
          blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.78 });
        } catch {
          blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
        }
        return URL.createObjectURL(blob);
      } catch {
        if (bitmap) {
          try {
            bitmap.close();
          } catch {
            // ignore
          }
        }
      }
    }

    // Fallback for formats createImageBitmap doesn't decode (e.g., TIFF) or older browsers
    return URL.createObjectURL(file);
  }

  _storeCache(id, entry) {
    if (this.cache.has(id)) {
      this.cache.delete(id);
    } else if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) {
        const old = this.cache.get(oldestKey);
        if (old?.url?.startsWith('blob:')) URL.revokeObjectURL(old.url);
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(id, entry);
  }

  destroy() {
    this.generation++;
    this.queue.length = 0;
    this.queuedIds.clear();
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    for (const entry of this.cache.values()) {
      if (entry?.url?.startsWith('blob:')) URL.revokeObjectURL(entry.url);
    }
    this.cache.clear();
  }
}
