/**
 * Word (.docx) Signing Engine using JSZip + OOXML DrawingML (<wp:anchor>)
 * Embeds signatures, signer name caption, and scannable QR + Name directly inside .docx files.
 */

import { generateQrCodePngDataUrl, dataUrlToUint8Array } from './pdf-signer.js';

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generates a clean sample Word (.docx) agreement for instant testing.
 */
export async function createSampleWordDocx() {
  if (!window.JSZip) {
    throw new Error('Library JSZip gagal dimuat.');
  }

  const zip = new window.JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
</Relationships>`
  );

  const paragraphs = [
    { text: 'SURAT PERJANJIAN KERJASAMA (WORD DOCX)', bold: true, size: 32, spaceAfter: 160 },
    { text: 'Nomor Dokumen Contoh: SPK/WORD/2026/001', bold: false, size: 20, spaceAfter: 280 },
    {
      text: 'Dokumen Microsoft Word (.docx) ini dibuat untuk menguji penandatanganan digital langsung pada berkas Word di platform SignFlow.',
      bold: false,
      size: 22,
      spaceAfter: 200,
    },
    { text: 'Pasal 1 - Penandatanganan Digital Dokumen Word', bold: true, size: 24, spaceAfter: 120 },
    {
      text: 'Pengguna dapat menempelkan tanda tangan beserta Kode QR verifikasi dan nama penandatangan langsung di halaman dokumen ini.',
      bold: false,
      size: 22,
      spaceAfter: 200,
    },
    { text: 'Pasal 2 - Verifikasi Lintas Perangkat', bold: true, size: 24, spaceAfter: 120 },
    {
      text: 'Kode QR yang disematkan terhubung ke database server sehingga dapat di-scan dari perangkat lain untuk melihat dan mengunduh dokumen yang telah ditandatangani.',
      bold: false,
      size: 22,
      spaceAfter: 480,
    },
    { text: 'Hormat kami,                                          Verifikasi QR & Nama:', bold: true, size: 22, spaceAfter: 1400 },
    { text: '(Tempatkan Tanda Tangan di atas)                       (QR akan disematkan di sini)', bold: false, size: 18, spaceAfter: 120 },
  ];

  const pXml = paragraphs
    .map(
      (p) => `<w:p>
      <w:pPr><w:spacing w:after="${p.spaceAfter}" w:line="276" w:lineRule="auto"/></w:pPr>
      <w:r>
        <w:rPr>${p.bold ? '<w:b/>' : ''}<w:sz w:val="${p.size}"/><w:szCs w:val="${p.size}"/></w:rPr>
        <w:t xml:space="preserve">${escapeXml(p.text)}</w:t>
      </w:r>
    </w:p>`
    )
    .join('\n    ');

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
            xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
            xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
            xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
            xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
  <w:body>
    ${pXml}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`
  );

  return zip.generateAsync({ type: 'uint8array' });
}

/**
 * Composites a transparent signature PNG with the signer's name cleanly underneath.
 */
async function compositeSignatureWithName(dataUrl, signerName) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const extraH = 44;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(img.width, 360);
      canvas.height = img.height + extraH;
      const ctx = canvas.getContext('2d');

      const drawX = (canvas.width - img.width) / 2;
      ctx.drawImage(img, drawX, 0);

      ctx.fillStyle = '#0f172a';
      ctx.font = '600 22px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(signerName, canvas.width / 2, img.height + 28, canvas.width - 16);

      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Gagal memproses gambar tanda tangan untuk Word.'));
    img.src = dataUrl;
  });
}

