import { sha256Hex } from './pdf-signer.js';

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

const DOC_ID_PATTERN = /DOC-[A-Za-z0-9_-]{6,60}/;

const tabBtnFile = document.getElementById('tabBtnFile');
const tabBtnQr = document.getElementById('tabBtnQr');
const panelFile = document.getElementById('panelFile');
const panelQr = document.getElementById('panelQr');

const verifyFileInput = document.getElementById('verifyFileInput');
const verifyDropzone = document.getElementById('verifyDropzone');
const refDocIdInput = document.getElementById('refDocIdInput');
const btnReverifyFile = document.getElementById('btnReverifyFile');
const fileResultBox = document.getElementById('fileResultBox');

const qrVideo = document.getElementById('qrVideo');
const qrCameraPlaceholder = document.getElementById('qrCameraPlaceholder');
const qrScanFrame = document.getElementById('qrScanFrame');
const cameraStatusBadge = document.getElementById('cameraStatusBadge');
const btnStartCamera = document.getElementById('btnStartCamera');
const btnStopCamera = document.getElementById('btnStopCamera');
const qrFileInput = document.getElementById('qrFileInput');
const manualQrForm = document.getElementById('manualQrForm');
const manualQrInput = document.getElementById('manualQrInput');
const qrResultBox = document.getElementById('qrResultBox');

let lastSelectedFile = null;
let lastComputedHash = '';
let cameraStream = null;
let scanLoopTimer = null;

function formatTime(isoString) {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'full',
      timeStyle: 'medium',
    }).format(new Date(isoString));
  } catch {
    return isoString || '-';
  }
}

function extractDocIdFromString(text) {
  if (!text || typeof text !== 'string') return '';
  const urlMatch = text.match(/\/(?:verify|api\/documents)\/([A-Za-z0-9_-]{8,64})/i);
  if (urlMatch) return urlMatch[1];
  const directMatch = text.match(DOC_ID_PATTERN);
  return directMatch ? directMatch[0] : '';
}

function switchTab(mode) {
  const isFile = mode === 'file';
  panelFile.classList.toggle('hidden', !isFile);
  panelQr.classList.toggle('hidden', isFile);

  tabBtnFile.className = isFile
    ? 'py-2.5 px-4 rounded-xl bg-white text-slate-900 font-semibold text-xs sm:text-sm shadow-xs flex items-center justify-center gap-2 transition'
    : 'py-2.5 px-4 rounded-xl text-slate-600 hover:text-slate-900 font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition';

  tabBtnQr.className = !isFile
    ? 'py-2.5 px-4 rounded-xl bg-white text-slate-900 font-semibold text-xs sm:text-sm shadow-xs flex items-center justify-center gap-2 transition'
    : 'py-2.5 px-4 rounded-xl text-slate-600 hover:text-slate-900 font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition';

  if (isFile) {
    stopCamera();
  }
}

/**
 * Extracts embedded SignFlow DocID from PDF metadata/bytes or DOCX ZIP entries.
 */
async function detectEmbeddedDocId(uint8, filename) {
  const lower = (filename || '').toLowerCase();

  if (lower.endsWith('.docx') && window.JSZip) {
    try {
      const zip = await window.JSZip.loadAsync(uint8);
      for (const entryName of Object.keys(zip.files)) {
        const mediaMatch = entryName.match(/signflow_(DOC-[A-Za-z0-9_-]+)_\d+\.png$/);
        if (mediaMatch) return mediaMatch[1];
      }
      const coreXml = await zip.file('docProps/core.xml')?.async('string');
      if (coreXml) {
        const found = extractDocIdFromString(coreXml);
        if (found) return found;
      }
    } catch {
      // Continue
    }
  }

  if (lower.endsWith('.pdf') && window.PDFLib) {
    try {
      const pdfDoc = await window.PDFLib.PDFDocument.load(uint8, { ignoreEncryption: true });
      const candidates = [pdfDoc.getKeywords(), pdfDoc.getSubject(), pdfDoc.getTitle()].filter(Boolean);
      for (const candidate of candidates) {
        const found = extractDocIdFromString(String(candidate));
        if (found) return found;
      }
    } catch {
      // Fallback to raw byte scan
    }
  }

  try {
    const rawAscii = new TextDecoder('latin1').decode(uint8);
    const match = rawAscii.match(/DocID:(DOC-[A-Za-z0-9_-]{8,64})/) || rawAscii.match(DOC_ID_PATTERN);
    if (match) return match[1] || match[0];
  } catch {
    // Ignore
  }

  return '';
}

