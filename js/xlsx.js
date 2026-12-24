// Writes the collection as a spreadsheet: its whole value at the top, then a line per set that drops down the cards you own from it.
// An .xlsx file is a zip of small XML files; both are simple enough to write here without a library.
// Totals are formulas, so they follow if a number is changed. Each also carries its result, for apps that only preview.

// sets: [{ name, cards: [{ num, name, count, each }] }], where `each` is in dollars, or null without a price.
export function collectionSheet(sets, title, note) {
  const text = [], at = new Map(), str = s => { if (!at.has(s)) { at.set(s, text.length); text.push(s); } return at.get(s); };
  const T = (ref, s, style) => `<c r="${ref}" s="${style}" t="s"><v>${str(s)}</v></c>`, N = (ref, n, style) => `<c r="${ref}" s="${style}"><v>${n}</v></c>`, E = (style, ...refs) => refs.map(ref => `<c r="${ref}" s="${style}"/>`).join('');
  const F = (ref, formula, value, style) => `<c r="${ref}" s="${style}"${value === '' ? ' t="str"' : ''}><f>${formula}</f><v>${value}</v></c>`;
  const cents = n => Math.round(n * 100) / 100, rows = [], merged = ['A1:E1', 'A2:B2', 'C2:E2', 'A3:E3'], heads = [];
  let r = 5, copies = 0, value = 0;
  for (const s of sets) {
    const head = r++, first = r;
    let n = 0, sum = 0;
    const lines = s.cards.map(c => {
      const row = r++, worth = c.each == null ? '' : cents(c.count * c.each);
      n += c.count; sum += worth || 0;
      return `<row r="${row}" hidden="1" outlineLevel="1">${/^\d+$/.test(c.num) ? N(`A${row}`, +c.num, S.number) : T(`A${row}`, c.num, S.number)}${T(`B${row}`, c.name, S.text)}${N(`C${row}`, c.count, S.count)}`
        + `${c.each == null ? T(`D${row}`, 'no price', S.none) : N(`D${row}`, cents(c.each), S.money)}${F(`E${row}`, `IF(ISNUMBER(D${row}),C${row}*D${row},"")`, worth, S.money)}</row>`;
    });
    heads.push(head); merged.push(`A${head}:B${head}`); copies += n; value += sum;
    rows.push(`<row r="${head}" ht="24" customHeight="1" collapsed="1">${T(`A${head}`, s.name, S.set)}${E(S.set, `B${head}`)}${F(`C${head}`, `SUM(C${first}:C${r - 1})`, n, S.setCount)}${E(S.set, `D${head}`)}${F(`E${head}`, `SUM(E${first}:E${r - 1})`, cents(sum), S.setMoney)}</row>`, ...lines);
  }
  const all = (ref, col, v, style) => F(ref, heads.map(h => col + h).join('+') || '0', v, style);
  // The total is at the top left and stays in view, so that it is the first thing seen on a phone.
  const sheet = `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><outlinePr summaryBelow="0"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:E${r - 1}"/>`
    + '<sheetViews><sheetView showGridLines="0" tabSelected="1" workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A3" sqref="A3"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15" outlineLevelRow="1"/>'
    + `<cols>${[6, 32, 8, 12, 13].map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>`
    + `<row r="1" ht="22" customHeight="1">${T('A1', title, S.title)}${E(S.title, 'B1', 'C1', 'D1', 'E1')}</row>`
    + `<row r="2" ht="34" customHeight="1">${all('A2', 'E', cents(value), S.total)}${E(S.total, 'B2')}${all('C2', 'C', copies, S.cards)}${E(S.cards, 'D2', 'E2')}</row>`
    + `<row r="3" ht="40" customHeight="1">${T('A3', note, S.note)}${E(S.note, 'B3', 'C3', 'D3', 'E3')}</row>`
    + `<row r="4">${T('A4', 'No.', S.headRight)}${T('B4', 'Card', S.head)}${T('C4', 'I own', S.headRight)}${T('D4', 'Worth each', S.headRight)}${T('E4', 'Worth', S.headRight)}</row>`
    + `${rows.join('')}</sheetData><mergeCells count="${merged.length}">${merged.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells><pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup orientation="portrait" fitToHeight="0"/></worksheet>`;
  return zip({
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[['workbook', 'sheet.main'], ['worksheets/sheet1', 'worksheet'], ['styles', 'styles'], ['sharedStrings', 'sharedStrings']].map(([f, t]) => `<Override PartName="/xl/${f}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${t}+xml"/>`).join('')}</Types>`,
    '_rels/.rels': rels([['officeDocument', 'xl/workbook.xml']]),
    'xl/workbook.xml': `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets><sheet name="Collection" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">Collection!$1:$4</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    'xl/_rels/workbook.xml.rels': rels([['worksheet', 'worksheets/sheet1.xml'], ['styles', 'styles.xml'], ['sharedStrings', 'sharedStrings.xml']]),
    'xl/worksheets/sheet1.xml': sheet,
    'xl/styles.xml': styles(),
    'xl/sharedStrings.xml': `${XML}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" uniqueCount="${text.length}">${text.map(t => `<si><t xml:space="preserve">${escape(t)}</t></si>`).join('')}</sst>`,
  });
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const escape = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const rels = list => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;

