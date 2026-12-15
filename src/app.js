const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const {
  PUBLIC_DIR,
  DB_PATH,
  PORT,
  PUBLIC_BASE_URL,
  HISTORY_ACCESS_KEY,
  MAX_UPLOAD_BYTES,
  getLanIpv4Address,
} = require('./config');
const { DocumentDatabase } = require('./db');
const {
  isValidDocId,
  isPdfBuffer,
  isDocxBuffer,
  validateDocumentMetadata,
} = require('./validators');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, statusCode, message) {
  sendJson(res, statusCode, { ok: false, error: message });
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        const err = new Error('Ukuran file melebihi batas maksimal (30 MB).');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks));
      }
    });

    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

async function parseJsonPayload(req, maxBytes) {
  if (req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) {
      return JSON.parse(req.body.toString('utf8'));
    }
    if (typeof req.body === 'string') {
      return JSON.parse(req.body);
    }
    if (typeof req.body === 'object' && req.body !== null) {
      return req.body;
    }
  }
  const rawBody = await readRequestBody(req, maxBytes);
  return JSON.parse(rawBody.toString('utf8'));
}

function serveFile(res, filePath, publicRootDir, contentTypeOverride = null) {
  const resolved = path.resolve(filePath);
  const publicRoot = path.resolve(publicRootDir);
  if (!resolved.startsWith(publicRoot + path.sep) && resolved !== publicRoot) {
    sendError(res, 403, 'Akses ditolak.');
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        sendError(res, 404, 'Halaman atau file tidak ditemukan.');
        return;
      }
      sendError(res, 500, 'Gagal membaca file.');
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const contentType = contentTypeOverride || MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.length,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(res._isHead ? undefined : content);
  });
}

function resolvePublicOrigin(req) {
  if (PUBLIC_BASE_URL) {
    return PUBLIC_BASE_URL;
  }
  const protoHeader = (req.headers['x-forwarded-proto'] || 'http').toString().split(',')[0].trim();
  const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`)
    .toString()
    .split(',')[0]
    .trim();
  return `${protoHeader}://${hostHeader}`;
}

function verifyHistoryAccess(req, expectedKey) {
  if (!expectedKey) {
    return {
      ok: false,
      status: 403,
      error: 'Akses riwayat dinonaktifkan. Atur HISTORY_ACCESS_KEY pada server untuk membukanya.',
    };
  }

  const headerKey = req.headers['x-history-key'];
  const authHeader = req.headers.authorization;
  let provided = '';

  if (typeof headerKey === 'string' && headerKey.trim()) {
    provided = headerKey.trim();
  } else if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    provided = authHeader.slice(7).trim();
  }

  if (!provided) {
    return { ok: false, status: 401, error: 'Kode akses khusus riwayat diperlukan.' };
  }

  const expectedDigest = crypto.createHash('sha256').update(expectedKey).digest();
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return { ok: false, status: 401, error: 'Kode akses khusus riwayat salah.' };
  }

  return { ok: true };
}