function buildInfoCell(label, value, mono = false) {
  const box = document.createElement('div');
  box.className = 'p-3 rounded-xl bg-white border border-slate-200/80';
  const lbl = document.createElement('span');
  lbl.className = 'block text-[11px] text-slate-500';
  lbl.textContent = label;
  const val = document.createElement('span');
  val.className = `block mt-0.5 text-xs font-semibold text-slate-900 break-all ${mono ? 'font-mono text-[11px]' : ''}`;
  val.textContent = value || '-';
  box.appendChild(lbl);
  box.appendChild(val);
  return box;
}

function renderFileVerifyResult(result, filename) {
  fileResultBox.classList.remove('hidden');
  fileResultBox.innerHTML = '';

  const isValid = result.status === 'VALID';
  const isTampered = result.status === 'TAMPERED';

  fileResultBox.className = isValid
    ? 'rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 space-y-4'
    : 'rounded-2xl border border-rose-200 bg-rose-50/70 p-5 space-y-4';

  const header = document.createElement('div');
  header.className = 'flex items-start gap-3';

  const iconWrap = document.createElement('div');
  iconWrap.className = isValid
    ? 'w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0'
    : 'w-10 h-10 rounded-full bg-rose-600 text-white flex items-center justify-center shrink-0';
  iconWrap.innerHTML = isValid
    ? '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5"/></svg>'
    : '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"/></svg>';

  const titleWrap = document.createElement('div');
  const title = document.createElement('h3');
  title.className = isValid ? 'text-base font-bold text-emerald-950' : 'text-base font-bold text-rose-950';
  title.textContent = isValid
    ? 'DOKUMEN ASLI & VALID'
    : isTampered
    ? 'FILE TIDAK VALID — TERINDIKASI TELAH DIUBAH'
    : 'FILE TIDAK VALID / TIDAK TERDAFTAR';

  const msg = document.createElement('p');
  msg.className = isValid ? 'text-xs text-emerald-800 mt-0.5' : 'text-xs text-rose-800 mt-0.5';
  msg.textContent = result.message;

  titleWrap.appendChild(title);
  titleWrap.appendChild(msg);
  header.appendChild(iconWrap);
  header.appendChild(titleWrap);
  fileResultBox.appendChild(header);

  const grid = document.createElement('div');
  grid.className = 'grid grid-cols-1 sm:grid-cols-2 gap-3';
  grid.appendChild(buildInfoCell('File yang Diuji', filename));
  grid.appendChild(buildInfoCell('SHA-256 File Anda', result.uploadedHash, true));

  if (result.document) {
    grid.appendChild(buildInfoCell('ID Dokumen Terdaftar', result.document.docId, true));
    grid.appendChild(buildInfoCell('Penandatangan Resmi', result.document.signerName));
    grid.appendChild(buildInfoCell('Waktu Penandatanganan', formatTime(result.document.signedAt)));
    grid.appendChild(buildInfoCell('SHA-256 Dokumen Asli', result.document.signedHash, true));
  }
  fileResultBox.appendChild(grid);

  if (result.document) {
    const footer = document.createElement('div');
    footer.className = 'flex flex-wrap gap-2 pt-1';

    const viewLink = document.createElement('a');
    viewLink.href = `/verify/${encodeURIComponent(result.document.docId)}`;
    viewLink.className =
      'px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition';
    viewLink.textContent = 'Lihat Dokumen Asli di Server';
    footer.appendChild(viewLink);

    fileResultBox.appendChild(footer);
  }
}

