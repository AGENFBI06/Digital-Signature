import { SignatureStudio } from './signature-pad.js';
import { PdfViewer } from './pdf-viewer.js';
import { DocxViewer } from './docx-viewer.js';
import {
  sha256Hex,
  generateQrCodePngDataUrl,
  createSampleAgreementPdf,
  buildSignedPdf,
} from './pdf-signer.js';
import { createSampleWordDocx, buildSignedDocx } from './docx-signer.js';

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

const state = {
  docType: null, // 'pdf' | 'docx'
  originalBytes: null,
  originalFilename: '',
  originalHash: '',
  fileSizeBytes: 0,
  pageCount: 0,
  signatures: [],
  placedItems: [], // { id, type: 'signature'|'qr', pageNumber, xRatio, yRatio, wRatio, hRatio, dataUrl, label }
  selectedItemId: null,
  docId: '',
  autoOrigin: window.location.origin,
};

function generateDocId() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const randomPart =
    typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()
      : Math.random().toString(36).slice(2, 10).toUpperCase();
  return `DOC-${y}${m}${d}-${randomPart}`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatIndonesianTimestamp(date = new Date()) {
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(date);
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  const colorClasses =
    type === 'error'
      ? 'bg-rose-600 text-white'
      : type === 'success'
      ? 'bg-emerald-600 text-white'
      : 'bg-slate-900 text-white';

  toast.className = `toast-enter px-4 py-3 rounded-xl shadow-lg text-xs sm:text-sm font-medium flex items-center gap-2 ${colorClasses}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 4500);
}

function uint8ArrayToBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

// DOM Elements
const docFileInput = document.getElementById('docFileInput');
const docEmptyState = document.getElementById('docEmptyState');
const docDropzone = document.getElementById('docDropzone');
const docScrollContainer = document.getElementById('docScrollContainer');
const docToolbar = document.getElementById('docToolbar');
const signatureLibrary = document.getElementById('signatureLibrary');
const emptySigLibrary = document.getElementById('emptySigLibrary');

const signerNameInput = document.getElementById('signerNameInput');
const signerTitleInput = document.getElementById('signerTitleInput');
const signerEmailInput = document.getElementById('signerEmailInput');
const qrBaseUrlInput = document.getElementById('qrBaseUrlInput');
const qrModeSelect = document.getElementById('qrModeSelect');
const btnFinalizeDoc = document.getElementById('btnFinalizeDoc');
const btnTopFinalize = document.getElementById('btnTopFinalize');
const btnAddQrStamp = document.getElementById('btnAddQrStamp');

const onPageChange = (current, total) => {
  document.getElementById('currentPageLabel').textContent = String(current);
  document.getElementById('totalPagesLabel').textContent = String(total);
  updatePageNavButtons(current, total);
};

const pdfViewer = new PdfViewer({ scrollContainer: docScrollContainer, onPageChange });
const docxViewer = new DocxViewer({ scrollContainer: docScrollContainer, onPageChange });

function getActiveViewer() {
  return state.docType === 'docx' ? docxViewer : pdfViewer;
}

const signatureStudio = new SignatureStudio({
  onNotify: showToast,
  onSave: (sig) => {
    state.signatures.unshift(sig);
    renderSignatureLibrary();
    if (state.pageCount > 0) {
      placeItemOnActivePage({
        type: 'signature',
        dataUrl: sig.dataUrl,
        label: sig.label,
        aspectRatio: sig.aspectRatio,
      });
      showToast('Tanda tangan ditambahkan ke halaman. Geser atau ubah ukurannya.', 'success');
    } else {
      showToast('Tanda tangan tersimpan. Unggah dokumen untuk menempatkannya.', 'info');
    }
  },
});

function updatePageNavButtons(current, total) {
  document.getElementById('btnPrevPage').disabled = current <= 1;
  document.getElementById('btnNextPage').disabled = current >= total;
}

function updateStepIndicators() {
  const hasDoc = Boolean(state.originalBytes);
  const hasPlacedSig = state.placedItems.some((item) => item.type === 'signature');

  const setActive = (el, active, done) => {
    if (!el) return;
    el.className = done
      ? 'flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200'
      : active
      ? 'flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200'
      : 'flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200';
  };

  setActive(document.getElementById('stepBadge1'), !hasDoc, hasDoc);
  setActive(document.getElementById('stepBadge2'), hasDoc && !hasPlacedSig, hasPlacedSig);
  setActive(document.getElementById('stepBadge3'), hasDoc && hasPlacedSig, false);

  const canFinalize = hasDoc && hasPlacedSig;
  btnFinalizeDoc.disabled = !canFinalize;
  btnTopFinalize.disabled = !canFinalize;
  btnAddQrStamp.disabled = !hasDoc;

  document.getElementById('placedItemsCount').textContent = `${state.placedItems.length} item`;
}

function refreshDocIdAndTimestamp() {
  state.docId = generateDocId();
  document.getElementById('docIdPreview').textContent = state.docId;
  document.getElementById('timestampPreview').textContent = formatIndonesianTimestamp(new Date());
  refreshQrStampPreviews();
}

function getEffectiveQrBaseUrl() {
  const raw = qrBaseUrlInput.value.trim().replace(/\/+$/, '');
  return raw || state.autoOrigin || window.location.origin;
}

function getQrTargetUrl(docId = state.docId) {
  const base = getEffectiveQrBaseUrl();
  const mode = qrModeSelect.value;
  return mode === 'raw' ? `${base}/api/documents/${docId}/file` : `${base}/verify/${docId}`;
}

function refreshQrStampPreviews() {
  const qrItems = state.placedItems.filter((item) => item.type === 'qr');
  if (qrItems.length === 0) return;
  const qrUrl = getQrTargetUrl();
  const label = signerNameInput.value.trim() || 'Nama Penandatangan';
  const newQrDataUrl = generateQrCodePngDataUrl(qrUrl, 280, label);
  qrItems.forEach((item) => {
    item.dataUrl = newQrDataUrl;
    item.label = `QR: ${label}`;
  });
  renderAllOverlays();
}

async function loadServerInfo() {
  try {
    const res = await fetch('/api/server-info');
    const data = await res.json();
    if (data.ok && data.recommendedQrOrigin) {
      state.autoOrigin = data.recommendedQrOrigin;
      qrBaseUrlInput.value = state.autoOrigin;
      refreshQrStampPreviews();
    }
  } catch {
    qrBaseUrlInput.value = window.location.origin;
  }
}

async function handleDocumentBytes(bytes, filename, sizeBytes, docType) {
  const hadPrevious = Boolean(state.originalBytes);
  try {
    const uint8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    docEmptyState.classList.add('hidden');
    docScrollContainer.classList.remove('hidden');

    const viewer = docType === 'docx' ? docxViewer : pdfViewer;
    const numPages = await viewer.load(uint8);

    state.docType = docType;
    state.originalBytes = uint8;
    state.originalFilename = filename;
    state.fileSizeBytes = sizeBytes ?? uint8.length;
    state.pageCount = numPages;
    state.originalHash = await sha256Hex(uint8);
    state.placedItems = [];
    state.selectedItemId = null;

    refreshDocIdAndTimestamp();
    docToolbar.classList.remove('hidden');

    document.getElementById('headerDocName').textContent = `${filename} (${numPages} halaman)`;
    document.getElementById('uploadBtnLabel').textContent = 'Ganti Dokumen (PDF / Word)';
    document.getElementById('docSummaryCard').classList.remove('hidden');
    document.getElementById('docSummaryName').textContent = filename;

    const typeBadge = document.getElementById('docSummaryTypeBadge');
    typeBadge.textContent = docType === 'docx' ? 'WORD' : 'PDF';
    typeBadge.className =
      docType === 'docx'
        ? 'px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 font-semibold shrink-0'
        : 'px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-700 font-semibold shrink-0';

    document.getElementById('docSummarySize').textContent = `${formatBytes(state.fileSizeBytes)} • ${numPages} hal`;
    document.getElementById('currentPageLabel').textContent = '1';
    document.getElementById('totalPagesLabel').textContent = String(numPages);
    updatePageNavButtons(1, numPages);
    updateStepIndicators();

    showToast(`Dokumen "${filename}" siap ditandatangani.`, 'success');
  } catch (err) {
    console.error('Document load error:', err);
    if (!hadPrevious) {
      docEmptyState.classList.remove('hidden');
      docScrollContainer.classList.add('hidden');
    }
    const detail = err?.message ? ` (${err.message})` : '';
    showToast(`Gagal membaca dokumen.${detail}`, 'error');
  }
}

async function handleDocumentFile(file) {
  if (!file) return;
  const lower = file.name.toLowerCase();
  let docType = null;

  if (file.type === 'application/pdf' || file.type === 'application/x-pdf' || lower.endsWith('.pdf')) {
    docType = 'pdf';
  } else if (
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    lower.endsWith('.docx')
  ) {
    docType = 'docx';
  }

  if (!docType) {
    showToast('Harap unggah file berformat PDF (.pdf) atau Word (.docx).', 'error');
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    showToast('Ukuran file maksimal 25 MB.', 'error');
    return;
  }

  const buffer = await file.arrayBuffer();
  await handleDocumentBytes(new Uint8Array(buffer), file.name, file.size, docType);
}

function renderSignatureLibrary() {
  document.getElementById('sigCountBadge').textContent = `${state.signatures.length} tersimpan`;
  signatureLibrary.innerHTML = '';

  if (state.signatures.length === 0) {
    signatureLibrary.appendChild(emptySigLibrary);
    emptySigLibrary.classList.remove('hidden');
    return;
  }

  state.signatures.forEach((sig) => {
    const card = document.createElement('div');
    card.className =
      'p-2.5 rounded-xl border border-slate-200 bg-white hover:border-blue-300 transition flex items-center gap-3';

    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'w-20 h-12 rounded-lg checkerboard-bg border border-slate-100 flex items-center justify-center p-1 shrink-0';
    const img = document.createElement('img');
    img.src = sig.dataUrl;
    img.alt = sig.label;
    img.className = 'max-w-full max-h-full object-contain';
    thumbWrap.appendChild(img);

    const info = document.createElement('div');
    info.className = 'min-w-0 flex-1';
    const title = document.createElement('p');
    title.className = 'text-xs font-semibold text-slate-800 truncate';
    title.textContent = sig.label;
    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'mt-0.5 text-[11px] font-semibold text-blue-600 hover:underline';
    actionBtn.textContent = '+ Tempatkan di Dokumen';
    actionBtn.addEventListener('click', () => {
      if (!state.originalBytes) {
        showToast('Unggah dokumen PDF atau Word terlebih dahulu.', 'error');
        return;
      }
      placeItemOnActivePage({
        type: 'signature',
        dataUrl: sig.dataUrl,
        label: sig.label,
        aspectRatio: sig.aspectRatio,
      });
    });

    info.appendChild(title);
    info.appendChild(actionBtn);
    card.appendChild(thumbWrap);
    card.appendChild(info);
    signatureLibrary.appendChild(card);
  });
}

function placeItemOnActivePage({ type, dataUrl, label, aspectRatio }) {
  const viewer = getActiveViewer();
  const pageNumber = viewer.currentPage || 1;
  const pageView = viewer.getPageView(pageNumber);
  if (!pageView) return;

  const pageRatio = pageView.widthPx / pageView.heightPx;
  const wRatio = type === 'qr' ? 0.17 : 0.28;
  const hRatio = (wRatio * pageRatio) / (aspectRatio || 1);

  const samePageCount = state.placedItems.filter((i) => i.pageNumber === pageNumber).length;
  const offset = (samePageCount % 4) * 0.04;

  const xRatio = type === 'qr' ? 0.72 - offset : 0.12 + offset;
  const yRatio = Math.min(0.85 - hRatio, 0.65 - offset);

  const item = {
    id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type,
    pageNumber,
    xRatio: Math.max(0.02, Math.min(1 - wRatio - 0.02, xRatio)),
    yRatio: Math.max(0.02, Math.min(1 - hRatio - 0.02, yRatio)),
    wRatio,
    hRatio,
    aspectRatio: aspectRatio || 1,
    dataUrl,
    label,
  };

  state.placedItems.push(item);
  state.selectedItemId = item.id;
  renderAllOverlays();
  updateStepIndicators();
}

function renderAllOverlays() {
  const viewer = getActiveViewer();
  viewer.pageViews.forEach((pv) => {
    pv.overlayLayer.innerHTML = '';
  });

  state.placedItems.forEach((item) => {
    const pv = viewer.getPageView(item.pageNumber);
    if (!pv) return;

    const el = document.createElement('div');
    el.className = `placed-item ${state.selectedItemId === item.id ? 'is-selected' : ''}`;
    el.dataset.itemId = item.id;
    el.style.left = `${item.xRatio * 100}%`;
    el.style.top = `${item.yRatio * 100}%`;
    el.style.width = `${item.wRatio * 100}%`;
    el.style.height = `${item.hRatio * 100}%`;

    const img = document.createElement('img');
    img.src = item.dataUrl;
    img.alt = item.label;
    img.draggable = false;
    el.appendChild(img);

    const toolbar = document.createElement('div');
    toolbar.className = 'item-toolbar';

    const dupBtn = document.createElement('button');
    dupBtn.type = 'button';
    dupBtn.textContent = 'Duplikat';
    dupBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    dupBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const copy = {
        ...item,
        id: `item_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        xRatio: Math.min(0.95 - item.wRatio, item.xRatio + 0.04),
        yRatio: Math.min(0.95 - item.hRatio, item.yRatio + 0.04),
      };
      state.placedItems.push(copy);
      state.selectedItemId = copy.id;
      renderAllOverlays();
      updateStepIndicators();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'text-rose-300';
    delBtn.textContent = 'Hapus';
    delBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.placedItems = state.placedItems.filter((i) => i.id !== item.id);
      if (state.selectedItemId === item.id) state.selectedItemId = null;
      renderAllOverlays();
      updateStepIndicators();
    });

    toolbar.appendChild(dupBtn);
    toolbar.appendChild(delBtn);
    el.appendChild(toolbar);

    ['nw', 'ne', 'sw', 'se'].forEach((dir) => {
      const handle = document.createElement('div');
      handle.className = `resize-handle ${dir}`;
      handle.dataset.resizeDir = dir;
      handle.addEventListener('pointerdown', (e) => startResize(e, item, pv, el, dir));
      el.appendChild(handle);
    });

    el.addEventListener('pointerdown', (e) => {
      if (e.target.dataset.resizeDir) return;
      startDrag(e, item, pv, el);
    });

    pv.overlayLayer.appendChild(el);
  });
}