function buildAnchorParagraphXml({ rId, docPrId, name, xEmu, yEmu, wEmu, hEmu }) {
  return `<w:p>
    <w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>
    <w:r>
      <w:drawing>
        <wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${251658240 + docPrId}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">
          <wp:simplePos x="0" y="0"/>
          <wp:positionH relativeFrom="page"><wp:posOffset>${Math.round(xEmu)}</wp:posOffset></wp:positionH>
          <wp:positionV relativeFrom="page"><wp:posOffset>${Math.round(yEmu)}</wp:posOffset></wp:positionV>
          <wp:extent cx="${Math.round(wEmu)}" cy="${Math.round(hEmu)}"/>
          <wp:effectExtent l="0" t="0" r="0" b="0"/>
          <wp:wrapNone/>
          <wp:docPr id="${docPrId}" name="${escapeXml(name)}"/>
          <wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>
          <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
            <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:nvPicPr>
                  <pic:cNvPr id="${docPrId}" name="${escapeXml(name)}"/>
                  <pic:cNvPicPr/>
                </pic:nvPicPr>
                <pic:blipFill>
                  <a:blip r:embed="${rId}"/>
                  <a:stretch><a:fillRect/></a:stretch>
                </pic:blipFill>
                <pic:spPr>
                  <a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(wEmu)}" cy="${Math.round(hEmu)}"/></a:xfrm>
                  <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                </pic:spPr>
              </pic:pic>
            </a:graphicData>
          </a:graphic>
        </wp:anchor>
      </w:drawing>
    </w:r>
  </w:p>`;
}

/**
 * Signs a Word (.docx) file by embedding placed signatures + signer name + QR code directly into OOXML.
 */
