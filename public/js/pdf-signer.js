/**
 * PDF Signing Engine using pdf-lib & QRCode Generator
 * Embeds signatures, signer name caption, and scannable QR + Name stamp (without extra certificate pages).
 */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function pureJsSha256Hex(uint8Array) {
  const bytes = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

export async function sha256Hex(uint8Array) {
  if (globalThis.crypto?.subtle?.digest) {
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', uint8Array);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return pureJsSha256Hex(uint8Array);
}

/**
 * Generates a crisp QR code PNG data URL with signer name label underneath.
 */
export function generateQrCodePngDataUrl(text, sizePx = 280, labelText = '') {
  if (!window.qrcode) {
    throw new Error('Library QR Code gagal dimuat.');
  }

  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();

  const moduleCount = qr.getModuleCount();
  const quietZone = 3;
  const totalModules = moduleCount + quietZone * 2;
  const cellSize = Math.floor(sizePx / totalModules);
  const qrDrawSize = cellSize * totalModules;
  const cleanLabel = (labelText || '').trim();
  const extraLabelHeight = cleanLabel ? 36 : 0;

  const canvas = document.createElement('canvas');
  canvas.width = qrDrawSize;
  canvas.height = qrDrawSize + extraLabelHeight;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#0f172a';
  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (qr.isDark(row, col)) {
        ctx.fillRect(
          (col + quietZone) * cellSize,
          (row + quietZone) * cellSize,
          cellSize,
          cellSize
        );
      }
    }
  }

  if (cleanLabel) {
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(cleanLabel, canvas.width / 2, qrDrawSize + 22, canvas.width - 14);
  }

  return canvas.toDataURL('image/png');
}

export function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.split(',')[1];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Creates a clean sample agreement PDF for instant testing.
 */
export async function createSampleAgreementPdf() {
  const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const { height } = page.getSize();

  page.drawRectangle({
    x: 48,
    y: height - 70,
    width: 499,
    height: 4,
    color: rgb(0.145, 0.388, 0.922),
  });

  page.drawText('SURAT PERJANJIAN KERJASAMA DIGITAL', {
    x: 48,
    y: height - 105,
    size: 16,
    font: fontBold,
    color: rgb(0.059, 0.09, 0.165),
  });

  page.drawText('Nomor Dokumen Contoh: SPK/SF/2026/001', {
    x: 48,
    y: height - 128,
    size: 10,
    font: fontRegular,
    color: rgb(0.39, 0.45, 0.55),
  });

  const paragraphs = [
    'Dokumen ini dibuat sebagai berkas contoh interaktif untuk menguji proses tanda tangan',
    'digital pada platform SignFlow. Anda dapat menempatkan tanda tangan di kolom bawah,',
    'menggeser serta mengubah ukurannya, dan menyematkan Kode QR verifikasi.',
    '',
    'Pasal 1 - Keabsahan Tanda Tangan Elektronik',
    'Para pihak sepakat bahwa tanda tangan digital yang dibubuhkan pada dokumen ini',
    'sah dan dapat diverifikasi melalui pemindaian Kode QR yang tertera pada dokumen.',
  ];

  let cursorY = height - 175;
  for (const line of paragraphs) {
    const isHeading = line.startsWith('Pasal ');
    page.drawText(line, {
      x: 48,
      y: cursorY,
      size: isHeading ? 11.5 : 10.5,
      font: isHeading ? fontBold : fontRegular,
      color: isHeading ? rgb(0.059, 0.09, 0.165) : rgb(0.2, 0.25, 0.33),
    });
    cursorY -= isHeading ? 20 : 18;
  }

  page.drawRectangle({
    x: 48,
    y: 135,
    width: 220,
    height: 110,
    borderColor: rgb(0.8, 0.84, 0.89),
    borderWidth: 1,
    color: rgb(0.98, 0.99, 1),
  });
  page.drawText('Area Tanda Tangan:', {
    x: 58,
    y: 228,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.39, 0.45, 0.55),
  });

  page.drawRectangle({
    x: 325,
    y: 135,
    width: 220,
    height: 110,
    borderColor: rgb(0.8, 0.84, 0.89),
    borderWidth: 1,
    color: rgb(0.98, 0.99, 1),
  });
  page.drawText('Area QR & Nama:', {
    x: 335,
    y: 228,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.39, 0.45, 0.55),
  });

  return pdfDoc.save();
}

/**
 * Signs the PDF with placed signatures, signer name caption, and QR + Name stamp.
 * No extra certificate page is appended.
 */
export async function buildSignedPdf({
  originalPdfBytes,
  placedItems,
  metadata,
  qrTargetUrl,
  options,
}) {
  const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
  const pdfDoc = await PDFDocument.load(originalPdfBytes, { ignoreEncryption: true });
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const pages = pdfDoc.getPages();

  const itemsToEmbed = placedItems.map((item) => ({ ...item }));
  const hasManualQr = itemsToEmbed.some((item) => item.type === 'qr');

  // Auto-place a compact QR + Name stamp on the signed page if none was manually placed
  if (!hasManualQr && options.autoEmbedQr !== false) {
    const firstSig = itemsToEmbed.find((item) => item.type === 'signature');
    const targetPageNum = firstSig ? firstSig.pageNumber : pages.length;
    const targetPage = pages[targetPageNum - 1] || pages[0];
    const { width: pW, height: pH } = targetPage.getSize();
    const wRatio = 0.16;
    const hRatio = (wRatio * (pW / pH)) / (280 / 316);
    itemsToEmbed.push({
      type: 'qr',
      pageNumber: targetPageNum,
      xRatio: 0.8,
      yRatio: Math.max(0.04, 0.95 - hRatio),
      wRatio,
      hRatio,
    });
  }

  const qrLabel = metadata.signerName;
  const embeddedImages = new Map();

  for (const item of itemsToEmbed) {
    const src =
      item.type === 'qr'
        ? generateQrCodePngDataUrl(qrTargetUrl, 320, qrLabel)
        : item.dataUrl;

    if (!embeddedImages.has(src)) {
      const pngBytes = dataUrlToUint8Array(src);
      embeddedImages.set(src, await pdfDoc.embedPng(pngBytes));
    }
    item._embeddedSrc = src;
  }

  for (const item of itemsToEmbed) {
    const page = pages[item.pageNumber - 1];
    if (!page) continue;

    const { width: pageW, height: pageH } = page.getSize();
    const img = embeddedImages.get(item._embeddedSrc);

    const boxW = item.wRatio * pageW;
    const boxH = item.hRatio * pageH;
    const boxX = item.xRatio * pageW;
    const boxY = pageH - item.yRatio * pageH - boxH;

    page.drawImage(img, {
      x: boxX,
      y: boxY,
      width: boxW,
      height: boxH,
    });

    // Clean signer name directly beneath signature (no certificate clutter)
    if (item.type === 'signature' && options.includeSignatureCaption) {
      const captionY = Math.max(8, boxY - 11);
      page.drawText(metadata.signerName, {
        x: Math.max(8, boxX),
        y: captionY,
        size: 8.5,
        font: fontRegular,
        color: rgb(0.12, 0.16, 0.24),
      });
    }
  }

  // Standard PDF document properties
  pdfDoc.setTitle(`Signed - ${metadata.originalFilename}`);
  pdfDoc.setAuthor(metadata.signerName);
  pdfDoc.setSubject(`Signed by ${metadata.signerName} (${metadata.docId})`);
  pdfDoc.setCreator('SignFlow');
  pdfDoc.setKeywords([`DocID:${metadata.docId}`, `Signer:${metadata.signerName}`]);

  return pdfDoc.save();
}