// ---------- looks ----------
// Each style is [font, fill, border, number format, horizontal, wrap, indent]; S gives their positions in the file.
const LOOKS = { plain: [0, 0, 0, 0], text: [0, 0, 1, 0, 'left', 0, 1], number: [0, 0, 1, 0, 'right'], count: [0, 0, 1, 1, 'right'], money: [0, 0, 1, 164, 'right'], none: [3, 0, 1, 0, 'right'],
  title: [4, 2, 0, 0], total: [1, 2, 0, 164, 'left'], cards: [4, 2, 0, 165, 'right'], note: [3, 0, 0, 0, 'left', 1], head: [2, 0, 2, 0, 'left', 0, 1], headRight: [2, 0, 2, 0, 'right'],
  set: [2, 3, 3, 0], setCount: [2, 3, 3, 1, 'right'], setMoney: [2, 3, 3, 164, 'right'] };
const S = Object.fromEntries(Object.keys(LOOKS).map((k, i) => [k, i]));
function styles() {
  const font = (size, color, bold) => `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="FF${color}"/><name val="Arial"/><family val="2"/></font>`, fill = c => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`;
  const border = (kind, color) => `<border><left/><right/><top/><bottom${kind ? ` style="${kind}"><color rgb="FF${color}"/></bottom>` : '/>'}<diagonal/></border>`;
  return `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="[=1]0&quot; card&quot;;#,##0&quot; cards&quot;"/></numFmts>`
    + `<fonts count="5">${font(11, '1B1F1D')}${font(20, 'FFFFFF', 1)}${font(11, '1B1F1D', 1)}${font(9, '5F6B65')}${font(11, 'FFFFFF')}</fonts>`
    + `<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill('1F6B46')}${fill('DCEFE4')}</fills>`
    + `<borders count="4">${border()}${border('hair', 'C9D3CD')}${border('thin', '1F6B46')}${border('thin', '8FBFA5')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
    + `<cellXfs count="${Object.keys(LOOKS).length}">${Object.values(LOOKS).map(([f, l, b, n, h, w, i]) => `<xf numFmtId="${n}" fontId="${f}" fillId="${l}" borderId="${b}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"${h ? ` horizontal="${h}"` : ''}${w ? ' wrapText="1"' : ''}${i ? ' indent="1"' : ''}/></xf>`).join('')}</cellXfs>`
    + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
}

// ---------- zip, without compression ----------
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = b => { let c = ~0; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zip(files) {
  const out = [], list = [], utf8 = new TextEncoder();
  const bytes = parts => Uint8Array.from(parts.flatMap(([v, size]) => Array.from({ length: size }, (_, i) => (v / 2 ** (8 * i)) & 255)));
  let at = 0, dir = 0;
  for (const [name, content] of Object.entries(files)) {
    const n = utf8.encode(name), d = utf8.encode(content), same = [[20, 2], [0x800, 2], [0, 2], [0, 2], [0x5a21, 2], [crc(d), 4], [d.length, 4], [d.length, 4], [n.length, 2], [0, 2]];
    out.push(bytes([[0x04034b50, 4], ...same]), n, d);
    list.push(bytes([[0x02014b50, 4], [20, 2], ...same, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]), n);
    at += 30 + n.length + d.length; dir += 46 + n.length;
  }
  const count = Object.keys(files).length;
  return new Blob([...out, ...list, bytes([[0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [dir, 4], [at, 4], [0, 2]])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
