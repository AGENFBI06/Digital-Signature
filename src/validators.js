const DOC_ID_REGEX = /^[A-Za-z0-9_-]{8,64}$/;
const SHA256_REGEX = /^[a-f0-9]{64}$/i;

function isValidDocId(docId) {
  return typeof docId === 'string' && DOC_ID_REGEX.test(docId);
}

function isPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 5) return false;
  return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
}

function isDocxBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  // DOCX files are OOXML ZIP archives starting with "PK"
  return buffer[0] === 0x50 && buffer[1] === 0x4b;
}

function sanitizeText(value, maxLength = 120) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

function sanitizeFilename(filename, docType = 'pdf') {
  const defaultExt = docType === 'docx' ? '.docx' : '.pdf';
  const cleaned = sanitizeText(filename, 180)
    .replace(/[^a-zA-Z0-9._\-\s]/g, '_')
    .replace(/\s+/g, '_');
  if (!cleaned) return `signed-document${defaultExt}`;
  if (cleaned.toLowerCase().endsWith(defaultExt)) return cleaned;
  return `${cleaned}${defaultExt}`;
}

function validateDocumentMetadata(raw) {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: 'Metadata tidak valid.' };
  }

  const docId = sanitizeText(raw.docId, 64);
  if (!isValidDocId(docId)) {
    return { valid: false, error: 'Format ID dokumen tidak valid.' };
  }

  const signerName = sanitizeText(raw.signerName, 100);
  if (!signerName) {
    return { valid: false, error: 'Nama penandatangan wajib diisi.' };
  }

  const docType = raw.docType === 'docx' ? 'docx' : 'pdf';
  const signerEmail = sanitizeText(raw.signerEmail, 120);
  const signerTitle = sanitizeText(raw.signerTitle, 100);
  const originalFilename = sanitizeFilename(raw.originalFilename || `document.${docType}`, docType);
  const signedAt = sanitizeText(raw.signedAt, 64) || new Date().toISOString();
  const qrMode = raw.qrMode === 'raw' ? 'raw' : 'verify';
  const pageCount = Number.isInteger(raw.pageCount) && raw.pageCount > 0 ? raw.pageCount : 1;
  const signatureCount =
    Number.isInteger(raw.signatureCount) && raw.signatureCount > 0 ? raw.signatureCount : 1;
  const originalHash =
    typeof raw.originalHash === 'string' && SHA256_REGEX.test(raw.originalHash)
      ? raw.originalHash.toLowerCase()
      : null;

  return {
    valid: true,
    data: {
      docId,
      docType,
      signerName,
      signerEmail,
      signerTitle,
      originalFilename,
      signedAt,
      qrMode,
      pageCount,
      signatureCount,
      originalHash,
    },
  };
}

module.exports = {
  isValidDocId,
  isPdfBuffer,
  isDocxBuffer,
  sanitizeText,
  sanitizeFilename,
  validateDocumentMetadata,
};