async function runFileVerification(sha256, filename, explicitDocId) {
  fileResultBox.classList.remove('hidden');
  fileResultBox.className = 'rounded-2xl border border-slate-200 bg-slate-50 p-5 text-xs text-slate-600';
  fileResultBox.textContent = 'Memeriksa sidik jari SHA-256 ke database SignFlow...';

  try {
    const res = await fetch('/api/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sha256,
        docId: explicitDocId || undefined,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Gagal memverifikasi file.');
    }
    renderFileVerifyResult(data, filename);
  } catch (err) {
    fileResultBox.className = 'rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-700 font-medium';
    fileResultBox.textContent = err.message || 'Gagal menghubungi server verifikasi.';
  }
}

async function handleVerifyFileSelection(file) {
  if (!file) return;
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.pdf') && !lower.endsWith('.docx')) {
    fileResultBox.classList.remove('hidden');
    fileResultBox.className = 'rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 font-medium';
    fileResultBox.textContent = 'Harap unggah file berformat .pdf atau .docx.';
    return;
  }

  lastSelectedFile = file;
  btnReverifyFile.disabled = false;

  const buffer = await file.arrayBuffer();
  const uint8 = new Uint8Array(buffer);
  lastComputedHash = await sha256Hex(uint8);

  const detectedId = await detectEmbeddedDocId(uint8, file.name);
  if (detectedId && !refDocIdInput.value.trim()) {
    refDocIdInput.value = detectedId;
  }

  await runFileVerification(lastComputedHash, file.name, refDocIdInput.value.trim());
}

function renderQrVerificationResult(doc, rawQrText) {
  qrResultBox.classList.remove('hidden');
  const isValid = Boolean(doc?.integrityValid);

  qrResultBox.className = isValid
    ? 'rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 space-y-4'
    : 'rounded-2xl border border-rose-200 bg-rose-50/70 p-5 space-y-4';
  qrResultBox.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'flex items-start gap-3';

  const iconWrap = document.createElement('div');
  iconWrap.className = isValid
    ? 'w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0'
    : 'w-10 h-10 rounded-full bg-rose-600 text-white flex items-center justify-center shrink-0';
  iconWrap.innerHTML = isValid
    ? '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5"/></svg>'
    : '<svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"/></svg>';

  const titleWrap = document.createElement('div');
  const title = document.createElement('h3');
  title.className = isValid ? 'text-base font-bold text-emerald-950' : 'text-base font-bold text-rose-950';
  title.textContent = isValid
    ? 'QR TERVERIFIKASI — DOKUMEN ASLI SIGNFLOW'
    : 'QR TIDAK VALID / INTEGRITAS TERGANGGU';

  const sub = document.createElement('p');
  sub.className = isValid ? 'text-xs text-emerald-800 mt-0.5' : 'text-xs text-rose-800 mt-0.5';
  sub.textContent = isValid
    ? `Kode QR valid dan terhubung ke dokumen asli milik ${doc.signerName}.`
    : 'Data QR tidak cocok dengan dokumen asli di server.';

  titleWrap.appendChild(title);
  titleWrap.appendChild(sub);
  header.appendChild(iconWrap);
  header.appendChild(titleWrap);
  qrResultBox.appendChild(header);

  const grid = document.createElement('div');
  grid.className = 'grid grid-cols-1 sm:grid-cols-2 gap-3';
  grid.appendChild(buildInfoCell('Penandatangan', doc.signerName));
  grid.appendChild(buildInfoCell('Nama Dokumen', doc.originalFilename));
  grid.appendChild(buildInfoCell('ID Dokumen', doc.docId, true));
  grid.appendChild(buildInfoCell('Waktu Tanda Tangan', formatTime(doc.signedAt)));
  grid.appendChild(buildInfoCell('SHA-256 Dokumen Asli', doc.signedHash, true));
  grid.appendChild(buildInfoCell('Isi QR Terbaca', rawQrText, true));
  qrResultBox.appendChild(grid);

  const actions = document.createElement('div');
  actions.className = 'flex flex-wrap gap-2.5 pt-1';

  const openVerify = document.createElement('a');
  openVerify.href = `/verify/${encodeURIComponent(doc.docId)}`;
  openVerify.className =
    'px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition';
  openVerify.textContent = 'Buka & Unduh Dokumen Asli';

  const crossCheckBtn = document.createElement('button');
  crossCheckBtn.type = 'button';
  crossCheckBtn.className =
    'px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-semibold transition';
  crossCheckBtn.textContent = 'Cocokkan dengan File PDF/Word Saya';
  crossCheckBtn.addEventListener('click', () => {
    refDocIdInput.value = doc.docId;
    switchTab('file');
    if (lastSelectedFile && lastComputedHash) {
      runFileVerification(lastComputedHash, lastSelectedFile.name, doc.docId);
    }
  });

  actions.appendChild(openVerify);
  actions.appendChild(crossCheckBtn);
  qrResultBox.appendChild(actions);
}

