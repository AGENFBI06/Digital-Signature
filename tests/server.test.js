const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { createAppServer, createRequestHandler } = require('../server');
const { VercelBlobStore } = require('../src/db');
const { isValidDocId, isPdfBuffer, isDocxBuffer, sanitizeFilename } = require('../src/validators');

function buildMinimalPdfBase64() {
  const minimalPdf = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj',
    'xref',
    '0 4',
    '0000000000 65535 f ',
    '0000000009 00000 n ',
    '0000000058 00000 n ',
    '0000000115 00000 n ',
    'trailer << /Size 4 /Root 1 0 R >>',
    'startxref',
    '190',
    '%%EOF',
  ].join('\n');
  return Buffer.from(minimalPdf, 'utf8').toString('base64');
}

function buildMinimalDocxBase64() {
  // Valid ZIP local file header signature ("PK\x03\x04")
  const header = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  const payload = Buffer.from('mock-docx-content');
  return Buffer.concat([header, payload]).toString('base64');
}

describe('Validators & Hashing', () => {
  it('accepts valid docId and rejects traversal attempts', () => {
    assert.equal(isValidDocId('DOC-20261214-ABCD1234'), true);
    assert.equal(isValidDocId('../secret'), false);
    assert.equal(isValidDocId('short'), false);
    assert.equal(isValidDocId('bad/id/here'), false);
  });

  it('validates PDF and DOCX magic bytes and sanitizes filenames', () => {
    assert.equal(isPdfBuffer(Buffer.from('%PDF-1.7\n...')), true);
    assert.equal(isPdfBuffer(Buffer.from('NOT-A-PDF')), false);
    assert.equal(isDocxBuffer(Buffer.from([0x50, 0x4b, 0x03, 0x04])), true);
    assert.equal(isDocxBuffer(Buffer.from('%PDF-1.7')), false);
    assert.equal(sanitizeFilename('kontrak <script>.docx', 'docx'), 'kontrak__script_.docx');
  });

  it('pureJsSha256Hex matches Node crypto sha256 on all input lengths', async () => {
    const signerUrl = pathToFileURL(path.resolve(__dirname, '../public/js/pdf-signer.js')).href;
    const { pureJsSha256Hex } = await import(signerUrl);

    for (const sample of ['', 'abc', 'a'.repeat(55), 'b'.repeat(64), 'SignFlow Test! '.repeat(20)]) {
      const buf = Buffer.from(sample, 'utf8');
      const expected = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(pureJsSha256Hex(new Uint8Array(buf)), expected);
    }
  });
});