function createRequestHandler(options = {}) {
  const defaultDbPath = process.env.VERCEL ? '/tmp/signflow.db' : DB_PATH;
  const dbPath = options.dbPath || defaultDbPath;
  const publicDir = options.publicDir || PUBLIC_DIR;
  const db = new DocumentDatabase(dbPath);

  const handler = async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const rewrittenPath = reqUrl.searchParams.get('__path');
      const pathname = rewrittenPath || reqUrl.pathname;
      const isHead = req.method === 'HEAD';
      const isGetOrHead = req.method === 'GET' || isHead;
      res._isHead = isHead;

      if (isGetOrHead && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, database: db.mode, status: 'healthy' });
      }

      if (isGetOrHead && pathname === '/api/server-info') {
        const lanIp = getLanIpv4Address();
        const hostHeader = req.headers.host || `localhost:${PORT}`;
        const portPart = hostHeader.includes(':') ? hostHeader.split(':')[1] : String(PORT);
        const lanOrigin = `http://${lanIp}:${portPart}`;
        const requestOrigin = resolvePublicOrigin(req);
        const hostnameOnly = hostHeader.split(':')[0];
        const isLocalHost =
          hostnameOnly === 'localhost' || hostnameOnly === '127.0.0.1' || hostnameOnly === '0.0.0.0';

        return sendJson(res, 200, {
          ok: true,
          lanIp,
          lanOrigin,
          requestOrigin,
          recommendedQrOrigin: PUBLIC_BASE_URL || (isLocalHost ? lanOrigin : requestOrigin),
          isHosted: Boolean(PUBLIC_BASE_URL) || !isLocalHost,
          databaseMode: db.mode,
        });
      }

      if (req.method === 'GET' && pathname === '/api/documents') {
        const expectedKey = String(
          options.historyAccessKey ?? process.env.HISTORY_ACCESS_KEY ?? HISTORY_ACCESS_KEY ?? ''
        ).trim();
        const auth = verifyHistoryAccess(req, expectedKey);
        if (!auth.ok) {
          return sendError(res, auth.status, auth.error);
        }
        const items = await db.listRecent(50);
        return sendJson(res, 200, { ok: true, documents: items });
      }

      if (req.method === 'POST' && pathname === '/api/documents') {
        let payload;
        try {
          payload = await parseJsonPayload(req, MAX_UPLOAD_BYTES + 2 * 1024 * 1024);
        } catch (err) {
          if (err.statusCode === 413) {
            return sendError(res, 413, err.message);
          }
          return sendError(res, 400, 'Format JSON tidak valid.');
        }

        const validation = validateDocumentMetadata(payload.metadata);
        if (!validation.valid) {
          return sendError(res, 400, validation.error);
        }

        const rawBase64 = payload.fileBase64 || payload.pdfBase64;
        if (typeof rawBase64 !== 'string' || !rawBase64.length) {
          return sendError(res, 400, 'Data file dokumen tidak ditemukan.');
        }

        const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '');
        const fileBuffer = Buffer.from(cleanBase64, 'base64');

        if (fileBuffer.length > MAX_UPLOAD_BYTES) {
          return sendError(res, 413, 'Ukuran file melebihi 30 MB.');
        }

        const { docType } = validation.data;
        if (docType === 'pdf' && !isPdfBuffer(fileBuffer)) {
          return sendError(res, 400, 'File bukan dokumen PDF yang valid.');
        }
        if (docType === 'docx' && !isDocxBuffer(fileBuffer)) {
          return sendError(res, 400, 'File bukan dokumen Word (.docx) yang valid.');
        }

        const saved = await db.saveDocument(validation.data.docId, fileBuffer, validation.data);

        return sendJson(res, 201, {
          ok: true,
          document: saved,
          verifyPath: `/verify/${saved.docId}`,
          filePath: `/api/documents/${saved.docId}/file`,
          pdfPath: `/api/documents/${saved.docId}/file`,
        });
      }

      const metaMatch = pathname.match(/^\/api\/documents\/([^/]+)$/);
      if (req.method === 'GET' && metaMatch) {
        const docId = decodeURIComponent(metaMatch[1]);
        if (!isValidDocId(docId)) {
          return sendError(res, 400, 'ID dokumen tidak valid.');
        }
        const record = await db.verifyIntegrity(docId);
        if (!record) {
          return sendError(res, 404, 'Dokumen tidak ditemukan.');
        }
        return sendJson(res, 200, { ok: true, document: record });
      }

      if (req.method === 'DELETE' && metaMatch) {
        const expectedKey = String(
          options.historyAccessKey ?? process.env.HISTORY_ACCESS_KEY ?? HISTORY_ACCESS_KEY ?? ''
        ).trim();
        const auth = verifyHistoryAccess(req, expectedKey);
        if (!auth.ok) {
          return sendError(res, auth.status, auth.error);
        }
        const docId = decodeURIComponent(metaMatch[1]);
        if (!isValidDocId(docId)) {
          return sendError(res, 400, 'ID dokumen tidak valid.');
        }
        await db.deleteDocument(docId);
        return sendJson(res, 200, { ok: true, deleted: docId });
      }

      if (req.method === 'POST' && pathname === '/api/verify') {
        let payload;
        try {
          payload = await parseJsonPayload(req, 64 * 1024);
        } catch {
          return sendError(res, 400, 'Format JSON tidak valid.');
        }

        const rawHash = typeof payload?.sha256 === 'string' ? payload.sha256.trim().toLowerCase() : '';
        if (!/^[a-f0-9]{64}$/.test(rawHash)) {
          return sendError(res, 400, 'Hash SHA-256 tidak valid.');
        }

        const rawDocId = typeof payload?.docId === 'string' ? payload.docId.trim() : '';
        if (rawDocId) {
          if (!isValidDocId(rawDocId)) {
            return sendError(res, 400, 'Format ID dokumen tidak valid.');
          }
          const byId = await db.getMetadata(rawDocId);
          if (byId) {
            if (byId.signedHash === rawHash) {
              return sendJson(res, 200, {
                ok: true,
                status: 'VALID',
                authentic: true,
                message:
                  'Dokumen asli dan terverifikasi. File ini 100% identik dan belum mengalami perubahan apa pun sejak ditandatangani di SignFlow.',
                uploadedHash: rawHash,
                document: byId,
              });
            }
            return sendJson(res, 200, {
              ok: true,
              status: 'TAMPERED',
              authentic: false,
              message:
                'PERINGATAN: File tidak valid! Isi atau struktur file ini terindikasi telah diubah setelah ditandatangani (SHA-256 tidak cocok).',
              uploadedHash: rawHash,
              document: byId,
            });
          }
        }

        const byHash = await db.findByHash(rawHash);
        if (byHash) {
          return sendJson(res, 200, {
            ok: true,
            status: 'VALID',
            authentic: true,
            message:
              'Dokumen asli dan terverifikasi. Sidik jari SHA-256 cocok dengan dokumen resmi yang ditandatangani di SignFlow.',
            uploadedHash: rawHash,
            document: byHash,
          });
        }

        return sendJson(res, 200, {
          ok: true,
          status: 'NOT_FOUND',
          authentic: false,
          message:
            'File tidak valid atau tidak terdaftar di database SignFlow. Kemungkinan dokumen telah diubah setelah ditandatangani atau bukan dibuat melalui SignFlow.',
          uploadedHash: rawHash,
          document: null,
        });
      }

      const fileMatch = pathname.match(/^\/api\/documents\/([^/]+)\/(?:file|pdf)$/);
      if (req.method === 'GET' && fileMatch) {
        const docId = decodeURIComponent(fileMatch[1]);
        if (!isValidDocId(docId)) {
          return sendError(res, 400, 'ID dokumen tidak valid.');
        }
        const fileRecord = await db.getFileRecord(docId);
        if (!fileRecord) {
          return sendError(res, 404, 'Dokumen tidak ditemukan.');
        }

        const isDownload = reqUrl.searchParams.get('download') === '1';
        const downloadName = `signed-${fileRecord.originalFilename || `${docId}.${fileRecord.docType}`}`;
        const disposition = isDownload || fileRecord.docType === 'docx' ? 'attachment' : 'inline';

        res.writeHead(200, {
          'Content-Type': fileRecord.mimeType,
          'Content-Length': fileRecord.buffer.length,
          'Content-Disposition': `${disposition}; filename="${downloadName}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        });
        return res.end(fileRecord.buffer);
      }

      if (pathname.startsWith('/api/')) {
        return sendError(res, 404, 'Endpoint API tidak ditemukan.');
      }

      if (isGetOrHead && (pathname === '/cek' || pathname === '/verify')) {
        return serveFile(
          res,
          path.join(publicDir, 'cek.html'),
          publicDir,
          'text/html; charset=utf-8'
        );
      }

      if (isGetOrHead && pathname === '/riwayat') {
        return serveFile(
          res,
          path.join(publicDir, 'riwayat.html'),
          publicDir,
          'text/html; charset=utf-8'
        );
      }

      const verifyMatch = pathname.match(/^\/verify\/([^/]+)$/);
      if (isGetOrHead && verifyMatch) {
        const docId = decodeURIComponent(verifyMatch[1]);
        if (!isValidDocId(docId)) {
          return sendError(res, 400, 'ID dokumen tidak valid.');
        }
        return serveFile(
          res,
          path.join(publicDir, 'verify.html'),
          publicDir,
          'text/html; charset=utf-8'
        );
      }

      if (isGetOrHead) {
        const decodedPath = decodeURIComponent(pathname);
        const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
        const candidatePath = path.join(publicDir, relativePath);
        return serveFile(res, candidatePath, publicDir);
      }

      return sendError(res, 405, 'Metode tidak diizinkan.');
    } catch (err) {
      const status = err.statusCode || 500;
      return sendError(res, status, err.message || 'Terjadi kesalahan server.');
    }
  };

  handler._db = db;
  return handler;
}

function createAppServer(options = {}) {
  const handler = createRequestHandler(options);
  const server = http.createServer(handler);
  server.on('close', () => {
    try {
      handler._db.close();
    } catch {
      // Ignore if already closed
    }
  });
  server._db = handler._db;
  return server;
}

module.exports = { createAppServer, createRequestHandler };