async function verifyDecodedQrText(rawText) {
  const docId = extractDocIdFromString(rawText);
  qrResultBox.classList.remove('hidden');

  if (!docId) {
    qrResultBox.className = 'rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-700 font-medium';
    qrResultBox.textContent = `Kode QR terbaca ("${rawText}"), tetapi bukan tautan verifikasi SignFlow yang valid.`;
    return;
  }

  qrResultBox.className = 'rounded-2xl border border-slate-200 bg-slate-50 p-5 text-xs text-slate-600';
  qrResultBox.textContent = `Memverifikasi QR untuk ID Dokumen ${docId}...`;

  try {
    const res = await fetch(`/api/documents/${encodeURIComponent(docId)}`);
    const data = await res.json();
    if (!res.ok || !data.ok || !data.document) {
      throw new Error(data.error || 'Dokumen pada Kode QR ini tidak ditemukan di SignFlow.');
    }
    renderQrVerificationResult(data.document, rawText);
  } catch (err) {
    qrResultBox.className = 'rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-700 font-medium';
    qrResultBox.textContent = err.message || 'QR tidak valid atau dokumen tidak ditemukan.';
  }
}

function decodeQrFromCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (window.jsQR) {
    const code = window.jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (code?.data) return code.data;
  }
  return null;
}

async function decodeQrFromImageSource(source) {
  if ('BarcodeDetector' in window) {
    try {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const results = await detector.detect(source);
      if (results?.[0]?.rawValue) return results[0].rawValue;
    } catch {
      // Fallback to jsQR
    }
  }

  const canvas = document.createElement('canvas');
  const w = source.videoWidth || source.naturalWidth || source.width;
  const h = source.videoHeight || source.naturalHeight || source.height;
  if (!w || !h) return null;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, w, h);
  return decodeQrFromCanvas(canvas);
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    cameraStatusBadge.textContent = 'Kamera tidak didukung di browser ini';
    return;
  }

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    qrVideo.srcObject = cameraStream;
    await qrVideo.play();

    qrVideo.classList.remove('hidden');
    qrCameraPlaceholder.classList.add('hidden');
    qrScanFrame.classList.remove('hidden');
    btnStartCamera.classList.add('hidden');
    btnStopCamera.classList.remove('hidden');
    cameraStatusBadge.textContent = 'Memindai QR...';

    const scanTick = async () => {
      if (!cameraStream) return;
      if (qrVideo.readyState >= 2) {
        const decoded = await decodeQrFromImageSource(qrVideo);
        if (decoded) {
          stopCamera();
          manualQrInput.value = decoded;
          await verifyDecodedQrText(decoded);
          return;
        }
      }
      scanLoopTimer = setTimeout(scanTick, 250);
    };
    scanTick();
  } catch (err) {
    cameraStatusBadge.textContent = 'Izin kamera ditolak / tidak tersedia';
    qrResultBox.classList.remove('hidden');
    qrResultBox.className = 'rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800';
    qrResultBox.textContent = `Tidak dapat mengakses kamera (${err.message}). Gunakan unggah gambar/PDF QR di sebelah kanan.`;
  }
}

