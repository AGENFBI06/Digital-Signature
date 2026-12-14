const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { isValidDocId } = require('./validators');

class DocumentDatabase {
  constructor(dbPath) {
    this.dbPath = path.resolve(dbPath);
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });

    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        doc_id TEXT PRIMARY KEY,
        doc_type TEXT NOT NULL DEFAULT 'pdf',
        original_filename TEXT NOT NULL,
        mime_type TEXT NOT NULL DEFAULT 'application/pdf',
        signer_name TEXT NOT NULL,
        signer_title TEXT DEFAULT '',
        signer_email TEXT DEFAULT '',
        signed_at TEXT NOT NULL,
        qr_mode TEXT NOT NULL DEFAULT 'verify',
        page_count INTEGER NOT NULL DEFAULT 1,
        signature_count INTEGER NOT NULL DEFAULT 1,
        original_hash TEXT,
        signed_hash TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL,
        file_blob BLOB NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_documents_created_at
      ON documents (created_at DESC);
    `);
  }

  computeSha256(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }

  mapRowToMetadata(row) {
    if (!row) return null;
    return {
      docId: row.doc_id,
      docType: row.doc_type,
      originalFilename: row.original_filename,
      mimeType: row.mime_type,
      signerName: row.signer_name,
      signerTitle: row.signer_title || '',
      signerEmail: row.signer_email || '',
      signedAt: row.signed_at,
      qrMode: row.qr_mode,
      pageCount: row.page_count,
      signatureCount: row.signature_count,
      originalHash: row.original_hash || null,
      signedHash: row.signed_hash,
      fileSizeBytes: row.file_size_bytes,
      storedAt: row.created_at,
    };
  }

  saveDocument(docId, fileBuffer, metadata) {
    if (!isValidDocId(docId)) {
      throw new Error('Invalid document ID');
    }

    const signedHash = this.computeSha256(fileBuffer);
    const createdAt = new Date().toISOString();
    const docType = metadata.docType === 'docx' ? 'docx' : 'pdf';
    const mimeType =
      docType === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';

    const stmt = this.db.prepare(`
      INSERT INTO documents (
        doc_id, doc_type, original_filename, mime_type,
        signer_name, signer_title, signer_email, signed_at,
        qr_mode, page_count, signature_count, original_hash,
        signed_hash, file_size_bytes, file_blob, created_at
      ) VALUES (
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?
      )
      ON CONFLICT(doc_id) DO UPDATE SET
        doc_type = excluded.doc_type,
        original_filename = excluded.original_filename,
        mime_type = excluded.mime_type,
        signer_name = excluded.signer_name,
        signer_title = excluded.signer_title,
        signer_email = excluded.signer_email,
        signed_at = excluded.signed_at,
        qr_mode = excluded.qr_mode,
        page_count = excluded.page_count,
        signature_count = excluded.signature_count,
        original_hash = excluded.original_hash,
        signed_hash = excluded.signed_hash,
        file_size_bytes = excluded.file_size_bytes,
        file_blob = excluded.file_blob,
        created_at = excluded.created_at
    `);

    stmt.run(
      docId,
      docType,
      metadata.originalFilename,
      mimeType,
      metadata.signerName,
      metadata.signerTitle || '',
      metadata.signerEmail || '',
      metadata.signedAt,
      metadata.qrMode || 'verify',
      metadata.pageCount || 1,
      metadata.signatureCount || 1,
      metadata.originalHash || null,
      signedHash,
      fileBuffer.length,
      fileBuffer,
      createdAt
    );

    return this.getMetadata(docId);
  }

  getMetadata(docId) {
    if (!isValidDocId(docId)) return null;
    const row = this.db
      .prepare(`
        SELECT doc_id, doc_type, original_filename, mime_type,
               signer_name, signer_title, signer_email, signed_at,
               qr_mode, page_count, signature_count, original_hash,
               signed_hash, file_size_bytes, created_at
        FROM documents
        WHERE doc_id = ?
      `)
      .get(docId);
    return this.mapRowToMetadata(row);
  }

  getFileRecord(docId) {
    if (!isValidDocId(docId)) return null;
    const row = this.db
      .prepare(`
        SELECT doc_id, doc_type, original_filename, mime_type, file_blob
        FROM documents
        WHERE doc_id = ?
      `)
      .get(docId);
    if (!row) return null;
    return {
      docId: row.doc_id,
      docType: row.doc_type,
      originalFilename: row.original_filename,
      mimeType: row.mime_type,
      buffer: Buffer.from(row.file_blob),
    };
  }

  verifyIntegrity(docId) {
    if (!isValidDocId(docId)) return null;
    const row = this.db
      .prepare(`
        SELECT doc_id, doc_type, original_filename, mime_type,
               signer_name, signer_title, signer_email, signed_at,
               qr_mode, page_count, signature_count, original_hash,
               signed_hash, file_size_bytes, file_blob, created_at
        FROM documents
        WHERE doc_id = ?
      `)
      .get(docId);
    if (!row) return null;

    const currentHash = this.computeSha256(Buffer.from(row.file_blob));
    const metadata = this.mapRowToMetadata(row);
    return {
      ...metadata,
      integrityValid: currentHash === row.signed_hash,
      currentHash,
    };
  }

  listRecent(limit = 15) {
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 15));
    const rows = this.db
      .prepare(`
        SELECT doc_id, doc_type, original_filename, mime_type,
               signer_name, signer_title, signer_email, signed_at,
               qr_mode, page_count, signature_count, original_hash,
               signed_hash, file_size_bytes, created_at
        FROM documents
        ORDER BY created_at DESC
        LIMIT ?
      `)
      .all(safeLimit);

    return rows.map((row) => this.mapRowToMetadata(row));
  }

  close() {
    this.db.close();
  }
}

module.exports = { DocumentDatabase };