function startDrag(e, item, pv, el) {
  e.preventDefault();
  e.stopPropagation();
  state.selectedItemId = item.id;
  document.querySelectorAll('.placed-item').forEach((n) => n.classList.remove('is-selected'));
  el.classList.add('is-selected', 'is-dragging');

  const startX = e.clientX;
  const startY = e.clientY;
  const origX = item.xRatio;
  const origY = item.yRatio;
  const rect = pv.overlayLayer.getBoundingClientRect();

  const onMove = (moveEvent) => {
    const dx = (moveEvent.clientX - startX) / rect.width;
    const dy = (moveEvent.clientY - startY) / rect.height;
    item.xRatio = Math.max(0, Math.min(1 - item.wRatio, origX + dx));
    item.yRatio = Math.max(0, Math.min(1 - item.hRatio, origY + dy));
    el.style.left = `${item.xRatio * 100}%`;
    el.style.top = `${item.yRatio * 100}%`;
  };

  const onUp = () => {
    el.classList.remove('is-dragging');
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

function startResize(e, item, pv, el, dir) {
  e.preventDefault();
  e.stopPropagation();

  const startX = e.clientX;
  const rect = pv.overlayLayer.getBoundingClientRect();
  const pageRatio = rect.width / rect.height;
  const orig = { ...item };
  const minW = 0.06;

  const onMove = (moveEvent) => {
    const dxRatio = (moveEvent.clientX - startX) / rect.width;
    const signX = dir.includes('e') ? 1 : -1;
    const newW = Math.max(minW, Math.min(0.85, orig.wRatio + signX * dxRatio));
    const newH = (newW * pageRatio) / (item.aspectRatio || 1);

    let newX = orig.xRatio;
    let newY = orig.yRatio;

    if (dir.includes('w')) newX = orig.xRatio + (orig.wRatio - newW);
    if (dir.includes('n')) newY = orig.yRatio + (orig.hRatio - newH);

    if (newX < 0 || newY < 0 || newX + newW > 1 || newY + newH > 1) return;

    item.xRatio = newX;
    item.yRatio = newY;
    item.wRatio = newW;
    item.hRatio = newH;

    el.style.left = `${newX * 100}%`;
    el.style.top = `${newY * 100}%`;
    el.style.width = `${newW * 100}%`;
    el.style.height = `${newH * 100}%`;
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

function triggerFileDownload(uint8Bytes, filename, mimeType) {
  const blob = new Blob([uint8Bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function handleFinalizeDocument() {
  if (!state.originalBytes) {
    showToast('Unggah dokumen PDF atau Word terlebih dahulu.', 'error');
    return;
  }
  const signerName = signerNameInput.value.trim();
  if (!signerName) {
    signerNameInput.focus();
    showToast('Harap isi Nama Penandatangan.', 'error');
    return;
  }

  const signatureCount = state.placedItems.filter((i) => i.type === 'signature').length;
  if (signatureCount === 0) {
    showToast('Tempatkan minimal 1 tanda tangan di atas dokumen.', 'error');
    return;
  }

  const setLoading = (loading) => {
    btnFinalizeDoc.disabled = loading;
    btnTopFinalize.disabled = loading;
    btnFinalizeDoc.textContent = loading ? 'Menyimpan ke Database...' : 'Tandatangani & Unduh Dokumen';
  };

  try {
    setLoading(true);
    const now = new Date();
    const formattedTime = formatIndonesianTimestamp(now);
    document.getElementById('timestampPreview').textContent = formattedTime;

    const metadata = {
      docId: state.docId,
      docType: state.docType,
      signerName,
      signerTitle: signerTitleInput.value.trim(),
      signerEmail: signerEmailInput.value.trim(),
      originalFilename: state.originalFilename,
      signedAt: now.toISOString(),
      formattedTime,
      qrMode: qrModeSelect.value,
      pageCount: state.pageCount,
      signatureCount,
      originalHash: state.originalHash,
    };

    const qrTargetUrl = getQrTargetUrl(state.docId);
    const options = {
      includeSignatureCaption: document.getElementById('optSignatureCaption').checked,
      autoEmbedQr: document.getElementById('optAutoQr').checked,
    };

    let signedBytes;
    let mimeType;
    if (state.docType === 'docx') {
      signedBytes = await buildSignedDocx({
        originalDocxBytes: state.originalBytes,
        placedItems: state.placedItems,
        metadata,
        qrTargetUrl,
        options,
      });
      mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    } else {
      signedBytes = await buildSignedPdf({
        originalPdfBytes: state.originalBytes,
        placedItems: state.placedItems,
        metadata,
        qrTargetUrl,
        options,
      });
      mimeType = 'application/pdf';
    }

    const res = await fetch('/api/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        metadata,
        fileBase64: uint8ArrayToBase64(signedBytes),
      }),
    });

    const rawText = await res.text();
    let data = null;
    try {
      data = JSON.parse(rawText);
    } catch {
      if (res.status === 413) {
        throw new Error('Ukuran dokumen hasil melebihi batas upload Vercel (4.5 MB). Gunakan PDF/Word yang lebih kecil.');
      }
      throw new Error(`Server mengembalikan respons tidak valid (HTTP ${res.status}).`);
    }

    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'Gagal menyimpan dokumen ke database.');
    }

    const downloadFilename = `signed-${state.originalFilename}`;
    triggerFileDownload(signedBytes, downloadFilename, mimeType);
    showSuccessModal({
      docId: data.document.docId,
      signerName: data.document.signerName,
      signedHash: data.document.signedHash,
      qrTargetUrl,
      verifyPath: data.verifyPath,
      filePath: data.filePath,
    });
    showToast('Dokumen berhasil ditandatangani & disimpan ke database!', 'success');
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Gagal memproses dokumen.', 'error');
  } finally {
    setLoading(false);
    updateStepIndicators();
  }
}

function showSuccessModal({ docId, signerName, signedHash, qrTargetUrl, verifyPath, filePath }) {
  const modal = document.getElementById('successModal');
  const qrContainer = document.getElementById('resultQrPreview');
  qrContainer.innerHTML = '';

  const qrImg = document.createElement('img');
  qrImg.src = generateQrCodePngDataUrl(qrTargetUrl, 160, signerName);
  qrImg.alt = 'QR Verifikasi Dokumen';
  qrImg.className = 'w-32 h-auto block';
  qrContainer.appendChild(qrImg);

  document.getElementById('resultQrUrlText').textContent = qrTargetUrl;
  document.getElementById('resultDocId').textContent = docId;
  document.getElementById('resultSigner').textContent = signerName;
  document.getElementById('resultHash').textContent = signedHash;
  document.getElementById('resultVerifyLink').href = verifyPath;
  document.getElementById('resultDownloadAgain').href = `${filePath}?download=1`;

  modal.classList.remove('hidden');
}

async function openHistoryModal() {
  const modal = document.getElementById('historyModal');
  const container = document.getElementById('historyListContainer');
  container.innerHTML = '<p class="text-xs text-slate-500">Memuat riwayat dari database...</p>';
  modal.classList.remove('hidden');

  try {
    const res = await fetch('/api/documents');
    const data = await res.json();
    container.innerHTML = '';

    if (!data.ok || !data.documents.length) {
      container.innerHTML =
        '<p class="text-xs text-slate-500 text-center py-6">Belum ada dokumen tersimpan di database.</p>';
      return;
    }

    data.documents.forEach((doc) => {
      const row = document.createElement('div');
      row.className =
        'p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3';

      const info = document.createElement('div');
      info.className = 'min-w-0';
      const title = document.createElement('p');
      title.className = 'text-xs font-bold text-slate-900 truncate';
      title.textContent = `[${(doc.docType || 'pdf').toUpperCase()}] ${doc.originalFilename}`;

      const sub = document.createElement('p');
      sub.className = 'text-[11px] text-slate-500 mt-0.5';
      sub.textContent = `${doc.signerName} • ${doc.docId}`;

      info.appendChild(title);
      info.appendChild(sub);

      const actions = document.createElement('div');
      actions.className = 'flex items-center gap-2 shrink-0';

      const verifyBtn = document.createElement('a');
      verifyBtn.href = `/verify/${doc.docId}`;
      verifyBtn.target = '_blank';
      verifyBtn.rel = 'noopener noreferrer';
      verifyBtn.className =
        'px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100';
      verifyBtn.textContent = 'Pratinjau QR';

      const dlBtn = document.createElement('a');
      dlBtn.href = `/api/documents/${doc.docId}/file?download=1`;
      dlBtn.className =
        'px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700';
      dlBtn.textContent = 'Unduh';

      actions.appendChild(verifyBtn);
      actions.appendChild(dlBtn);
      row.appendChild(info);
      row.appendChild(actions);
      container.appendChild(row);
    });
  } catch {
    container.innerHTML =
      '<p class="text-xs text-rose-600">Gagal memuat riwayat dokumen dari database.</p>';
  }
}

function bindEvents() {
  document.getElementById('btnUploadDoc').addEventListener('click', () => docFileInput.click());
  document.getElementById('btnEmptyUpload').addEventListener('click', () => docFileInput.click());
  docFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleDocumentFile(file);
    docFileInput.value = '';
  });

  const loadSamplePdf = async () => {
    try {
      if (!window.PDFLib) throw new Error('Library pdf-lib belum siap.');
      const bytes = await createSampleAgreementPdf();
      await handleDocumentBytes(bytes, 'Perjanjian_Contoh.pdf', bytes.length, 'pdf');
    } catch (err) {
      showToast(`Gagal membuat PDF contoh: ${err.message}`, 'error');
    }
  };

  const loadSampleWord = async () => {
    try {
      const bytes = await createSampleWordDocx();
      await handleDocumentBytes(bytes, 'Perjanjian_Contoh.docx', bytes.length, 'docx');
    } catch (err) {
      showToast(`Gagal membuat Word contoh: ${err.message}`, 'error');
    }
  };

  document.getElementById('btnSamplePdf').addEventListener('click', loadSamplePdf);
  document.getElementById('btnEmptySamplePdf').addEventListener('click', loadSamplePdf);
  document.getElementById('btnSampleWord').addEventListener('click', loadSampleWord);
  document.getElementById('btnEmptySampleWord').addEventListener('click', loadSampleWord);

  ['dragover', 'dragenter'].forEach((evt) => {
    docDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      docDropzone.classList.add('border-blue-500', 'bg-blue-50/40');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    docDropzone.addEventListener(evt, () => {
      docDropzone.classList.remove('border-blue-500', 'bg-blue-50/40');
    });
  });
  docDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) handleDocumentFile(file);
  });

  // Place QR + Name stamp on active page
  btnAddQrStamp.addEventListener('click', () => {
    if (!state.originalBytes) return;
    const qrUrl = getQrTargetUrl();
    const label = signerNameInput.value.trim() || 'Nama Penandatangan';
    const qrDataUrl = generateQrCodePngDataUrl(qrUrl, 280, label);
    placeItemOnActivePage({
      type: 'qr',
      dataUrl: qrDataUrl,
      label: `QR: ${label}`,
      aspectRatio: 280 / 316,
    });
    showToast('Stempel QR & Nama ditambahkan. Geser atau ubah ukurannya.', 'success');
  });

  signerNameInput.addEventListener('input', refreshQrStampPreviews);

  document.getElementById('btnPrevPage').addEventListener('click', () => {
    const viewer = getActiveViewer();
    if (viewer.currentPage > 1) viewer.scrollToPage(viewer.currentPage - 1);
  });
  document.getElementById('btnNextPage').addEventListener('click', () => {
    const viewer = getActiveViewer();
    if (viewer.currentPage < viewer.getPageCount()) viewer.scrollToPage(viewer.currentPage + 1);
  });

  const applyZoom = async (delta) => {
    const viewer = getActiveViewer();
    const next = await viewer.setScale(viewer.scale + delta);
    document.getElementById('zoomLabel').textContent = `${Math.round(next * 100)}%`;
    renderAllOverlays();
  };
  document.getElementById('btnZoomIn').addEventListener('click', () => applyZoom(0.15));
  document.getElementById('btnZoomOut').addEventListener('click', () => applyZoom(-0.15));

  docScrollContainer.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.placed-item')) {
      state.selectedItemId = null;
      document.querySelectorAll('.placed-item').forEach((n) => n.classList.remove('is-selected'));
    }
  });

  document.getElementById('btnRegenerateDocId').addEventListener('click', refreshDocIdAndTimestamp);
  document.getElementById('btnResetQrBaseUrl').addEventListener('click', () => {
    qrBaseUrlInput.value = state.autoOrigin;
    refreshQrStampPreviews();
  });
  qrBaseUrlInput.addEventListener('input', refreshQrStampPreviews);
  qrModeSelect.addEventListener('change', refreshQrStampPreviews);

  btnFinalizeDoc.addEventListener('click', handleFinalizeDocument);
  btnTopFinalize.addEventListener('click', handleFinalizeDocument);

  document.getElementById('btnCloseSuccessModal').addEventListener('click', () => {
    document.getElementById('successModal').classList.add('hidden');
  });
  document.getElementById('btnHistory').addEventListener('click', openHistoryModal);
  document.getElementById('btnCloseHistoryModal').addEventListener('click', () => {
    document.getElementById('historyModal').classList.add('hidden');
  });
}

function initApp() {
  bindEvents();
  refreshDocIdAndTimestamp();
  updateStepIndicators();
  loadServerInfo();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