function stopCamera() {
  clearTimeout(scanLoopTimer);
  scanLoopTimer = null;
  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => t.stop());
    cameraStream = null;
  }
  qrVideo.srcObject = null;
  qrVideo.classList.add('hidden');
  qrCameraPlaceholder.classList.remove('hidden');
  qrScanFrame.classList.add('hidden');
  btnStartCamera.classList.remove('hidden');
  btnStopCamera.classList.add('hidden');
  cameraStatusBadge.textContent = 'Kamera nonaktif';
}

async function handleQrFileUpload(file) {
  if (!file) return;
  const lower = file.name.toLowerCase();

  qrResultBox.classList.remove('hidden');
  qrResultBox.className = 'rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600';
  qrResultBox.textContent = 'Memindai Kode QR dari file...';

  try {
    if (lower.endsWith('.pdf')) {
      if (!window.pdfjsLib) throw new Error('Library PDF.js gagal dimuat.');
      const buf = await file.arrayBuffer();
      let pdfDoc;
      try {
        pdfDoc = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
      } catch {
        pdfDoc = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf), disableWorker: true }).promise;
      }

      // Scan every page at 2x resolution until QR is found
      for (let i = 1; i <= pdfDoc.numPages; i++) {
        const page = await pdfDoc.getPage(i);
        const viewport = page.getViewport({ scale: 2.2 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        const decoded = decodeQrFromCanvas(canvas);
        if (decoded) {
          manualQrInput.value = decoded;
          await verifyDecodedQrText(decoded);
          return;
        }
      }
      throw new Error('Tidak ditemukan Kode QR SignFlow pada halaman PDF tersebut.');
    }

    const imgUrl = URL.createObjectURL(file);
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Gagal membaca gambar.'));
      img.src = imgUrl;
    });
    const decoded = await decodeQrFromImageSource(img);
    URL.revokeObjectURL(imgUrl);

    if (!decoded) {
      throw new Error('Kode QR tidak terbaca dari gambar tersebut. Pastikan gambar jelas.');
    }
    manualQrInput.value = decoded;
    await verifyDecodedQrText(decoded);
  } catch (err) {
    qrResultBox.className = 'rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 font-medium';
    qrResultBox.textContent = err.message || 'Gagal memindai QR.';
  }
}

// Event Bindings
tabBtnFile.addEventListener('click', () => switchTab('file'));
tabBtnQr.addEventListener('click', () => switchTab('qr'));

document.getElementById('btnPickVerifyFile').addEventListener('click', (e) => {
  e.stopPropagation();
  verifyFileInput.click();
});
verifyDropzone.addEventListener('click', () => verifyFileInput.click());
verifyFileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleVerifyFileSelection(file);
  verifyFileInput.value = '';
});

['dragover', 'dragenter'].forEach((evt) => {
  verifyDropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    verifyDropzone.classList.add('border-blue-500', 'bg-blue-50/50');
  });
});
['dragleave', 'drop'].forEach((evt) => {
  verifyDropzone.addEventListener(evt, () => {
    verifyDropzone.classList.remove('border-blue-500', 'bg-blue-50/50');
  });
});
verifyDropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) handleVerifyFileSelection(file);
});

btnReverifyFile.addEventListener('click', () => {
  if (lastSelectedFile && lastComputedHash) {
    runFileVerification(lastComputedHash, lastSelectedFile.name, refDocIdInput.value.trim());
  }
});

btnStartCamera.addEventListener('click', startCamera);
btnStopCamera.addEventListener('click', stopCamera);

document.getElementById('btnPickQrImage').addEventListener('click', () => qrFileInput.click());
qrFileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleQrFileUpload(file);
  qrFileInput.value = '';
});

manualQrForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = manualQrInput.value.trim();
  if (text) verifyDecodedQrText(text);
});

// Check query parameters (?docId=... or ?tab=qr)
const params = new URLSearchParams(window.location.search);
if (params.get('docId')) {
  refDocIdInput.value = params.get('docId');
}
if (params.get('tab') === 'qr') {
  switchTab('qr');
}
