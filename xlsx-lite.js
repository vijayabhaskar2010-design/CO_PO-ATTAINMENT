/**
 * Zero-dependency Spreadsheet Reader (.xlsx, .xls HTML/XML, .csv, .tsv)
 * and Real .xlsx Writer (ECMA-376 OpenXML with Live Excel Formulas & Styles).
 */

window.XLSX_LITE = (() => {
  // ---------- CRC32 Table ----------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function xmlEsc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function idxToColLetters(idx) {
    let n = idx + 1;
    let s = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function colLettersToIdx(letters) {
    let col = 0;
    for (let i = 0; i < letters.length; i++) {
      col = col * 26 + (letters.charCodeAt(i) - 64);
    }
    return col - 1;
  }

  // ---------- XLSX Writer (Supports Formulas, Numbers, Strings, Styles) ----------

  function buildWorksheetXml(rows, sheetOpts = {}) {
    const headerRowsCount = sheetOpts.headerRowsCount ?? 1;
    const rowXml = rows.map((row, rIdx) => {
      const rNum = rIdx + 1;
      const cells = row.map((rawCell, cIdx) => {
        if (rawCell === null || rawCell === undefined || rawCell === '') return '';
        const ref = `${idxToColLetters(cIdx)}${rNum}`;

        // Object cell: { f: 'SUM(D5:L5)', v: 19, s: 1 } or { v: 'Text', s: 1 }
        if (typeof rawCell === 'object' && rawCell !== null && !Array.isArray(rawCell)) {
          const sAttr = rawCell.s !== undefined ? ` s="${rawCell.s}"` : (rIdx < headerRowsCount ? ' s="1"' : '');
          if (rawCell.f) {
            const formula = String(rawCell.f).replace(/^=/, '');
            const vTag = rawCell.v !== undefined && rawCell.v !== null && rawCell.v !== '' ? `<v>${xmlEsc(rawCell.v)}</v>` : '';
            return `<c r="${ref}"${sAttr}><f>${xmlEsc(formula)}</f>${vTag}</c>`;
          }
          const val = rawCell.v;
          if (val === null || val === undefined || val === '') return '';
          if (typeof val === 'number' && !Number.isNaN(val)) {
            return `<c r="${ref}"${sAttr} t="n"><v>${val}</v></c>`;
          }
          return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(val)}</t></is></c>`;
        }

        // String formula: '=SUM(D5:L5)'
        if (typeof rawCell === 'string' && rawCell.startsWith('=')) {
          const formula = rawCell.slice(1);
          const sAttr = rIdx < headerRowsCount ? ' s="1"' : ' s="2"';
          return `<c r="${ref}"${sAttr}><f>${xmlEsc(formula)}</f></c>`;
        }

        const isHeader = rIdx < headerRowsCount;
        const styleAttr = isHeader ? ' s="1"' : '';
        const strVal = String(rawCell).trim();
        const num = typeof rawCell === 'number'
          ? rawCell
          : (strVal !== '' && !Number.isNaN(Number(strVal)) && !/^0\d+/.test(strVal) ? Number(strVal) : NaN);

        if (!Number.isNaN(num) && typeof rawCell !== 'boolean' && !isHeader) {
          return `<c r="${ref}"${styleAttr} t="n"><v>${num}</v></c>`;
        }
        return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(rawCell)}</t></is></c>`;
      }).join('');

      return `<row r="${rNum}">${cells}</row>`;
    }).join('');

    const dvList = Array.isArray(sheetOpts.dataValidations) ? sheetOpts.dataValidations.filter((d) => d && d.sqref && Array.isArray(d.list) && d.list.length > 0) : [];
    const dvXml = dvList.length > 0
      ? `<dataValidations count="${dvList.length}">${dvList.map((dv) => `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="${xmlEsc(dv.sqref)}"><formula1>&quot;${xmlEsc(dv.list.join(','))}&quot;</formula1></dataValidation>`).join('')}</dataValidations>`
      : '';

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowXml}</sheetData>${dvXml}
</worksheet>`;
  }

  function createStoredZip(files, mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const f of files) {
      const nameBytes = encoder.encode(f.name);
      const dataBytes = typeof f.content === 'string' ? encoder.encode(f.content) : f.content;
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      const lh = new Uint8Array(30 + nameBytes.length);
      const ldv = new DataView(lh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0x0800, true);
      ldv.setUint16(8, 0, true);
      ldv.setUint16(10, 0, true);
      ldv.setUint16(12, 0x5421, true);
      ldv.setUint32(14, crc, true);
      ldv.setUint32(18, size, true);
      ldv.setUint32(22, size, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);

      localParts.push(lh, dataBytes);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(ch.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint16(12, 0, true);
      cdv.setUint16(14, 0x5421, true);
      cdv.setUint32(16, crc, true);
      cdv.setUint32(20, size, true);
      cdv.setUint32(24, size, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true);
      cdv.setUint16(32, 0, true);
      cdv.setUint16(34, 0, true);
      cdv.setUint16(36, 0, true);
      cdv.setUint32(38, 0, true);
      cdv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);

      centralParts.push(ch);
      offset += lh.length + dataBytes.length;
    }

    const centralOffset = offset;
    let centralSize = 0;
    for (const c of centralParts) centralSize += c.length;

    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(4, 0, true);
    edv.setUint16(6, 0, true);
    edv.setUint16(8, files.length, true);
    edv.setUint16(10, files.length, true);
    edv.setUint32(12, centralSize, true);
    edv.setUint32(16, centralOffset, true);
    edv.setUint16(20, 0, true);

    return new Blob([...localParts, ...centralParts, eocd], {
      type: mimeType,
    });
  }

  function buildXlsxBlob(sheets) {
    const cleanSheets = sheets.map((sh, i) => ({
      name: String(sh.name || `Sheet${i + 1}`).replace(/[\\/*?:[\]]/g, '').slice(0, 31) || `Sheet${i + 1}`,
      rows: sh.rows || [],
      headerRowsCount: sh.headerRowsCount ?? 1,
      dataValidations: sh.dataValidations || [],
    }));

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${cleanSheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n  ')}
</Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${cleanSheets.map((sh, i) => `<sheet name="${xmlEsc(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n    ')}
  </sheets>
  <calcPr calcId="171027" fullCalcOnLoad="1"/>
</workbook>`;

    const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${cleanSheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n  ')}
  <Relationship Id="rId${cleanSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    // Style 0: Normal, Style 1: Bold Header (slate fill), Style 2: Bold Formula Highlight (soft blue), Style 3: Bold Text
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>`;

    const files = [
      { name: '[Content_Types].xml', content: contentTypes },
      { name: '_rels/.rels', content: rootRels },
      { name: 'xl/workbook.xml', content: workbookXml },
      { name: 'xl/_rels/workbook.xml.rels', content: workbookRels },
      { name: 'xl/styles.xml', content: stylesXml },
      ...cleanSheets.map((sh, i) => ({
        name: `xl/worksheets/sheet${i + 1}.xml`,
        content: buildWorksheetXml(sh.rows, { headerRowsCount: sh.headerRowsCount, dataValidations: sh.dataValidations }),
      })),
    ];

    return createStoredZip(files);
  }

  // ---------- Spreadsheet Reader (.xlsx, .xls HTML/XML, .csv, .tsv) ----------

  function parseDelimitedText(text) {
    const clean = text.replace(/^\uFEFF/, '');
    const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length === 0) return [];
    const delimiter = lines[0].includes('\t') ? '\t' : ',';
    return lines.map((line) => {
      if (delimiter === '\t') return line.split('\t').map((c) => c.trim());
      const out = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === ',' && !inQuotes) {
          out.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      out.push(cur.trim());
      return out;
    });
  }

  async function unzipEntries(uint8) {
    const view = new DataView(uint8.buffer, uint8.byteOffset, uint8.byteLength);
    let eocdPos = -1;
    const minPos = Math.max(0, uint8.length - 65558);
    for (let i = uint8.length - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos < 0) throw new Error('Invalid .xlsx (ZIP EOCD not found)');

    const totalEntries = view.getUint16(eocdPos + 10, true);
    let cdOffset = view.getUint32(eocdPos + 16, true);
    const decoder = new TextDecoder();
    const entries = {};

    for (let i = 0; i < totalEntries; i++) {
      if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
      const method = view.getUint16(cdOffset + 10, true);
      const compSize = view.getUint32(cdOffset + 20, true);
      const nameLen = view.getUint16(cdOffset + 28, true);
      const extraLen = view.getUint16(cdOffset + 30, true);
      const commentLen = view.getUint16(cdOffset + 32, true);
      const localOffset = view.getUint32(cdOffset + 42, true);
      const fileName = decoder.decode(uint8.subarray(cdOffset + 46, cdOffset + 46 + nameLen));

      const lhNameLen = view.getUint16(localOffset + 26, true);
      const lhExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
      const compBytes = uint8.subarray(dataStart, dataStart + compSize);

      entries[fileName] = { method, compBytes };
      cdOffset += 46 + nameLen + extraLen + commentLen;
    }

    async function readTextEntry(path) {
      const entry = entries[path];
      if (!entry) return null;
      if (entry.method === 0) return decoder.decode(entry.compBytes);
      if (entry.method === 8) {
        if (typeof DecompressionStream === 'undefined') {
          throw new Error('Browser does not support DecompressionStream for compressed .xlsx. Please save as CSV.');
        }
        const stream = new Blob([entry.compBytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        const buf = await new Response(stream).arrayBuffer();
        return decoder.decode(buf);
      }
      throw new Error(`Unsupported ZIP compression method ${entry.method}`);
    }

    return { entries, readTextEntry };
  }

  async function parseXlsxBytes(uint8) {
    const { entries, readTextEntry } = await unzipEntries(uint8);
    const parser = new DOMParser();

    const sharedStrings = [];
    const ssXml = await readTextEntry('xl/sharedStrings.xml');
    if (ssXml) {
      const doc = parser.parseFromString(ssXml, 'application/xml');
      const sis = doc.getElementsByTagName('si');
      for (let i = 0; i < sis.length; i++) {
        const ts = sis[i].getElementsByTagName('t');
        let txt = '';
        for (let j = 0; j < ts.length; j++) txt += ts[j].textContent || '';
        sharedStrings.push(txt);
      }
    }

    const sheetPath = entries['xl/worksheets/sheet1.xml']
      ? 'xl/worksheets/sheet1.xml'
      : Object.keys(entries).find((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));

    if (!sheetPath) throw new Error('No worksheet found inside .xlsx file');
    const sheetXml = await readTextEntry(sheetPath);
    const sheetDoc = parser.parseFromString(sheetXml, 'application/xml');
    const rowEls = sheetDoc.getElementsByTagName('row');
    const rows = [];

    for (let i = 0; i < rowEls.length; i++) {
      const rowArr = [];
      const cells = rowEls[i].getElementsByTagName('c');
      let fallbackCol = 0;
      for (let j = 0; j < cells.length; j++) {
        const c = cells[j];
        const ref = c.getAttribute('r') || '';
        const match = /^([A-Z]+)\d+$/i.exec(ref);
        const colIdx = match ? colLettersToIdx(match[1].toUpperCase()) : fallbackCol;
        fallbackCol = colIdx + 1;

        const type = c.getAttribute('t') || '';
        let val = '';
        if (type === 'inlineStr') {
          const ts = c.getElementsByTagName('t');
          for (let k = 0; k < ts.length; k++) val += ts[k].textContent || '';
        } else if (type === 'str') {
          const vEl = c.getElementsByTagName('v')[0];
          val = vEl ? vEl.textContent : '';
        } else {
          const vEl = c.getElementsByTagName('v')[0];
          const raw = vEl ? vEl.textContent : '';
          if (type === 's') {
            val = sharedStrings[Number(raw)] ?? '';
          } else {
            val = raw;
          }
        }
        while (rowArr.length <= colIdx) rowArr.push('');
        rowArr[colIdx] = String(val).trim();
      }
      if (rowArr.some((cell) => cell !== '')) rows.push(rowArr);
    }
    return rows;
  }

  function parseHtmlOrXmlSpreadsheet(text) {
    const parser = new DOMParser();
    if (/<Workbook/i.test(text) && /<Row/i.test(text)) {
      const doc = parser.parseFromString(text, 'application/xml');
      const rowEls = doc.getElementsByTagName('Row');
      const rows = [];
      for (let i = 0; i < rowEls.length; i++) {
        const cells = rowEls[i].getElementsByTagName('Cell');
        const arr = [];
        for (let j = 0; j < cells.length; j++) {
          const d = cells[j].getElementsByTagName('Data')[0];
          arr.push((d ? d.textContent : '').trim());
        }
        if (arr.some((v) => v !== '')) rows.push(arr);
      }
      return rows;
    }

    const doc = parser.parseFromString(text, 'text/html');
    const trs = doc.querySelectorAll('table tr');
    const rows = [];
    trs.forEach((tr) => {
      const cells = Array.from(tr.querySelectorAll('th, td')).map((td) => td.textContent.trim());
      if (cells.some((v) => v !== '')) rows.push(cells);
    });
    return rows;
  }

  async function parseSpreadsheetFile(file) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
      return parseXlsxBytes(bytes);
    }

    const text = new TextDecoder().decode(bytes);
    const trimmed = text.trim();
    if (trimmed.startsWith('<')) {
      const parsed = parseHtmlOrXmlSpreadsheet(trimmed);
      if (parsed.length > 0) return parsed;
    }
    return parseDelimitedText(text);
  }

  /**
   * Builds a genuine binary Word (.docx) OOXML package with full outer + internal table borders.
   * docSpec: { title, subtitle, tagline, compact, sections: [{ heading, tightAfter, pageBreakBefore, paragraphs: [], table: { headers, rows, footers }, note }] , signatures: [label1, label2, label3] }
   */
  function buildDocxBlob(docSpec) {
    const {
      title = '',
      subtitle = '',
      tagline = '',
      compact = false,
      sections = [],
      signatures = [],
    } = docSpec || {};

    const wEsc = (v) => String(v === null || v === undefined ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

    const mkRun = (text, { bold = false, size = 18, color = '111111' } = {}) => {
      const parts = String(text === null || text === undefined ? '' : text).split(/\r?\n/);
      const runs = parts.map((line, i) => `${i > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${wEsc(line)}</w:t>`).join('');
      return `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${bold ? '<w:b/>' : ''}</w:rPr>${runs}</w:r>`;
    };

    const mkPara = (text, { bold = false, size = 18, color = '111111', align = 'left', spaceBefore = 0, spaceAfter = 60, keepNext = false, shading = '', leftBorderColor = '' } = {}) => {
      const borderXml = leftBorderColor ? `<w:pBdr><w:left w:val="single" w:sz="18" w:space="6" w:color="${leftBorderColor}"/></w:pBdr>` : '';
      const shdXml = shading ? `<w:shd w:val="clear" w:color="auto" w:fill="${shading}"/>` : '';
      return `<w:p><w:pPr>${keepNext ? '<w:keepNext/>' : ''}${borderXml}${shdXml}<w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}"/><w:jc w:val="${align}"/></w:pPr>${mkRun(text, { bold, size, color })}</w:p>`;
    };

    const mkDocTable = ({ headers = [], rows = [], footers = [], fontSize = 15, cellPad = 55 }) => {
      const colCount = Math.max(
        headers.length || 0,
        ...(rows.map((r) => r.length)),
        ...(footers.map((f) => f.length)),
        1,
      );
      const gridCols = Array.from({ length: colCount }, () => `<w:gridCol w:w="${Math.floor(10400 / colCount)}"/>`).join('');
      const tblProps = `
        <w:tblPr>
          <w:tblW w:w="5000" w:type="pct"/>
          <w:tblBorders>
            <w:top w:val="single" w:sz="8" w:space="0" w:color="111111"/>
            <w:left w:val="single" w:sz="8" w:space="0" w:color="111111"/>
            <w:bottom w:val="single" w:sz="8" w:space="0" w:color="111111"/>
            <w:right w:val="single" w:sz="8" w:space="0" w:color="111111"/>
            <w:insideH w:val="single" w:sz="6" w:space="0" w:color="111111"/>
            <w:insideV w:val="single" w:sz="6" w:space="0" w:color="111111"/>
          </w:tblBorders>
          <w:tblCellMar>
            <w:top w:w="${cellPad}" w:type="dxa"/>
            <w:left w:w="${cellPad + 20}" w:type="dxa"/>
            <w:bottom w:w="${cellPad}" w:type="dxa"/>
            <w:right w:w="${cellPad + 20}" w:type="dxa"/>
          </w:tblCellMar>
        </w:tblPr>`;

      const renderRow = (cells, { isHeader = false, isFooter = false, highlight = false } = {}) => {
        const bg = isHeader ? '111111' : highlight ? 'FFEDD5' : isFooter ? 'F4F4F5' : 'FFFFFF';
        const fg = isHeader ? 'FFFFFF' : '111111';
        const bold = isHeader || isFooter || highlight;
        const trPr = `<w:trPr><w:cantSplit/>${isHeader ? '<w:tblHeader/>' : ''}</w:trPr>`;
        const tds = cells.map((cellObj) => {
          const cell = (cellObj && typeof cellObj === 'object' && !Array.isArray(cellObj)) ? cellObj : { text: cellObj };
          const spanAttr = cell.colSpan && cell.colSpan > 1 ? `<w:gridSpan w:val="${cell.colSpan}"/>` : '';
          const cellBg = cell.bg || bg;
          const cellFg = cell.color || fg;
          const cellBold = cell.bold !== undefined ? cell.bold : bold;
          const align = cell.align || 'left';
          const tcBorders = `<w:tcBorders>
            <w:top w:val="single" w:sz="6" w:space="0" w:color="111111"/>
            <w:left w:val="single" w:sz="6" w:space="0" w:color="111111"/>
            <w:bottom w:val="single" w:sz="6" w:space="0" w:color="111111"/>
            <w:right w:val="single" w:sz="6" w:space="0" w:color="111111"/>
          </w:tcBorders>`;
          return `<w:tc><w:tcPr>${spanAttr}${tcBorders}<w:shd w:val="clear" w:color="auto" w:fill="${cellBg}"/><w:vAlign w:val="center"/></w:tcPr>${mkPara(cell.text ?? '', { bold: cellBold, size: fontSize, color: cellFg, align, spaceBefore: 0, spaceAfter: 0 })}</w:tc>`;
        }).join('');
        return `<w:tr>${trPr}${tds}</w:tr>`;
      };

      const trList = [];
      if (headers.length) trList.push(renderRow(headers, { isHeader: true }));
      rows.forEach((r) => trList.push(renderRow(r)));
      footers.forEach((f, idx) => trList.push(renderRow(f, { isFooter: true, highlight: f._highlight === true || idx === footers.length - 1 })));
      return `<w:tbl>${tblProps}<w:tblGrid>${gridCols}</w:tblGrid>${trList.join('')}</w:tbl>`;
    };

    const bodyParts = [];
    if (title) bodyParts.push(mkPara(title.toUpperCase(), { bold: true, size: compact ? 24 : 28, align: 'center', spaceAfter: 25 }));
    if (subtitle) bodyParts.push(mkPara(subtitle, { bold: false, size: compact ? 17 : 19, color: '52525B', align: 'center', spaceAfter: 25 }));
    if (tagline) bodyParts.push(mkPara(tagline, { bold: true, size: compact ? 18 : 20, color: 'F36F21', align: 'center', spaceAfter: compact ? 70 : 110 }));

    sections.forEach((sec) => {
      if (sec.pageBreakBefore) bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
      if (sec.heading) {
        bodyParts.push(mkPara(sec.heading, {
          bold: true,
          size: compact ? 18 : 21,
          color: '111111',
          spaceBefore: sec.spaceBefore ?? (compact ? 60 : 100),
          spaceAfter: sec.tightAfter ? 30 : (compact ? 40 : 60),
          keepNext: true,
          shading: 'FFF7ED',
          leftBorderColor: 'F36F21',
        }));
      }
      (sec.paragraphs || []).forEach((p) => {
        bodyParts.push(mkPara(p, { size: compact ? 15 : 17, spaceAfter: sec.tightAfter ? 25 : 50 }));
      });
      if (sec.table) {
        bodyParts.push(mkDocTable({
          ...sec.table,
          fontSize: sec.table.fontSize || (compact ? 14 : 16),
          cellPad: sec.table.cellPad ?? (compact ? 36 : 55),
        }));
        if (!sec.tightAfter) {
          bodyParts.push(mkPara('', { size: 8, spaceBefore: 0, spaceAfter: compact ? 25 : 50 }));
        }
      }
      if (sec.boxText) {
        bodyParts.push(mkDocTable({
          rows: [[{ text: sec.boxText, bg: 'F8FAFC', bold: false }]],
          fontSize: compact ? 15 : 17,
          cellPad: compact ? 55 : 80,
        }));
      }
    });

    if (signatures.length) {
      bodyParts.push(mkPara('', { size: 12, spaceAfter: compact ? 90 : 140 }));
      bodyParts.push(mkDocTable({
        rows: [signatures.map((s) => ({ text: s, align: 'center', bold: true, bg: 'FFFFFF' }))],
        fontSize: compact ? 15 : 17,
        cellPad: compact ? 55 : 70,
      }));
    }

    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParts.join('')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="${compact ? 540 : 720}" w:right="${compact ? 540 : 720}" w:bottom="${compact ? 540 : 720}" w:left="${compact ? 540 : 720}" w:header="360" w:footer="360" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

    return createStoredZip(
      [
        { name: '[Content_Types].xml', content: contentTypes },
        { name: '_rels/.rels', content: rootRels },
        { name: 'word/document.xml', content: docXml },
      ],
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  }

  async function extractTextFromDocxBytes(uint8) {
    const { readTextEntry } = await unzipEntries(uint8);
    const docXml = await readTextEntry('word/document.xml');
    if (!docXml) throw new Error('word/document.xml not found inside DOCX file.');
    const parser = new DOMParser();
    const doc = parser.parseFromString(docXml, 'application/xml');
    const paras = doc.getElementsByTagName('w:p');
    const lines = [];
    for (let i = 0; i < paras.length; i++) {
      const texts = paras[i].getElementsByTagName('w:t');
      let line = '';
      for (let j = 0; j < texts.length; j++) line += texts[j].textContent || '';
      const clean = line.replace(/\s+/g, ' ').trim();
      if (clean) lines.push(clean);
    }
    return lines.join('\n');
  }

  async function extractTextFromSyllabusFile(file) {
    const name = String(file?.name || '').toLowerCase();
    if (name.endsWith('.docx')) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return extractTextFromDocxBytes(bytes);
    }
    if (name.endsWith('.pdf')) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const latin = new TextDecoder('latin1').decode(bytes);
      const chunks = [];
      const regex = /\(([^()\\]{3,}(?:\\.[^()\\]*)*)\)\s*T[jJ]/g;
      let m;
      while ((m = regex.exec(latin)) !== null) {
        const cleaned = m[1]
          .replace(/\\n/g, ' ')
          .replace(/\\r/g, ' ')
          .replace(/\\t/g, ' ')
          .replace(/\\([()\\])/g, '$1')
          .replace(/[^\x20-\x7E]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (cleaned.length >= 2) chunks.push(cleaned);
      }
      const extracted = chunks.join(' ').replace(/\s+/g, ' ').trim();
      if (!extracted) {
        throw new Error('This PDF uses compressed/scanned streams. Please copy & paste the syllabus text directly or upload a .docx / .txt file.');
      }
      return extracted;
    }
    return await file.text();
  }

  return {
    idxToColLetters,
    colLettersToIdx,
    buildXlsxBlob,
    buildDocxBlob,
    parseDelimitedText,
    parseSpreadsheetFile,
    extractTextFromDocxBytes,
    extractTextFromSyllabusFile,
  };
})();