describe('Digital Signature SQLite Server API', () => {
  let server;
  let baseUrl;
  let tempDir;
  let dbPath;

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'signflow-db-test-'));
    dbPath = path.join(tempDir, 'test.db');
    server = createAppServer({ dbPath, historyAccessKey: 'SECRET-TEST-KEY' });
    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('returns healthy status and server info (respecting proxy headers)', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.database, 'sqlite');

    const infoRes = await fetch(`${baseUrl}/api/server-info`, {
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'ttd.contoh.com',
      },
    });
    assert.equal(infoRes.status, 200);
    const info = await infoRes.json();
    assert.equal(info.requestOrigin, 'https://ttd.contoh.com');
  });

  it('rejects invalid PDF and invalid DOCX uploads with 400', async () => {
    const badPdf = await fetch(`${baseUrl}/api/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        metadata: {
          docId: 'DOC-20261214-BADPDF01',
          docType: 'pdf',
          signerName: 'Budi Santoso',
          originalFilename: 'test.pdf',
        },
        fileBase64: Buffer.from('not-a-pdf').toString('base64'),
      }),
    });
    assert.equal(badPdf.status, 400);

    const badDocx = await fetch(`${baseUrl}/api/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        metadata: {
          docId: 'DOC-20261214-BADDOCX1',
          docType: 'docx',
          signerName: 'Budi Santoso',
          originalFilename: 'test.docx',
        },
        fileBase64: Buffer.from('not-a-docx').toString('base64'),
      }),
    });
    assert.equal(badDocx.status, 400);
  });

  it('stores signed PDF in SQLite, verifies integrity, and detects DB tampering', async () => {
    const docId = 'DOC-20261214-VALIDPDF';
    const postRes = await fetch(`${baseUrl}/api/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        metadata: {
          docId,
          docType: 'pdf',
          signerName: 'Andi Wijaya',
          originalFilename: 'Kontrak_Kerja.pdf',
          signedAt: '2026-12-14T12:00:00.000Z',
          qrMode: 'verify',
          pageCount: 1,
          signatureCount: 1,
        },
        fileBase64: buildMinimalPdfBase64(),
      }),
    });

    assert.equal(postRes.status, 201);
    const created = await postRes.json();
    assert.equal(created.ok, true);
    assert.equal(created.filePath, `/api/documents/${docId}/file`);

    const metaRes = await fetch(`${baseUrl}/api/documents/${docId}`);
    assert.equal(metaRes.status, 200);
    const metaBody = await metaRes.json();
    assert.equal(metaBody.document.integrityValid, true);
    assert.equal(metaBody.document.docType, 'pdf');

    const fileRes = await fetch(`${baseUrl}/api/documents/${docId}/file`);
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.headers.get('content-type'), 'application/pdf');

    // Simulate tampering of stored BLOB directly in SQLite
    server._db.db
      .prepare('UPDATE documents SET file_blob = ? WHERE doc_id = ?')
      .run(Buffer.from('%PDF-tampered'), docId);

    const tamperedRes = await fetch(`${baseUrl}/api/documents/${docId}`);
    const tamperedBody = await tamperedRes.json();
    assert.equal(tamperedBody.document.integrityValid, false);
  });

  it('stores signed Word (.docx) in SQLite and serves it with DOCX MIME type', async () => {
    const docId = 'DOC-20261214-WORDDOC1';
    const postRes = await fetch(`${baseUrl}/api/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        metadata: {
          docId,
          docType: 'docx',
          signerName: 'Siti Aminah',
          originalFilename: 'Surat_Tugas.docx',
          signedAt: '2026-12-14T12:05:00.000Z',
          qrMode: 'verify',
          pageCount: 1,
          signatureCount: 1,
        },
        fileBase64: buildMinimalDocxBase64(),
      }),
    });

    assert.equal(postRes.status, 201);
    const created = await postRes.json();
    assert.equal(created.document.docType, 'docx');

    const fileRes = await fetch(`${baseUrl}/api/documents/${docId}/file`);
    assert.equal(fileRes.status, 200);
    assert.equal(
      fileRes.headers.get('content-type'),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );

    const verifyRes = await fetch(`${baseUrl}/verify/${docId}`);
    assert.equal(verifyRes.status, 200);
  });

  it('blocks path traversal on API and static routes', async () => {
    const apiRes = await fetch(`${baseUrl}/api/documents/..%2F..%2Fetc/file`);
    assert.equal(apiRes.status, 400);

    const staticRes = await fetch(`${baseUrl}/..%2Fpackage.json`);
    assert.equal(staticRes.status, 403);
  });

  it('handles Vercel pre-parsed req.body without hanging on stream', async () => {
    const serverlessHandler = createRequestHandler({ dbPath });
    const docId = 'DOC-20261214-VERCEL01';
    const mockReq = {
      method: 'POST',
      url: '/api/documents',
      headers: { host: 'digital-signature-fbi-06.vercel.app' },
      body: {
        metadata: {
          docId,
          docType: 'pdf',
          signerName: 'Vercel Tester',
          originalFilename: 'vercel.pdf',
          signedAt: '2026-12-14T14:00:00.000Z',
        },
        fileBase64: buildMinimalPdfBase64(),
      },
    };

    let statusCode = 0;
    let bodyOut = '';
    const mockRes = {
      writeHead(code) {
        statusCode = code;
      },
      end(chunk) {
        bodyOut = chunk.toString();
      },
    };

    await serverlessHandler(mockReq, mockRes);
    serverlessHandler._db.close();

    assert.equal(statusCode, 201);
    const parsed = JSON.parse(bodyOut);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.document.docId, docId);
  });

  it('supports Vercel rewrite __path query parameter and HEAD /', async () => {
    const healthRes = await fetch(`${baseUrl}/api/index.js?__path=/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.ok, true);

    const headRes = await fetch(`${baseUrl}/`, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
  });

  it('persists and verifies documents via VercelBlobStore', async () => {
    const mockBlobs = new Map();
    const mockSdk = {
      async put(pathname, body, opts) {
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
        mockBlobs.set(pathname, {
          pathname,
          buffer: buf,
          contentType: opts.contentType,
          uploadedAt: new Date(),
        });
        return { url: `https://blob.example.com/${pathname}`, pathname };
      },
      async get(pathname) {
        const entry = mockBlobs.get(pathname);
        if (!entry) return null;
        return {
          statusCode: 200,
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(entry.buffer));
              controller.close();
            },
          }),
          blob: { pathname, contentType: entry.contentType, size: entry.buffer.length },
        };
      },
      async list({ prefix }) {
        const blobs = [];
        for (const [k, v] of mockBlobs.entries()) {
          if (k.startsWith(prefix)) {
            blobs.push({ pathname: k, uploadedAt: v.uploadedAt });
          }
        }
        return { blobs };
      },
    };

    const store = new VercelBlobStore('vercel_blob_rw_test_123', mockSdk);
    const pdfBuf = Buffer.from(buildMinimalPdfBase64(), 'base64');
    const saved = await store.saveDocument('DOC-20261214-BLOB0001', pdfBuf, {
      docType: 'pdf',
      originalFilename: 'blob-test.pdf',
      signerName: 'Rina Putri',
      signedAt: '2026-12-14T15:00:00.000Z',
    });

    assert.equal(saved.docId, 'DOC-20261214-BLOB0001');
    const verified = await store.verifyIntegrity('DOC-20261214-BLOB0001');
    assert.equal(verified.integrityValid, true);
    assert.equal(verified.signerName, 'Rina Putri');

    const fileRec = await store.getFileRecord('DOC-20261214-BLOB0001');
    assert.equal(fileRec.buffer.equals(pdfBuf), true);

    const recent = await store.listRecent(5);
    assert.equal(recent.length, 1);
    assert.equal(recent[0].docId, 'DOC-20261214-BLOB0001');

    const byHash = await store.findByHash(saved.signedHash);
    assert.equal(byHash.docId, 'DOC-20261214-BLOB0001');
  });

  it('verifies authentic vs modified files on POST /api/verify and serves /cek', async () => {
    const cekRes = await fetch(`${baseUrl}/cek`);
    assert.equal(cekRes.status, 200);
    const cekHtml = await cekRes.text();
    assert.ok(cekHtml.includes('Verifikasi Keaslian Dokumen SignFlow'));

    const docId = 'DOC-20261215-VERIFY01';
    const pdfBuf = Buffer.concat([
      Buffer.from(buildMinimalPdfBase64(), 'base64'),
      Buffer.from('\n%unique-verify-test'),
    ]);
    const pdfB64 = pdfBuf.toString('base64');
    const authenticHash = crypto.createHash('sha256').update(pdfBuf).digest('hex');

    await fetch(`${baseUrl}/api/documents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        metadata: {
          docId,
          docType: 'pdf',
          signerName: 'Dewi Lestari',
          originalFilename: 'Perjanjian_Asli.pdf',
          signedAt: '2026-12-15T09:00:00.000Z',
        },
        fileBase64: pdfB64,
      }),
    });

    // 1. Authentic file (matching SHA-256 with docId)
    const validWithId = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha256: authenticHash, docId }),
    });
    const validBody = await validWithId.json();
    assert.equal(validBody.status, 'VALID');
    assert.equal(validBody.authentic, true);

    // 2. Authentic file without docId (reverse hash lookup)
    const validByHash = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha256: authenticHash }),
    });
    const hashBody = await validByHash.json();
    assert.equal(hashBody.status, 'VALID');
    assert.equal(hashBody.document.docId, docId);

    // 3. Modified file (1 byte changed -> TAMPERED)
    const modifiedBuf = Buffer.concat([pdfBuf, Buffer.from(' ')]);
    const modifiedHash = crypto.createHash('sha256').update(modifiedBuf).digest('hex');
    const tamperedRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha256: modifiedHash, docId }),
    });
    const tamperedBody = await tamperedRes.json();
    assert.equal(tamperedBody.status, 'TAMPERED');
    assert.equal(tamperedBody.authentic, false);

    // 4. Unknown file without docId -> NOT_FOUND
    const unknownRes = await fetch(`${baseUrl}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha256: modifiedHash }),
    });
    const unknownBody = await unknownRes.json();
    assert.equal(unknownBody.status, 'NOT_FOUND');
    assert.equal(unknownBody.authentic, false);
  });

  it('protects GET /api/documents, DELETE /api/documents/:id, and serves /riwayat', async () => {
    const riwayatRes = await fetch(`${baseUrl}/riwayat`);
    assert.equal(riwayatRes.status, 200);
    const html = await riwayatRes.text();
    assert.ok(html.includes('Akses Khusus Riwayat Dokumen'));

    // Public access without key is blocked
    const noKeyRes = await fetch(`${baseUrl}/api/documents`);
    assert.equal(noKeyRes.status, 401);

    const wrongKeyRes = await fetch(`${baseUrl}/api/documents`, {
      headers: { 'x-history-key': 'WRONG-KEY' },
    });
    assert.equal(wrongKeyRes.status, 401);

    // Authorized access succeeds
    const okRes = await fetch(`${baseUrl}/api/documents`, {
      headers: { 'x-history-key': 'SECRET-TEST-KEY' },
    });
    assert.equal(okRes.status, 200);
    const listBody = await okRes.json();
    assert.equal(listBody.ok, true);
    assert.ok(listBody.documents.length >= 1);

    // Delete requires access key
    const targetId = listBody.documents[0].docId;
    const unauthDel = await fetch(`${baseUrl}/api/documents/${targetId}`, { method: 'DELETE' });
    assert.equal(unauthDel.status, 401);

    const authDel = await fetch(`${baseUrl}/api/documents/${targetId}`, {
      method: 'DELETE',
      headers: { 'x-history-key': 'SECRET-TEST-KEY' },
    });
    assert.equal(authDel.status, 200);
    const afterDel = await fetch(`${baseUrl}/api/documents/${targetId}`);
    assert.equal(afterDel.status, 404);

    // Disabled when HISTORY_ACCESS_KEY is unset
    const disabledServer = createAppServer({ dbPath, historyAccessKey: '' });
    await new Promise((r) => disabledServer.listen(0, '127.0.0.1', r));
    const disabledPort = disabledServer.address().port;
    const disabledRes = await fetch(`http://127.0.0.1:${disabledPort}/api/documents`, {
      headers: { 'x-history-key': 'ANY' },
    });
    assert.equal(disabledRes.status, 403);
    await new Promise((r) => disabledServer.close(r));
  });
});
