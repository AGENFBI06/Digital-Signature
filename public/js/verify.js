import { DocxViewer } from './docx-viewer.js';

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

function getDocIdFromUrl() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

function formatTime(isoString) {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'full',
      timeStyle: 'medium',
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

async function renderSignedPdf(fileUrl) {
  const container = document.getElementById('verifyPreviewContainer');
  const badge = document.getElementById('docPageBadge');
  container.innerHTML = '';

  let pdfDoc;
  try {
    pdfDoc = await window.pdfjsLib.getDocument(fileUrl).promise;
  } catch {
    pdfDoc = await window.pdfjsLib.getDocument({ url: fileUrl, disableWorker: true }).promise;
  }

  badge.textContent = `PDF • ${pdfDoc.numPages} halaman`;

  const containerWidth = Math.max(280, container.clientWidth - 32);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(760, containerWidth) / baseViewport.width;
    const viewport = page.getViewport({ scale });

    const wrapper = document.createElement('div');
    wrapper.className = 'pdf-page-wrapper';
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

    wrapper.appendChild(canvas);
    container.appendChild(wrapper);
    await page.render({ canvasContext: ctx, viewport }).promise;
  }
}

async function renderSignedDocx(fileUrl) {
  const container = document.getElementById('verifyPreviewContainer');
  const badge = document.getElementById('docPageBadge');

  const res = await fetch(fileUrl);
  if (!res.ok) {
    throw new Error('Gagal mengunduh berkas Word untuk pratinjau.');
  }
  const buffer = await res.arrayBuffer();
  const viewer = new DocxViewer({ scrollContainer: container });
  const pages = await viewer.load(new Uint8Array(buffer));
  badge.textContent = `Word (.docx) • ${pages} halaman`;
}

async function initVerifyPage() {
  const loadingEl = document.getElementById('verifyLoading');
  const errorEl = document.getElementById('verifyError');
  const contentEl = document.getElementById('verifyContent');

  const docId = getDocIdFromUrl();
  if (!docId) {
    loadingEl.classList.add('hidden');
    errorEl.classList.remove('hidden');
    return;
  }

  try {
    const res = await fetch(`/api/documents/${encodeURIComponent(docId)}`);
    const data = await res.json();

    if (!res.ok || !data.ok || !data.document) {
      throw new Error(data.error || 'Dokumen tidak ditemukan.');
    }

    const doc = data.document;
    const fileUrl = `/api/documents/${encodeURIComponent(doc.docId)}/file`;

    document.getElementById('bannerSignerName').textContent = doc.signerName;
    document.getElementById('metaSigner').textContent = doc.signerName;
    document.getElementById('metaFilename').textContent = doc.originalFilename;
    document.getElementById('metaTimestamp').textContent = formatTime(doc.signedAt);
    document.getElementById('metaDocId').textContent = doc.docId;

    const btnOpenRaw = document.getElementById('btnOpenRawFile');
    const btnDownload = document.getElementById('btnDownloadVerifiedFile');
    const btnCompare = document.getElementById('btnCompareFile');
    if (btnCompare) {
      btnCompare.href = `/cek?docId=${encodeURIComponent(doc.docId)}`;
    }
    btnOpenRaw.href = fileUrl;
    btnDownload.href = `${fileUrl}?download=1`;
    btnDownload.textContent = doc.docType === 'docx' ? 'Unduh Word (.docx)' : 'Unduh PDF';
    if (doc.docType === 'docx') {
      btnOpenRaw.classList.add('hidden');
    }

    if (!doc.integrityValid) {
      const banner = document.getElementById('statusBanner');
      banner.className =
        'px-5 py-4 bg-amber-50 border-b border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3';
      document.getElementById('statusIconWrap').className =
        'w-10 h-10 rounded-full bg-amber-600 text-white flex items-center justify-center shrink-0';
      document.getElementById('statusTitle').textContent = 'Peringatan Integritas Dokumen';
      document.getElementById('statusTitle').className = 'text-base font-bold text-amber-950';
      document.getElementById('statusSubtitle').textContent =
        'Hash dokumen di database tidak cocok dengan catatan awal.';
      document.getElementById('statusSubtitle').className = 'text-xs text-amber-800';
    }

    loadingEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    if (doc.docType === 'docx') {
      await renderSignedDocx(fileUrl);
    } else {
      await renderSignedPdf(fileUrl);
    }
  } catch (err) {
    loadingEl.classList.add('hidden');
    document.getElementById('verifyErrorMessage').textContent =
      err.message || 'Gagal memverifikasi dokumen.';
    errorEl.classList.remove('hidden');
  }
}

initVerifyPage();