export async function buildSignedDocx({
  originalDocxBytes,
  placedItems,
  metadata,
  qrTargetUrl,
  options,
}) {
  if (!window.JSZip) {
    throw new Error('Library JSZip gagal dimuat.');
  }

  const zip = await window.JSZip.loadAsync(originalDocxBytes);
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('File Word (.docx) tidak valid.');
  }

  let docXml = await docFile.async('string');

  // Ensure required XML namespaces on <w:document ...>
  const requiredNamespaces = {
    'xmlns:r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'xmlns:wp': 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
    'xmlns:a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'xmlns:pic': 'http://schemas.openxmlformats.org/drawingml/2006/picture',
  };
  docXml = docXml.replace(/<w:document([^>]*)>/, (match, attrs) => {
    let updatedAttrs = attrs;
    for (const [key, uri] of Object.entries(requiredNamespaces)) {
      if (!updatedAttrs.includes(`${key}=`)) {
        updatedAttrs += ` ${key}="${uri}"`;
      }
    }
    return `<w:document${updatedAttrs}>`;
  });

  // Read page size in twips (1 twip = 635 EMU); default A4 = 11906 x 16838 twips
  let pageWidthTwips = 11906;
  let pageHeightTwips = 16838;
  const pgSzMatch = docXml.match(/<w:pgSz\b[^>]*>/);
  if (pgSzMatch) {
    const wMatch = pgSzMatch[0].match(/w:w="(\d+)"/);
    const hMatch = pgSzMatch[0].match(/w:h="(\d+)"/);
    if (wMatch) pageWidthTwips = Number.parseInt(wMatch[1], 10);
    if (hMatch) pageHeightTwips = Number.parseInt(hMatch[1], 10);
  }
  const pageWidthEmu = pageWidthTwips * 635;
  const pageHeightEmu = pageHeightTwips * 635;

  // Ensure PNG content type exists in [Content_Types].xml
  const contentTypesFile = zip.file('[Content_Types].xml');
  if (contentTypesFile) {
    let ctXml = await contentTypesFile.async('string');
    if (!/Extension="png"/i.test(ctXml)) {
      ctXml = ctXml.replace(
        '</Types>',
        '  <Default Extension="png" ContentType="image/png"/>\n</Types>'
      );
      zip.file('[Content_Types].xml', ctXml);
    }
  }

  // Load or initialize word/_rels/document.xml.rels
  let relsXml =
    (await zip.file('word/_rels/document.xml.rels')?.async('string')) ||
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;

  const existingIds = Array.from(relsXml.matchAll(/Id="rId(\d+)"/g)).map((m) =>
    Number.parseInt(m[1], 10)
  );
  let nextRelNum = (existingIds.length ? Math.max(...existingIds) : 0) + 1;

  const itemsToEmbed = placedItems.map((item) => ({ ...item }));
  const hasManualQr = itemsToEmbed.some((item) => item.type === 'qr');

  if (!hasManualQr && options.autoEmbedQr !== false) {
    const firstSig = itemsToEmbed.find((item) => item.type === 'signature');
    const targetPageNum = firstSig ? firstSig.pageNumber : 1;
    const wRatio = 0.16;
    const hRatio = (wRatio * (pageWidthTwips / pageHeightTwips)) / (280 / 316);
    itemsToEmbed.push({
      type: 'qr',
      pageNumber: targetPageNum,
      xRatio: 0.78,
      yRatio: Math.max(0.05, 0.92 - hRatio),
      wRatio,
      hRatio,
      label: metadata.signerName,
    });
  }

  const newRelationships = [];
  const paragraphsByPage = new Map();
  let docPrId = 100;

  for (const item of itemsToEmbed) {
    let pngDataUrl;
    if (item.type === 'qr') {
      pngDataUrl = generateQrCodePngDataUrl(qrTargetUrl, 320, metadata.signerName);
    } else if (options.includeSignatureCaption) {
      pngDataUrl = await compositeSignatureWithName(item.dataUrl, metadata.signerName);
    } else {
      pngDataUrl = item.dataUrl;
    }

    const rId = `rId${nextRelNum++}`;
    const mediaFilename = `signflow_${metadata.docId}_${docPrId}.png`;
    zip.file(`word/media/${mediaFilename}`, dataUrlToUint8Array(pngDataUrl));

    newRelationships.push(
      `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${mediaFilename}"/>`
    );

    const anchorXml = buildAnchorParagraphXml({
      rId,
      docPrId: docPrId++,
      name: item.type === 'qr' ? `QR ${metadata.signerName}` : `Signature ${metadata.signerName}`,
      xEmu: item.xRatio * pageWidthEmu,
      yEmu: item.yRatio * pageHeightEmu,
      wEmu: item.wRatio * pageWidthEmu,
      hEmu: item.hRatio * pageHeightEmu,
    });

    const pageNum = item.pageNumber || 1;
    if (!paragraphsByPage.has(pageNum)) {
      paragraphsByPage.set(pageNum, []);
    }
    paragraphsByPage.get(pageNum).push(anchorXml);
  }

  relsXml = relsXml.replace(
    '</Relationships>',
    `  ${newRelationships.join('\n  ')}\n</Relationships>`
  );
  zip.file('word/_rels/document.xml.rels', relsXml);

  // Insert anchored drawings into the corresponding page break segment (or before <w:sectPr>)
  const pageBreakRegex = /<w:br[^>]*w:type="page"[^>]*\/>/g;
  const breakIndices = [];
  let brMatch;
  while ((brMatch = pageBreakRegex.exec(docXml)) !== null) {
    breakIndices.push(brMatch.index);
  }

  // Insert from highest page number downwards so character offsets remain valid
  const sortedPages = Array.from(paragraphsByPage.keys()).sort((a, b) => b - a);
  for (const pageNum of sortedPages) {
    const snippet = paragraphsByPage.get(pageNum).join('\n');
    if (pageNum === 1 || breakIndices.length === 0) {
      if (docXml.includes('<w:sectPr')) {
        docXml = docXml.replace(/<w:sectPr\b/, `${snippet}\n<w:sectPr`);
      } else {
        docXml = docXml.replace('</w:body>', `${snippet}\n</w:body>`);
      }
    } else {
      const breakPos = breakIndices[Math.min(pageNum - 2, breakIndices.length - 1)];
      const closeParagraphPos = docXml.indexOf('</w:p>', breakPos);
      if (closeParagraphPos !== -1) {
        const insertAt = closeParagraphPos + '</w:p>'.length;
        docXml = `${docXml.slice(0, insertAt)}\n${snippet}${docXml.slice(insertAt)}`;
      } else if (docXml.includes('<w:sectPr')) {
        docXml = docXml.replace(/<w:sectPr\b/, `${snippet}\n<w:sectPr`);
      } else {
        docXml = docXml.replace('</w:body>', `${snippet}\n</w:body>`);
      }
    }
  }

  zip.file('word/document.xml', docXml);
  return zip.generateAsync({ type: 'uint8array' });
}
