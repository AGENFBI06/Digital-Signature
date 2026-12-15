const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { isValidDocId } = require('./validators');

function loadNodeSqlite() {
  try {
    return require('node:sqlite');
  } catch {
    return null;
  }
}

function computeSha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function normalizeMetadataInput(docId, fileBuffer, metadata) {
  const signedHash = computeSha256(fileBuffer);
  const createdAt = new Date().toISOString();
  const docType = metadata.docType === 'docx' ? 'docx' : 'pdf';
  const mimeType =
    docType === 'docx'
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'application/pdf';

  return {
    docId,
    docType,
    originalFilename: metadata.originalFilename,
    mimeType,
    signerName: metadata.signerName,
    signerTitle: metadata.signerTitle || '',
    signerEmail: metadata.signerEmail || '',
    signedAt: metadata.signedAt,
    qrMode: metadata.qrMode || 'verify',
    pageCount: metadata.pageCount || 1,
    signatureCount: metadata.signatureCount || 1,
    originalHash: metadata.originalHash || null,
    signedHash,
    fileSizeBytes: fileBuffer.length,
    storedAt: createdAt,
  };
}

/**
 * Local/Container SQLite implementation using Node.js built-in node:sqlite.
 */
class SqliteStore {
  constructor(dbPath, DatabaseSync) {
    this.dbPath = path.resolve(dbPath);
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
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

      CREATE INDEX IF NOT EXISTS idx_documents_signed_hash
      ON documents (signed_hash);
    `);
  }

  mapRow(row) {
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
    const rec = normalizeMetadataInput(docId, fileBuffer, metadata);
    this.db
      .prepare(`
        INSERT INTO documents (
          doc_id, doc_type, original_filename, mime_type,
          signer_name, signer_title, signer_email, signed_at,
          qr_mode, page_count, signature_count, original_hash,
          signed_hash, file_size_bytes, file_blob, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      `)
      .run(
        rec.docId,
        rec.docType,
        rec.originalFilename,
        rec.mimeType,
        rec.signerName,
        rec.signerTitle,
        rec.signerEmail,
        rec.signedAt,
        rec.qrMode,
        rec.pageCount,
        rec.signatureCount,
        rec.originalHash,
        rec.signedHash,
        rec.fileSizeBytes,
        fileBuffer,
        rec.storedAt
      );
    return this.getMetadata(docId);
  }

  getMetadata(docId) {
    const row = this.db
      .prepare(`
        SELECT doc_id, doc_type, original_filename, mime_type,
               signer_name, signer_title, signer_email, signed_at,
               qr_mode, page_count, signature_count, original_hash,
               signed_hash, file_size_bytes, created_at
        FROM documents WHERE doc_id = ?
      `)
      .get(docId);
    return this.mapRow(row);
  }

  findByHash(sha256) {
    const row = this.db
      .prepare(`
        SELECT doc_id, doc_type, original_filename, mime_type,
               signer_name, signer_title, signer_email, signed_at,
               qr_mode, page_count, signature_count, original_hash,
               signed_hash, file_size_bytes, created_at
        FROM documents WHERE signed_hash = ? LIMIT 1
      `)
      .get(sha256);
    return this.mapRow(row);
  }

  getFileRecord(docId) {
    const row = this.db
      .prepare('SELECT doc_id, doc_type, original_filename, mime_type, file_blob FROM documents WHERE doc_id = ?')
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
    const row = this.db
      .prepare(`
        SELECT doc_id, doc_type, original_filename, mime_type,
               signer_name, signer_title, signer_email, signed_at,
               qr_mode, page_count, signature_count, original_hash,
               signed_hash, file_size_bytes, file_blob, created_at
        FROM documents WHERE doc_id = ?
      `)
      .get(docId);
    if (!row) return null;
    const currentHash = computeSha256(Buffer.from(row.file_blob));
    return {
      ...this.mapRow(row),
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
        FROM documents ORDER BY created_at DESC LIMIT ?
      `)
      .all(safeLimit);
    return rows.map((row) => this.mapRow(row));
  }

