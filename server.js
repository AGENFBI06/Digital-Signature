const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const {
  PUBLIC_DIR,
  DB_PATH,
  PORT,
  HOST,
  PUBLIC_BASE_URL,
  MAX_UPLOAD_BYTES,
  getLanIpv4Address,
} = require('./src/config');
const { DocumentDatabase } = require('./src/db');
const {
  isValidDocId,
  isPdfBuffer,
  isDocxBuffer,
  validateDocumentMetadata,
} = require('./src/validators');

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
  // Vercel @vercel/node often pre-parses JSON into req.body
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
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(content);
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

function createRequestHandler(options = {}) {
  const dbPath = options.dbPath || DB_PATH;
  const publicDir = options.publicDir || PUBLIC_DIR;
  const db = new DocumentDatabase(dbPath);

  const handler = async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, database: db.mode, status: 'healthy' });
      }

      if (req.method === 'GET' && pathname === '/api/server-info') {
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
        const items = await db.listRecent(15);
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

      const verifyMatch = pathname.match(/^\/verify\/([^/]+)$/);
      if (req.method === 'GET' && verifyMatch) {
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

      if (req.method === 'GET') {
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

if (require.main === module) {
  const server = createAppServer();
  server.listen(PORT, HOST, () => {
    const lanIp = getLanIpv4Address();
    console.log('=====================================================');
    console.log(' SignFlow — Digital Signature Server Running');
    console.log('=====================================================');
    console.log(` Local URL   : http://localhost:${PORT}`);
    console.log(` LAN/Wi-Fi   : http://${lanIp}:${PORT} (scan QR di Wi-Fi sama)`);
    console.log(` DB Mode     : ${server._db.mode} (${DB_PATH})`);
    if (PUBLIC_BASE_URL) {
      console.log(` Public URL  : ${PUBLIC_BASE_URL}`);
    }
    console.log('=====================================================');
  });
}

module.exports = { createAppServer, createRequestHandler };
