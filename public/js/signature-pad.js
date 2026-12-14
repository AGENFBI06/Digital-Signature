/**
 * Signature Studio Controller (3 Modes: Draw Manual, Type Name, Upload PNG)
 */

const HANDWRITING_FONTS = [
  { id: 'dancing', label: 'Elegan Klasik', family: "'Dancing Script', cursive", cssClass: 'font-sig-dancing' },
  { id: 'vibes', label: 'Kaligrafi Formal', family: "'Great Vibes', cursive", cssClass: 'font-sig-vibes' },
  { id: 'caveat', label: 'Tulis Cepat Natural', family: "'Caveat', cursive", cssClass: 'font-sig-caveat' },
  { id: 'pacifico', label: 'Tebal Modern', family: "'Pacifico', cursive", cssClass: 'font-sig-pacifico' },
  { id: 'alex', label: 'Halus Eksekutif', family: "'Alex Brush', cursive", cssClass: 'font-sig-alex' },
];

/**
 * Trims transparent edges from a canvas and returns a crisp PNG data URL + aspect ratio.
 */
function trimCanvasToPng(sourceCanvas, padding = 12) {
  const ctx = sourceCanvas.getContext('2d');
  const { width, height } = sourceCanvas;
  const imageData = ctx.getImageData(0, 0, width, height);
  const { data } = imageData;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  const cropX = Math.max(0, minX - padding);
  const cropY = Math.max(0, minY - padding);
  const cropW = Math.min(width - cropX, maxX - minX + 1 + padding * 2);
  const cropH = Math.min(height - cropY, maxY - minY + 1 + padding * 2);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = cropW;
  outCanvas.height = cropH;
  const outCtx = outCanvas.getContext('2d');
  outCtx.drawImage(sourceCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

  return {
    dataUrl: outCanvas.toDataURL('image/png'),
    width: cropW,
    height: cropH,
    aspectRatio: cropW / cropH,
  };
}

export class SignatureStudio {
  constructor({ onSave, onNotify }) {
    this.onSave = onSave;
    this.onNotify = onNotify;

    this.activeTab = 'draw';
    this.drawColor = '#0f172a';
    this.drawThickness = 2.5;
    this.typeColor = '#0f172a';
    this.selectedFont = HANDWRITING_FONTS[0];
    this.uploadedRawImage = null;
    this.uploadedProcessed = null;
    this.signaturePad = null;

    this.cacheElements();
    this.bindEvents();
    this.renderFontChoices();
  }

  cacheElements() {
    this.modal = document.getElementById('signatureModal');
    this.drawCanvas = document.getElementById('drawCanvas');
    this.tabButtons = document.querySelectorAll('.sig-tab-btn');
    this.tabPanels = {
      draw: document.getElementById('sigTabDraw'),
      type: document.getElementById('sigTabType'),
      upload: document.getElementById('sigTabUpload'),
    };
    this.inkColorBtns = document.querySelectorAll('.ink-color-btn');
    this.customInkColor = document.getElementById('customInkColor');
    this.thicknessRange = document.getElementById('inkThicknessRange');
    this.thicknessLabel = document.getElementById('inkThicknessLabel');

    this.typedSigInput = document.getElementById('typedSigInput');
    this.typeColorBtns = document.querySelectorAll('.type-color-btn');
    this.fontChoiceGrid = document.getElementById('fontChoiceGrid');

    this.sigImageInput = document.getElementById('sigImageInput');
    this.sigUploadDropzone = document.getElementById('sigUploadDropzone');
    this.optRemoveWhiteBg = document.getElementById('optRemoveWhiteBg');
    this.uploadSigPreviewBox = document.getElementById('uploadSigPreviewBox');
    this.uploadSigPreviewImg = document.getElementById('uploadSigPreviewImg');
  }

  bindEvents() {
    document.getElementById('btnOpenSigModal').addEventListener('click', () => this.open());
    document.getElementById('btnCloseSigModal').addEventListener('click', () => this.close());
    document.getElementById('btnCancelSigModal').addEventListener('click', () => this.close());
    document.getElementById('btnSaveSignature').addEventListener('click', () => this.handleSave());

    this.tabButtons.forEach((btn) => {
      btn.addEventListener('click', () => this.switchTab(btn.dataset.sigTab));
    });

    // Draw controls
    this.inkColorBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setDrawColor(btn.dataset.inkColor);
        this.inkColorBtns.forEach((b) => b.classList.remove('ring-2', 'ring-offset-2', 'ring-blue-500'));
        btn.classList.add('ring-2', 'ring-offset-2', 'ring-blue-500');
      });
    });

    this.customInkColor.addEventListener('input', (e) => {
      this.setDrawColor(e.target.value);
      this.inkColorBtns.forEach((b) => b.classList.remove('ring-2', 'ring-offset-2', 'ring-blue-500'));
    });

    this.thicknessRange.addEventListener('input', (e) => {
      const val = Number.parseFloat(e.target.value);
      this.drawThickness = val;
      this.thicknessLabel.textContent = `${val}px`;
      if (this.signaturePad) {
        this.signaturePad.minWidth = Math.max(0.5, val * 0.45);
        this.signaturePad.maxWidth = val * 1.35;
      }
    });

    document.getElementById('btnDrawClear').addEventListener('click', () => {
      if (this.signaturePad) this.signaturePad.clear();
    });

    document.getElementById('btnDrawUndo').addEventListener('click', () => {
      if (!this.signaturePad) return;
      const data = this.signaturePad.toData();
      if (data.length > 0) {
        data.pop();
        this.signaturePad.fromData(data);
      }
    });

    // Type controls
    this.typedSigInput.addEventListener('input', () => this.renderFontChoices());
    this.typeColorBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.typeColor = btn.dataset.typeColor;
        this.typeColorBtns.forEach((b) => b.classList.remove('ring-2', 'ring-offset-2', 'ring-blue-500'));
        btn.classList.add('ring-2', 'ring-offset-2', 'ring-blue-500');
        this.renderFontChoices();
      });
    });

    // Upload controls
    this.sigUploadDropzone.addEventListener('click', () => this.sigImageInput.click());
    this.sigUploadDropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      this.sigUploadDropzone.classList.add('border-blue-500', 'bg-blue-50/50');
    });
    this.sigUploadDropzone.addEventListener('dragleave', () => {
      this.sigUploadDropzone.classList.remove('border-blue-500', 'bg-blue-50/50');
    });
    this.sigUploadDropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      this.sigUploadDropzone.classList.remove('border-blue-500', 'bg-blue-50/50');
      const file = e.dataTransfer?.files?.[0];
      if (file) this.loadUploadedImage(file);
    });

    this.sigImageInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) this.loadUploadedImage(file);
    });

    this.optRemoveWhiteBg.addEventListener('change', () => {
      if (this.uploadedRawImage) this.processUploadedImage();
    });
  }

  open(defaultName = '') {
    this.modal.classList.remove('hidden');
    if (defaultName && !this.typedSigInput.value.trim()) {
      this.typedSigInput.value = defaultName;
      this.renderFontChoices();
    }
    requestAnimationFrame(() => this.initOrResizeCanvas());
  }

  close() {
    this.modal.classList.add('hidden');
  }

  switchTab(tab) {
    this.activeTab = tab;
    this.tabButtons.forEach((btn) => {
      const isSelected = btn.dataset.sigTab === tab;
      btn.classList.toggle('bg-white', isSelected);
      btn.classList.toggle('text-slate-900', isSelected);
      btn.classList.toggle('shadow-xs', isSelected);
      btn.classList.toggle('text-slate-500', !isSelected);
    });

    Object.entries(this.tabPanels).forEach(([key, panel]) => {
      panel.classList.toggle('hidden', key !== tab);
    });

    if (tab === 'draw') {
      requestAnimationFrame(() => this.initOrResizeCanvas());
    }
  }

  initOrResizeCanvas() {
    const ratio = Math.max(window.devicePixelRatio || 1, 1);
    const rect = this.drawCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const existingData = this.signaturePad ? this.signaturePad.toData() : null;
    this.drawCanvas.width = rect.width * ratio;
    this.drawCanvas.height = rect.height * ratio;
    const ctx = this.drawCanvas.getContext('2d');
    ctx.scale(ratio, ratio);

    if (!this.signaturePad) {
      this.signaturePad = new window.SignaturePad(this.drawCanvas, {
        penColor: this.drawColor,
        minWidth: Math.max(0.5, this.drawThickness * 0.45),
        maxWidth: this.drawThickness * 1.35,
      });
    } else {
      this.signaturePad.clear();
      if (existingData && existingData.length > 0) {
        this.signaturePad.fromData(existingData);
      }
    }
  }

  setDrawColor(color) {
    this.drawColor = color;
    this.customInkColor.value = color;
    if (this.signaturePad) {
      this.signaturePad.penColor = color;
    }
  }

  renderFontChoices() {
    const sampleText = this.typedSigInput.value.trim() || 'Budi Santoso';
    this.fontChoiceGrid.innerHTML = '';

    HANDWRITING_FONTS.forEach((font) => {
      const isSelected = this.selectedFont.id === font.id;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = [
        'text-left p-3.5 rounded-xl border transition flex flex-col justify-between gap-2',
        isSelected
          ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-500/20'
          : 'border-slate-200 bg-white hover:border-slate-300',
      ].join(' ');

      const preview = document.createElement('div');
      preview.className = `${font.cssClass} text-3xl leading-tight truncate py-1`;
      preview.style.color = this.typeColor;
      preview.textContent = sampleText;

      const meta = document.createElement('div');
      meta.className = 'text-[11px] font-medium text-slate-500 flex items-center justify-between';
      meta.textContent = font.label;

      card.appendChild(preview);
      card.appendChild(meta);
      card.addEventListener('click', () => {
        this.selectedFont = font;
        this.renderFontChoices();
      });

      this.fontChoiceGrid.appendChild(card);
    });
  }

  generateTypedSignaturePng() {
    const text = this.typedSigInput.value.trim();
    if (!text) {
      this.onNotify('Masukkan nama terlebih dahulu pada kolom teks.', 'error');
      return null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 300;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Adjust font size based on character length so long names fit cleanly
    const fontSize = text.length > 22 ? 84 : text.length > 14 ? 104 : 124;
    ctx.font = `${fontSize}px ${this.selectedFont.family}`;
    ctx.fillStyle = this.typeColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);

    return trimCanvasToPng(canvas, 16);
  }

  loadUploadedImage(file) {
    if (!file.type.startsWith('image/')) {
      this.onNotify('Harap unggah file gambar (PNG, JPG, WebP).', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        this.uploadedRawImage = img;
        this.processUploadedImage();
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  processUploadedImage() {
    if (!this.uploadedRawImage) return;
    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(this.uploadedRawImage.width, this.uploadedRawImage.height));
    const width = Math.max(1, Math.round(this.uploadedRawImage.width * scale));
    const height = Math.max(1, Math.round(this.uploadedRawImage.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(this.uploadedRawImage, 0, 0, width, height);

    if (this.optRemoveWhiteBg.checked) {
      const imgData = ctx.getImageData(0, 0, width, height);
      const { data } = imgData;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        // Make near-white pixels transparent with smooth edge feathering
        const minChannel = Math.min(r, g, b);
        if (minChannel > 230) {
          data[i + 3] = 0;
        } else if (minChannel > 195) {
          const factor = (230 - minChannel) / 35;
          data[i + 3] = Math.round(data[i + 3] * factor);
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const trimmed = trimCanvasToPng(canvas, 10);
    if (!trimmed) {
      this.onNotify('Gambar tanda tangan tampak kosong setelah diproses.', 'error');
      return;
    }

    this.uploadedProcessed = trimmed;
    this.uploadSigPreviewImg.src = trimmed.dataUrl;
    this.uploadSigPreviewBox.classList.remove('hidden');
  }

  async handleSave() {
    let result = null;
    let label = 'Tanda Tangan';

    if (this.activeTab === 'draw') {
      if (!this.signaturePad || this.signaturePad.isEmpty()) {
        this.onNotify('Silakan goreskan tanda tangan Anda terlebih dahulu.', 'error');
        return;
      }
      result = trimCanvasToPng(this.drawCanvas, 12);
      label = 'Tanda Tangan Gambar';
    } else if (this.activeTab === 'type') {
      // Ensure selected font is loaded before rasterizing
      try {
        await document.fonts.load(`64px ${this.selectedFont.family}`);
      } catch {
        // Proceed with available font metrics
      }
      result = this.generateTypedSignaturePng();
      label = this.typedSigInput.value.trim() || 'Tanda Tangan Ketik';
    } else if (this.activeTab === 'upload') {
      if (!this.uploadedProcessed) {
        this.onNotify('Silakan unggah file gambar tanda tangan terlebih dahulu.', 'error');
        return;
      }
      result = this.uploadedProcessed;
      label = 'Tanda Tangan PNG';
    }

    if (!result) return;

    this.onSave({
      id: `sig_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      mode: this.activeTab,
      ...result,
    });

    this.close();
  }
}