  deleteDocument(docId) {
    const info = this.db.prepare('DELETE FROM documents WHERE doc_id = ?').run(docId);
    return info.changes > 0;
  }

  close() {
    this.db.close();
  }
}

/**
 * Fallback filesystem store for Node < 22.5 (where node:sqlite is unavailable).
 */
class FallbackFileStore {
  constructor(baseDir) {
    this.baseDir = path.resolve(baseDir);
    this.metaDir = path.join(this.baseDir, 'meta');
    this.blobDir = path.join(this.baseDir, 'blobs');
    fs.mkdirSync(this.metaDir, { recursive: true });
    fs.mkdirSync(this.blobDir, { recursive: true });
  }

  saveDocument(docId, fileBuffer, metadata) {
    const rec = normalizeMetadataInput(docId, fileBuffer, metadata);
    fs.writeFileSync(path.join(this.blobDir, `${docId}.bin`), fileBuffer);
    fs.writeFileSync(path.join(this.metaDir, `${docId}.json`), JSON.stringify(rec), 'utf8');
    return rec;
  }

  getMetadata(docId) {
    try {
      const raw = fs.readFileSync(path.join(this.metaDir, `${docId}.json`), 'utf8');
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  findByHash(sha256) {
    const files = fs.readdirSync(this.metaDir).filter((f) => f.endsWith('.json'));
    for (const f of files) {
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(this.metaDir, f), 'utf8'));
        if (meta?.signedHash === sha256) return meta;
      } catch {
        // skip
      }
    }
    return null;
  }

  getFileRecord(docId) {
    const meta = this.getMetadata(docId);
    if (!meta) return null;
    try {
      const buffer = fs.readFileSync(path.join(this.blobDir, `${docId}.bin`));
      return {
        docId: meta.docId,
        docType: meta.docType,
        originalFilename: meta.originalFilename,
        mimeType: meta.mimeType,
        buffer,
      };
    } catch {
      return null;
    }
  }

  verifyIntegrity(docId) {
    const fileRec = this.getFileRecord(docId);
    const meta = this.getMetadata(docId);
    if (!meta || !fileRec) return null;
    const currentHash = computeSha256(fileRec.buffer);
    return {
      ...meta,
      integrityValid: currentHash === meta.signedHash,
      currentHash,
    };
  }

  listRecent(limit = 15) {
    const files = fs.readdirSync(this.metaDir).filter((f) => f.endsWith('.json'));
    const list = [];
    for (const f of files) {
      try {
        list.push(JSON.parse(fs.readFileSync(path.join(this.metaDir, f), 'utf8')));
      } catch {
        // skip
      }
    }
    list.sort((a, b) => new Date(b.storedAt || 0) - new Date(a.storedAt || 0));
    return list.slice(0, limit);
  }

  deleteDocument(docId) {
    let removed = false;
    for (const target of [
      path.join(this.metaDir, `${docId}.json`),
      path.join(this.blobDir, `${docId}.bin`),
    ]) {
      try {
        fs.unlinkSync(target);
        removed = true;
      } catch {
        // ignore missing
      }
    }
    return removed;
  }

  close() {}
}

/**
 * Optional Turso (libSQL HTTP API) store for multi-instance serverless persistence (Vercel).
 */
class TursoHttpStore {
  constructor(url, authToken) {
    this.endpoint = url.replace(/^libsql:\/\//, 'https://').replace(/\/+$/, '') + '/v2/pipeline';
    this.authToken = authToken;
    this.initialized = false;
  }

  async execSql(sql, args = []) {
    const formattedArgs = args.map((val) => {
      if (val === null || val === undefined) return { type: 'null' };
      if (typeof val === 'number') return { type: 'integer', value: String(val) };
      return { type: 'text', value: String(val) };
    });

    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          { type: 'execute', stmt: { sql, args: formattedArgs } },
          { type: 'close' },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`Turso HTTP error: ${res.status}`);
    }
    const data = await res.json();
    const first = data?.results?.[0];
    if (first?.type === 'error') {
      throw new Error(first.error?.message || 'Turso SQL error');
    }
    const result = first?.response?.result;
    if (!result) return [];

