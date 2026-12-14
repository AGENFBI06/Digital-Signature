/**
 * Word (.docx) Multi-Page Viewer with Zoom & Interactive Overlay Support
 * Uses docx-preview when available, with a JSZip XML fallback.
 */

export class DocxViewer {
  constructor({ scrollContainer, onPageChange }) {
    this.scrollContainer = scrollContainer;
    this.onPageChange = onPageChange;
    this.docxBytes = null;
    this.scale = 1.0;
    this.currentPage = 1;
    this.pageViews = [];
    this._baseSections = [];
  }

  async load(uint8Array) {
    if (!window.JSZip) {
      throw new Error('Library JSZip gagal dimuat. Periksa koneksi internet Anda.');
    }
    this.docxBytes = uint8Array.slice();
    this.currentPage = 1;
    await this.renderAllPages();
    return this.pageViews.length || 1;
  }

  getPageCount() {
    return this.pageViews.length || 0;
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

  async extractFallbackSections() {
    const zip = await window.JSZip.loadAsync(this.docxBytes);
    const docXmlFile = zip.file('word/document.xml');
    if (!docXmlFile) {
      throw new Error('File Word (.docx) tidak valid (word/document.xml tidak ditemukan).');
    }
    const xmlText = await docXmlFile.async('string');
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
    const paragraphs = Array.from(xmlDoc.getElementsByTagName('w:p'));

    const section = document.createElement('section');
    section.style.width = '794px';
    section.style.minHeight = '1123px';
    section.style.padding = '56px 64px';
    section.style.background = '#ffffff';
    section.style.color = '#0f172a';
    section.style.fontFamily = "'Plus Jakarta Sans', Calibri, sans-serif";
    section.style.fontSize = '14px';
    section.style.lineHeight = '1.65';

    for (const p of paragraphs) {
      const texts = Array.from(p.getElementsByTagName('w:t')).map((t) => t.textContent || '');
      const line = texts.join('');
      const el = document.createElement('p');
      el.style.marginBottom = '10px';
      el.textContent = line || '\u00A0';
      section.appendChild(el);
    }

    return [section];
  }

  async renderRawSections() {
    const staging = document.createElement('div');
    staging.style.position = 'fixed';
    staging.style.left = '-99999px';
    staging.style.top = '0';
    staging.style.visibility = 'hidden';
    document.body.appendChild(staging);

    try {
      if (window.docx?.renderAsync) {
        await window.docx.renderAsync(this.docxBytes.buffer.slice(0), staging, null, {
          className: 'docx-sf',
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          useBase64URL: true,
        });

        const sections = Array.from(staging.querySelectorAll('section.docx-sf'));
        if (sections.length > 0) {
          return sections.map((sec) => {
            const rect = sec.getBoundingClientRect();
            const clone = sec.cloneNode(true);
            clone.style.margin = '0';
            clone.style.boxShadow = 'none';
            return {
              node: clone,
              naturalWidth: Math.max(520, rect.width || sec.offsetWidth || 794),
              naturalHeight: Math.max(700, rect.height || sec.offsetHeight || 1123),
            };
          });
        }
      }
    } catch (err) {
      console.warn('docx-preview fallback:', err);
    } finally {
      staging.remove();
    }

    const fallbackSections = await this.extractFallbackSections();
    return fallbackSections.map((sec) => ({
      node: sec,
      naturalWidth: 794,
      naturalHeight: 1123,
    }));
  }

  async renderAllPages() {
    if (!this.docxBytes) return [];

    this.scrollContainer.innerHTML = '';
    this.pageViews = [];

    const rawSections = await this.renderRawSections();
    const measuredWidth =
      this.scrollContainer.clientWidth ||
      this.scrollContainer.parentElement?.clientWidth ||
      760;
    const containerWidth = Math.max(320, measuredWidth - 48);

    rawSections.forEach((secData, idx) => {
      const pageNumber = idx + 1;
      const fitScale = Math.min(760, containerWidth) / secData.naturalWidth;
      const renderScale = fitScale * this.scale;

      const displayW = Math.round(secData.naturalWidth * renderScale);
      const displayH = Math.round(secData.naturalHeight * renderScale);

      const wrapper = document.createElement('div');
      wrapper.className = 'pdf-page-wrapper';
      wrapper.dataset.pageNumber = String(pageNumber);
      wrapper.style.width = `${displayW}px`;
      wrapper.style.height = `${displayH}px`;
      wrapper.style.overflow = 'hidden';

      const scaledInner = document.createElement('div');
      scaledInner.style.width = `${secData.naturalWidth}px`;
      scaledInner.style.height = `${secData.naturalHeight}px`;
      scaledInner.style.transformOrigin = 'top left';
      scaledInner.style.transform = `scale(${renderScale})`;
      scaledInner.style.pointerEvents = 'none';
      scaledInner.appendChild(secData.node);

      const overlayLayer = document.createElement('div');
      overlayLayer.className = 'pdf-overlay-layer';
      overlayLayer.dataset.pageNumber = String(pageNumber);

      const pageBadge = document.createElement('div');
      pageBadge.className =
        'pointer-events-none absolute bottom-2 right-2.5 px-2 py-0.5 rounded bg-slate-900/60 text-white text-[10px] font-medium';
      pageBadge.textContent = `Hal ${pageNumber}`;

      wrapper.appendChild(scaledInner);
      wrapper.appendChild(overlayLayer);
      wrapper.appendChild(pageBadge);
      this.scrollContainer.appendChild(wrapper);

      this.pageViews.push({
        pageNumber,
        wrapper,
        overlayLayer,
        widthPx: displayW,
        heightPx: displayH,
      });
    });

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
