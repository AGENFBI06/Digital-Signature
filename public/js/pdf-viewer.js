/**
 * PDF.js Multi-Page Renderer with Zoom & Page Tracking
 */

function ensurePdfWorker() {
  if (window.pdfjsLib && !window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
}

ensurePdfWorker();

export class PdfViewer {
  constructor({ scrollContainer, onPageChange }) {
    this.scrollContainer = scrollContainer;
    this.onPageChange = onPageChange;
    this.pdfDoc = null;
    this.scale = 1.0;
    this.currentPage = 1;
    this.pageViews = []; // [{ pageNumber, wrapper, overlayLayer, pdfWidthPt, pdfHeightPt }]
  }

  async load(uint8Array) {
    if (!window.pdfjsLib) {
      throw new Error('Library PDF.js gagal dimuat. Periksa koneksi internet Anda.');
    }
    ensurePdfWorker();

    try {
      const loadingTask = window.pdfjsLib.getDocument({
        data: uint8Array.slice(),
        cMapUrl: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/cmaps/',
        cMapPacked: true,
      });
      this.pdfDoc = await loadingTask.promise;
    } catch (workerErr) {
      // Retry without Web Worker if cross-origin/worker loading is blocked
      if (workerErr?.name === 'PasswordException') {
        throw new Error('File PDF dilindungi kata sandi (terenkripsi).');
      }
      const fallbackTask = window.pdfjsLib.getDocument({
        data: uint8Array.slice(),
        disableWorker: true,
      });
      this.pdfDoc = await fallbackTask.promise;
    }

    this.currentPage = 1;
    await this.renderAllPages();
    return this.pdfDoc.numPages;
  }

  getPageCount() {
    return this.pdfDoc ? this.pdfDoc.numPages : 0;
  }

  getPageView(pageNumber) {
    return this.pageViews.find((p) => p.pageNumber === pageNumber) || null;
  }

  async setScale(newScale) {
    const clamped = Math.min(2.0, Math.max(0.5, Number(newScale.toFixed(2))));
    if (clamped === this.scale) return this.scale;
    this.scale = clamped;
    await this.renderAllPages();
    return this.scale;
  }

  scrollToPage(pageNumber) {
    const view = this.getPageView(pageNumber);
    if (!view) return;
    this.currentPage = pageNumber;
    view.wrapper.scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.onPageChange?.(this.currentPage, this.getPageCount());
  }

  async renderAllPages() {
    if (!this.pdfDoc) return [];

    // Preserve existing overlay DOM elements across zoom re-renders if needed by caller
    this.scrollContainer.innerHTML = '';
    this.pageViews = [];

    const measuredWidth =
      this.scrollContainer.clientWidth ||
      this.scrollContainer.parentElement?.clientWidth ||
      760;
    const containerWidth = Math.max(320, measuredWidth - 48);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    for (let pageNumber = 1; pageNumber <= this.pdfDoc.numPages; pageNumber++) {
      const page = await this.pdfDoc.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });

      // Fit comfortably inside container at scale = 1.0 (capped at 760px width for crisp SaaS reading)
      const fitScale = Math.min(760, containerWidth) / baseViewport.width;
      const renderScale = fitScale * this.scale;
      const viewport = page.getViewport({ scale: renderScale });

      const wrapper = document.createElement('div');
      wrapper.className = 'pdf-page-wrapper';
      wrapper.dataset.pageNumber = String(pageNumber);
      wrapper.style.width = `${Math.round(viewport.width)}px`;
      wrapper.style.height = `${Math.round(viewport.height)}px`;

      const canvas = document.createElement('canvas');
      canvas.className = 'pdf-page-canvas';
      canvas.width = Math.round(viewport.width * dpr);
      canvas.height = Math.round(viewport.height * dpr);
      canvas.style.width = `${Math.round(viewport.width)}px`;
      canvas.style.height = `${Math.round(viewport.height)}px`;

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const overlayLayer = document.createElement('div');
      overlayLayer.className = 'pdf-overlay-layer';
      overlayLayer.dataset.pageNumber = String(pageNumber);

      const pageBadge = document.createElement('div');
      pageBadge.className =
        'pointer-events-none absolute bottom-2 right-2.5 px-2 py-0.5 rounded bg-slate-900/60 text-white text-[10px] font-medium';
      pageBadge.textContent = `Hal ${pageNumber}`;

      wrapper.appendChild(canvas);
      wrapper.appendChild(overlayLayer);
      wrapper.appendChild(pageBadge);
      this.scrollContainer.appendChild(wrapper);

      await page.render({ canvasContext: ctx, viewport }).promise;

      this.pageViews.push({
        pageNumber,
        wrapper,
        overlayLayer,
        widthPx: viewport.width,
        heightPx: viewport.height,
        pdfWidthPt: baseViewport.width,
        pdfHeightPt: baseViewport.height,
      });
    }

    this.setupScrollTracker();
    return this.pageViews;
  }

  setupScrollTracker() {
    if (this._observer) {
      this._observer.disconnect();
    }
    this._observer = new IntersectionObserver(
      (entries) => {
        let bestEntry = null;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (!bestEntry || entry.intersectionRatio > bestEntry.intersectionRatio) {
              bestEntry = entry;
            }
          }
        }
        if (bestEntry) {
          const pageNumber = Number.parseInt(bestEntry.target.dataset.pageNumber, 10);
          if (pageNumber && pageNumber !== this.currentPage) {
            this.currentPage = pageNumber;
            this.onPageChange?.(this.currentPage, this.getPageCount());
          }
        }
      },
      { root: this.scrollContainer, threshold: [0.25, 0.55, 0.85] }
    );

    this.pageViews.forEach((pv) => this._observer.observe(pv.wrapper));
  }
}