    const cols = (result.cols || []).map((c) => c.name);
    return (result.rows || []).map((row) => {
      const obj = {};
      cols.forEach((col, i) => {
        const cell = row[i];
        obj[col] = cell?.type === 'null' ? null : cell?.value ?? null;
      });
      return obj;
    });
  }

  async ensureSchema() {
    if (this.initialized) return;
    await this.execSql(`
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
        file_base64 TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);
    this.initialized = true;
  }

  mapRow(row) {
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
      pageCount: Number(row.page_count || 1),
      signatureCount: Number(row.signature_count || 1),
      originalHash: row.original_hash || null,
      signedHash: row.signed_hash,
      fileSizeBytes: Number(row.file_size_bytes || 0),
      storedAt: row.created_at,
    };
  }

  async saveDocument(docId, fileBuffer, metadata) {
    await this.ensureSchema();
    const rec = normalizeMetadataInput(docId, fileBuffer, metadata);
    const fileBase64 = fileBuffer.toString('base64');

    await this.execSql(
      `INSERT INTO documents (
        doc_id, doc_type, original_filename, mime_type,
        signer_name, signer_title, signer_email, signed_at,
        qr_mode, page_count, signature_count, original_hash,
        signed_hash, file_size_bytes, file_base64, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        file_base64 = excluded.file_base64,
        created_at = excluded.created_at`,
      [
        rec.docId,
        rec.docType,
        rec.originalFilename,
        rec.mimeType,
        rec.signerName,
        rec.signerTitle,
        rec.signerEmail,
        rec.signedAt,
        rec.qrMode,
        rec.pageCount,
        rec.signatureCount,
        rec.originalHash,
        rec.signedHash,
        rec.fileSizeBytes,
        fileBase64,
        rec.storedAt,
      ]
    );

    return rec;
  }

  async getMetadata(docId) {
    await this.ensureSchema();
    const rows = await this.execSql(
      `SELECT doc_id, doc_type, original_filename, mime_type,
              signer_name, signer_title, signer_email, signed_at,
              qr_mode, page_count, signature_count, original_hash,
              signed_hash, file_size_bytes, created_at
       FROM documents WHERE doc_id = ?`,
      [docId]
    );
    return this.mapRow(rows[0]);
  }

  async findByHash(sha256) {
    await this.ensureSchema();
    const rows = await this.execSql(
      `SELECT doc_id, doc_type, original_filename, mime_type,
              signer_name, signer_title, signer_email, signed_at,
              qr_mode, page_count, signature_count, original_hash,
              signed_hash, file_size_bytes, created_at
       FROM documents WHERE signed_hash = ? LIMIT 1`,
      [sha256]
    );
    return this.mapRow(rows[0]);
  }

  async getFileRecord(docId) {
    await this.ensureSchema();
    const rows = await this.execSql(
      'SELECT doc_id, doc_type, original_filename, mime_type, file_base64 FROM documents WHERE doc_id = ?',
      [docId]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      docId: row.doc_id,
      docType: row.doc_type,
      originalFilename: row.original_filename,
      mimeType: row.mime_type,
      buffer: Buffer.from(row.file_base64, 'base64'),
    };
  }

  async verifyIntegrity(docId) {
    await this.ensureSchema();
    const rows = await this.execSql(
      `SELECT doc_id, doc_type, original_filename, mime_type,
              signer_name, signer_title, signer_email, signed_at,
              qr_mode, page_count, signature_count, original_hash,
              signed_hash, file_size_bytes, file_base64, created_at
       FROM documents WHERE doc_id = ?`,
      [docId]
    );
    const row = rows[0];
    if (!row) return null;
    const buffer = Buffer.from(row.file_base64, 'base64');
    const currentHash = computeSha256(buffer);
    return {
      ...this.mapRow(row),
      integrityValid: currentHash === row.signed_hash,
      currentHash,
    };
  }

  async listRecent(limit = 15) {
    await this.ensureSchema();
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 15));
    const rows = await this.execSql(
      `SELECT doc_id, doc_type, original_filename, mime_type,
              signer_name, signer_title, signer_email, signed_at,
              qr_mode, page_count, signature_count, original_hash,
              signed_hash, file_size_bytes, created_at
       FROM documents ORDER BY created_at DESC LIMIT ?`,
      [safeLimit]
    );
    return rows.map((r) => this.mapRow(r));
  }

  async deleteDocument(docId) {
    await this.ensureSchema();
    await this.execSql('DELETE FROM documents WHERE doc_id = ?', [docId]);
    return true;
  }

  close() {}
}

function loadVercelBlob() {
  try {
    return require('@vercel/blob');
  } catch {
    return null;
  }
}

/**
 * Vercel Blob persistent store for serverless deployments (shared across all instances).
 */
class VercelBlobStore {
  constructor(token, blobSdk) {
    this.token = token;
    this.blobSdk = blobSdk;
  }

  metaKey(docId) {
    return `signflow/meta/${docId}.json`;
  }

  fileKey(docId) {
    return `signflow/files/${docId}.bin`;
  }

  hashKey(sha256) {
    return `signflow/hashes/${sha256}.json`;
  }

  async streamToBuffer(stream) {
    const ab = await new Response(stream).arrayBuffer();
    return Buffer.from(ab);
  }

  async saveDocument(docId, fileBuffer, metadata) {
    const rec = normalizeMetadataInput(docId, fileBuffer, metadata);

    await this.blobSdk.put(this.fileKey(docId), fileBuffer, {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: rec.mimeType,
      token: this.token,
    });

    await this.blobSdk.put(this.metaKey(docId), JSON.stringify(rec), {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
      token: this.token,
    });

    await this.blobSdk.put(this.hashKey(rec.signedHash), JSON.stringify({ docId: rec.docId }), {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
      token: this.token,
    });

    return rec;
  }

  async findByHash(sha256) {
    try {
      const res = await this.blobSdk.get(this.hashKey(sha256), {
        access: 'public',
        useCache: false,
        token: this.token,
      });
      if (res && res.statusCode === 200 && res.stream) {
        const buf = await this.streamToBuffer(res.stream);
        const parsed = JSON.parse(buf.toString('utf8'));
        if (parsed?.docId) {
          return this.getMetadata(parsed.docId);
        }
      }
    } catch (err) {
      if (err?.name !== 'BlobNotFoundError') throw err;
    }

    // Fallback scan for documents saved before hash index existed
    const recent = await this.listRecent(50);
    return recent.find((item) => item.signedHash === sha256) || null;
  }

  async getMetadata(docId) {
    try {
      const res = await this.blobSdk.get(this.metaKey(docId), {
        access: 'public',
        useCache: false,
        token: this.token,
      });
      if (!res || res.statusCode !== 200 || !res.stream) return null;
      const buf = await this.streamToBuffer(res.stream);
      return JSON.parse(buf.toString('utf8'));
    } catch (err) {
      if (err?.name === 'BlobNotFoundError') return null;
      throw err;
    }
  }

  async getFileRecord(docId) {
    const meta = await this.getMetadata(docId);
    if (!meta) return null;
    try {
      const res = await this.blobSdk.get(this.fileKey(docId), {
        access: 'public',
        useCache: false,
        token: this.token,
      });
      if (!res || res.statusCode !== 200 || !res.stream) return null;
      const buffer = await this.streamToBuffer(res.stream);
      return {
        docId: meta.docId,
        docType: meta.docType,
        originalFilename: meta.originalFilename,
        mimeType: meta.mimeType,
        buffer,
      };
    } catch (err) {
      if (err?.name === 'BlobNotFoundError') return null;
      throw err;
    }
  }

  async verifyIntegrity(docId) {
    const [meta, fileRec] = await Promise.all([
      this.getMetadata(docId),
      this.getFileRecord(docId),
    ]);
    if (!meta || !fileRec) return null;
    const currentHash = computeSha256(fileRec.buffer);
    return {
      ...meta,
      integrityValid: currentHash === meta.signedHash,
      currentHash,
    };
  }

  async listRecent(limit = 15) {
    const safeLimit = Math.max(1, Math.min(50, Number(limit) || 15));
    const result = await this.blobSdk.list({
      prefix: 'signflow/meta/',
      limit: 50,
      token: this.token,
    });
    const sorted = [...(result.blobs || [])]
      .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt))
      .slice(0, safeLimit);

    const items = await Promise.all(
      sorted.map(async (entry) => {
        try {
          const res = await this.blobSdk.get(entry.pathname, {
            access: 'public',
            useCache: false,
            token: this.token,
          });
          if (!res || res.statusCode !== 200 || !res.stream) return null;
          const buf = await this.streamToBuffer(res.stream);
          return JSON.parse(buf.toString('utf8'));
        } catch {
          return null;
        }
      })
    );

    return items.filter(Boolean);
  }

  async deleteDocument(docId) {
    const existing = await this.getMetadata(docId);
    const keys = [this.metaKey(docId), this.fileKey(docId)];
    if (existing?.signedHash) {
      keys.push(this.hashKey(existing.signedHash));
    }
    await this.blobSdk.del(keys, {
      token: this.token,
    });
    return true;
  }

  close() {}
}

class DocumentDatabase {
  constructor(dbPath) {
    this.dbPath = dbPath;
    const blobToken = process.env.BLOB_READ_WRITE_TOKEN;
    const blobSdk = blobToken ? loadVercelBlob() : null;
    const tursoUrl = process.env.TURSO_DATABASE_URL;
    const tursoToken = process.env.TURSO_AUTH_TOKEN;

    if (blobToken && blobSdk) {
      this.backend = new VercelBlobStore(blobToken, blobSdk);
      this.mode = 'vercel-blob';
    } else if (tursoUrl && tursoToken) {
      this.backend = new TursoHttpStore(tursoUrl, tursoToken);
      this.mode = 'turso';
    } else {
      const sqlite = loadNodeSqlite();
      if (sqlite?.DatabaseSync) {
        this.backend = new SqliteStore(dbPath, sqlite.DatabaseSync);
        this.mode = 'sqlite';
      } else {
        this.backend = new FallbackFileStore(path.join(path.dirname(dbPath), 'signflow-store'));
        this.mode = 'file';
      }
    }
  }

  get db() {
    return this.backend.db;
  }

  async saveDocument(docId, fileBuffer, metadata) {
    if (!isValidDocId(docId)) {
      throw new Error('Invalid document ID');
    }
    return this.backend.saveDocument(docId, fileBuffer, metadata);
  }

  async getMetadata(docId) {
    if (!isValidDocId(docId)) return null;
    return this.backend.getMetadata(docId);
  }

  async findByHash(sha256) {
    if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(sha256)) return null;
    return this.backend.findByHash(sha256.toLowerCase());
  }

  async getFileRecord(docId) {
    if (!isValidDocId(docId)) return null;
    return this.backend.getFileRecord(docId);
  }

  async verifyIntegrity(docId) {
    if (!isValidDocId(docId)) return null;
    return this.backend.verifyIntegrity(docId);
  }

  async listRecent(limit = 15) {
    return this.backend.listRecent(limit);
  }

  async deleteDocument(docId) {
    if (!isValidDocId(docId)) return false;
    return this.backend.deleteDocument(docId);
  }

  close() {
    this.backend.close();
  }
}

module.exports = { DocumentDatabase, VercelBlobStore };
