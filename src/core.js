'use strict';
/* ============ core.js: pure logic (CSV, rules, report, docx, xlsx) ============ */

const CAT_IN = ['Salaris','Uitkering (UWV / Uitvoeringsinstituut)','Pensioen','Vakantiegeld','Inkomen uit onderneming','Bijzondere bijstand bewind/mentor/curator','Bijzondere bijstand overig','Huurinkomsten','Belastingteruggave','Toeslagen - huurtoeslag','Toeslagen - zorgtoeslag','Toeslagen - kinderopvangtoeslag','Toeslagen - kindgebonden budget','Tegemoetkoming reiskosten','Tegemoetkoming ziektekosten/WLZ','Rente','Dividend','Schenkingen','Nalatenschap','Alimentatie','Kinderbijslag','Studiefinanciering betrokkene','Terugstorting derden','Vrijwilligersvergoeding'];
const CAT_OUT = ['Leefgeld/zakgeld','Huur/kostgeld','Hypotheek (rente en aflossing)','Eigen bijdrage zorg met verblijf','Energie (gas en elektra)','Water','Vaste telefoon, televisie en internet','Mobiele telefoon','Servicekosten (te)huis','Premie zorgverzekering','Premie verzekeringen brand/inboedel/aansprakelijkheid','Premie autoverzekering','Premie uitvaartverzekering','Premie pakketverzekering/overige verzekeringen','Kleding en schoenen','Persoonlijke verzorging','Rente en aflossing schulden (anders dan hypotheek)','Bankkosten','Debetrente','Inkomstenbelasting','Motorrijtuigbelasting','Gemeentelijke heffingen','Waterschapsbelastingen','Overige belastingen','Eigen bijdrage WLZ/ziektekosten','Eigen bijdrage WMO/CAK','Eigen risico zorgverzekering','Kosten auto (anders dan verzekeringen en motorrijtuigenbelasting)','Reiskosten betrokkene','Reiskosten derden',"Hobby's/contributies/abonnementen",'Vakantie/uitjes','Boetes','Giften en schenkingen (machtiging)','Cadeaus','Uitgave ingevolge machtiging','Beloning curator/bewindvoerder','Beloning mentor','Kinderopvang','Juridische kosten','Medische kosten/medicatie','Alimentatie','Boedelafdracht (Msnp/Wsnp)','Kosten dieren','Ouderbijdrage LBIO'];
const OVERIG = 'O:Overige uitgaven';
const SPEC_LIMIT = 200000;   // uitgavencategorie boven EUR 2.000,00 (in centen): specificatie met bonnen/facturen verplicht
const INTERN = 'X:Intern';
const CATS = [
  ...CAT_IN.map(l => ({ key: 'I:' + l, label: l, type: 'I' })),
  ...CAT_OUT.map(l => ({ key: 'U:' + l, label: l, type: 'U' })),
  { key: OVERIG, label: 'Overige uitgaven (per post specificeren)', type: 'O' },
];
const CAT_BY_KEY = Object.fromEntries(CATS.map(c => [c.key, c]));

/* ---------- geld en datum ---------- */
function toCents(s) {
  if (s == null) return null;
  s = String(s).trim().replace(/\s/g, '');
  if (s === '') return null;
  let sign = 1;
  if (s[0] === '+') s = s.slice(1); else if (s[0] === '-') { sign = -1; s = s.slice(1); }
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return NaN;
  return sign * (Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')));
}
function eur(c) {
  const neg = c < 0, a = Math.abs(c);
  const whole = Math.floor(a / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return '€ ' + (neg ? '-' : '') + whole + ',' + String(a % 100).padStart(2, '0');
}
function num(c) { return (c < 0 ? '-' : '') + Math.floor(Math.abs(c) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + String(Math.abs(c) % 100).padStart(2, '0'); }
function isoDate(s) {
  s = String(s || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s); if (m) return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  return '';
}
function nlDate(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? m[3] + '-' + m[2] + '-' + m[1] : (iso || ''); }

/* ---------- CSV ---------- */
function decodeBytes(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch (e) { return new TextDecoder('windows-1252').decode(buf); }
}
function parseCsv(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const first = text.split(/\r?\n/, 1)[0];
  const delim = first.split(';').length > first.split(',').length ? ';' : ',';
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
function readStatement(text, fileName) {
  const t = parseCsv(text);
  if (t.length < 2) throw new Error('Geen transacties gevonden in ' + fileName + '.');
  const head = t[0].map(h => h.trim());
  const ix = n => head.indexOf(n);
  const missing = ['IBAN/BBAN', 'Datum', 'Bedrag'].filter(n => ix(n) < 0);
  if (missing.length) throw new Error(fileName + ' mist de kolom(men): ' + missing.join(', ') + '. Is dit een Rabobank CSV-export?');
  const g = (r, n) => { const i = ix(n); return i < 0 ? '' : (r[i] || '').trim(); };
  const rows = [];
  t.slice(1).forEach((r, k) => {
    if (r.length < 3) return;
    const amount = toCents(g(r, 'Bedrag'));
    if (amount == null || Number.isNaN(amount)) throw new Error(fileName + ', regel ' + (k + 2) + ': bedrag niet te lezen (' + g(r, 'Bedrag') + ').');
    const sd = toCents(g(r, 'Saldo na trn'));
    rows.push({
      file: fileName, k, iban: g(r, 'IBAN/BBAN').replace(/\s/g, ''), seq: g(r, 'Volgnr'),
      date: isoDate(g(r, 'Datum')), amount, saldo: Number.isNaN(sd) ? null : sd,
      cp: g(r, 'Naam tegenpartij'), cpIban: g(r, 'Tegenrekening IBAN/BBAN').replace(/\s/g, ''),
      desc: [g(r, 'Omschrijving-1'), g(r, 'Omschrijving-2'), g(r, 'Omschrijving-3')].filter(Boolean).join(' ').replace(/\s+/g, ' '),
    });
  });
  return rows;
}
function cmpSeq(a, b) {
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) { const x = BigInt(a), y = BigInt(b); return x < y ? -1 : x > y ? 1 : 0; }
  return 0;
}
/* combineer bestanden, verwijder dubbelen, geef id's */
function combineRows(lists) {
  const seen = new Set(); const out = []; let dups = 0;
  lists.flat().forEach(r => {
    const key = r.seq ? r.iban + '#' + r.seq : null;
    if (key && seen.has(key)) { dups++; return; }
    if (key) seen.add(key);
    out.push(r);
  });
  out.forEach((r, i) => { r.n = i; r.id = r.iban + '#' + (r.seq || 'r' + i); });
  return { rows: out, dups };
}
function analyseAccounts(rows) {
  const by = new Map();
  rows.forEach(r => { if (!by.has(r.iban)) by.set(r.iban, []); by.get(r.iban).push(r); });
  const accounts = [];
  for (const [iban, list0] of by) {
    const list = list0.slice().sort((a, b) => cmpSeq(a.seq, b.seq) || a.n - b.n);
    const first = list[0], last = list[list.length - 1];
    const issues = [];
    if (list.every(r => r.saldo != null)) {
      for (let i = 1; i < list.length; i++) if (list[i - 1].saldo + list[i].amount !== list[i].saldo) issues.push({ date: list[i].date, seq: list[i].seq });
    }
    const net = list.reduce((s, r) => s + r.amount, 0);
    accounts.push({
      iban, count: list.length, first: first.date, last: last.date, net,
      opening: first.saldo != null ? first.saldo - first.amount : null,
      closing: last.saldo != null ? last.saldo : null, issues,
    });
  }
  return accounts;
}
function detectPeriod(rows) {
  const years = {}; rows.forEach(r => { const y = r.date.slice(0, 4); if (y) years[y] = (years[y] || 0) + 1; });
  const ys = Object.keys(years).sort((a, b) => years[b] - years[a]);
  const year = ys[0] || String(new Date().getFullYear());
  return { year, start: year + '-01-01', end: year + '-12-31', multi: ys.length > 1 };
}

/* ---------- regels en indeling ---------- */
const keyOf = cp => (cp || '').trim().toLowerCase() || '(geen tegenpartij)';
function prepareRules(rules) {
  return rules.map(r => ({ name: keyOf(r.naam), has: (r.bevat || '').toLowerCase(), cat: r.cat }))
    .sort((a, b) => (b.has ? 1 : 0) - (a.has ? 1 : 0));
}
function classify(rows, rules, overrides) {
  const own = new Set(rows.map(r => r.iban));
  const R = prepareRules(rules);
  return rows.map(r => {
    const internal = !!r.cpIban && own.has(r.cpIban) && r.cpIban !== r.iban;
    let cat = null, source = '';
    if (internal) { cat = INTERN; source = 'automatisch'; }
    else if (overrides[r.id]) { cat = overrides[r.id]; source = 'handmatig'; }
    else {
      const k = keyOf(r.cp), d = r.desc.toLowerCase();
      const m = R.find(x => x.name === k && (!x.has || d.includes(x.has)));
      if (m) { cat = m.cat; source = 'regel'; }
    }
    return { ...r, internal, cat, source };
  });
}
function counterparties(txs, rules) {
  const m = new Map();
  txs.filter(t => !t.internal).forEach(t => {
    const k = keyOf(t.cp);
    if (!m.has(k)) m.set(k, { key: k, name: t.cp || '(geen tegenpartij)', txs: [], total: 0 });
    const e = m.get(k); e.txs.push(t); e.total += t.amount;
  });
  const filtered = new Set(rules.filter(r => r.bevat).map(r => keyOf(r.naam)));
  const out = [...m.values()].map(e => {
    const cats = new Set(e.txs.map(t => t.cat || ''));
    return { ...e, cats: [...cats], mixed: cats.size > 1, hasFilterRule: filtered.has(e.key), todo: e.txs.some(t => !t.cat) };
  });
  out.sort((a, b) => (b.todo - a.todo) || (Math.abs(b.total) - Math.abs(a.total)));
  return out;
}

/* ---------- rapport ---------- */
function computeReport(txs, accounts, ctx) {
  const sums = {}; const overige = [];
  txs.forEach(t => {
    if (t.internal || !t.cat) return;
    sums[t.cat] = (sums[t.cat] || 0) + t.amount;
    if (t.cat === OVERIG) overige.push({ date: t.date, name: t.cp, desc: t.desc, cents: t.amount });
  });
  overige.sort((a, b) => a.date.localeCompare(b.date));
  const income = CAT_IN.map(l => ({ key: 'I:' + l, label: l, cents: sums['I:' + l] || 0 }));
  const expense = CAT_OUT.map(l => ({ key: 'U:' + l, label: l, cents: -(sums['U:' + l] || 0) }));
  const overigeTotal = -(sums[OVERIG] || 0);
  const A = income.reduce((s, x) => s + x.cents, 0);
  const B = expense.reduce((s, x) => s + x.cents, 0) + overigeTotal;
  const C = A - B;
  const eff = a => ({ opening: ctx.manual[a.iban + '|o'] ?? a.opening, closing: ctx.manual[a.iban + '|c'] ?? a.closing });
  const accs = accounts.map(a => ({ ...a, ...eff(a), label: ctx.labels[a.iban] || 'Betaalrekening' }));
  const known = accs.every(a => a.opening != null && a.closing != null);
  const D = known ? accs.reduce((s, a) => s + a.opening, 0) : null;
  const E = known ? accs.reduce((s, a) => s + a.closing, 0) : null;
  const F = known ? E - D : null;
  const dev = known ? F - C : null;
  const unassigned = txs.filter(t => !t.internal && !t.cat);
  const un = unassigned.reduce((s, t) => s + t.amount, 0);
  const ti = {}; let internNet = 0;
  txs.filter(t => t.internal).forEach(t => {
    internNet += t.amount;
    if (t.amount < 0) { const k = t.iban + '>' + t.cpIban; ti[k] = ti[k] || { van: t.iban, naar: t.cpIban, cents: 0 }; ti[k].cents += -t.amount; }
  });
  const interne = Object.values(ti);
  // Specificatieplicht: een uitgavencategorie boven SPEC_LIMIT vraagt om een specificatie en de bonnen/facturen.
  const specCtx = ctx.specs || {};
  const specs = [...expense, { key: OVERIG, label: 'Overige uitgaven', cents: overigeTotal }]
    .filter(x => x.cents > SPEC_LIMIT)
    .map(x => {
      const sp = specCtx[x.key] || {};
      const tekst = String(sp.tekst || '').trim(), bijlagen = String(sp.bijlagen || '').trim();
      const items = txs.filter(t => !t.internal && t.cat === x.key).map(t => ({ id: t.id, date: t.date, name: t.cp, desc: t.desc, cents: -t.amount })).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
      return { key: x.key, label: x.label, cents: x.cents, items, tekst, bijlagen, hasText: !!tekst, hasDocs: !!bijlagen, complete: !!tekst && !!bijlagen };
    });
  const warnings = [];
  if (unassigned.length) warnings.push({ lvl: 'err', msg: unassigned.length + ' transactie(s) zijn nog niet ingedeeld (samen ' + eur(un) + ').' });
  if (!known) warnings.push({ lvl: 'err', msg: 'Begin- of eindsaldo ontbreekt voor een rekening. Vul het handmatig in.' });
  if (known && dev !== 0) warnings.push({ lvl: 'err', msg: 'Afwijking tussen saldoverschil (F) en inkomen min uitgaven (C): ' + eur(dev) + '. De rechtbank vraagt hiervoor een toelichting.' });
  accs.forEach(a => { if (a.issues.length) warnings.push({ lvl: 'warn', msg: 'Rekening ' + a.iban + ': het saldo sluit niet aan na ' + a.issues.length + ' transactie(s), eerste op ' + nlDate(a.issues[0].date) + '. Mogelijk ontbreken er regels in de export.' }); });
  specs.filter(x => !x.complete).forEach(x => {
    const mist = !x.hasText && !x.hasDocs ? 'specificatie en bonnen/facturen ontbreken' : !x.hasText ? 'specificatie ontbreekt' : 'bonnen/facturen ontbreken';
    warnings.push({ lvl: 'err', msg: x.label + ' komt uit op ' + eur(x.cents) + ', meer dan ' + eur(SPEC_LIMIT) + ': ' + mist + '.' });
  });
  if (internNet !== 0) warnings.push({ lvl: 'warn', msg: 'Interne overboekingen heffen elkaar niet op (' + eur(internNet) + '). Mogelijk is een van de rekeningen niet ingelezen.' });
  if (ctx.period.multi) warnings.push({ lvl: 'warn', msg: 'De bestanden bevatten meerdere jaren. Het verslag gebruikt ' + ctx.period.year + ' als periode.' });
  return { period: ctx.period, income, expense, overige, overigeTotal, interne, internNet, A, B, C, D, E, F, dev, accounts: accs, unassigned: unassigned.length, unassignedSum: un, specs, warnings };
}

/* ---------- ZIP (store) ---------- */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function zipBlob(files) {
  const enc = new TextEncoder(), chunks = [], central = []; let off = 0;
  const d = new Date();
  const dt = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dd = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  files.forEach(f => {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dt, true); lh.setUint16(12, dd, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true);
    lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    chunks.push(new Uint8Array(lh.buffer), name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dt, true); ch.setUint16(14, dd, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true);
    ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + data.length;
  });
  let cs = 0; central.forEach(c => cs += c.length);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cs, true); end.setUint32(16, off, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)]);
}
const esc = s => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ---------- Word ---------- */
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const BLUE = '2E5E9E', SHADE = 'EEF3F9';
function wRun(text, o) {
  const rpr = '<w:rPr>' + (o.bold ? '<w:b/>' : '') + (o.italic ? '<w:i/>' : '') + (o.color ? '<w:color w:val="' + o.color + '"/>' : '') + '<w:sz w:val="' + (o.size || 20) + '"/><w:szCs w:val="' + (o.size || 20) + '"/></w:rPr>';
  return '<w:r>' + rpr + '<w:t xml:space="preserve">' + esc(text) + '</w:t></w:r>';
}
function wp(text, o = {}) {
  const ppr = '<w:pPr>' + (o.keepNext ? '<w:keepNext/>' : '') +
    (o.border ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="' + BLUE + '"/></w:pBdr>' : '') +
    '<w:spacing w:before="' + (o.before ?? 60) + '" w:after="' + (o.after ?? 60) + '"/>' +
    (o.align ? '<w:jc w:val="' + o.align + '"/>' : '') + (o.outline != null ? '<w:outlineLvl w:val="' + o.outline + '"/>' : '') + '</w:pPr>';
  return '<w:p>' + ppr + (text === '' ? '' : wRun(text, o)) + '</w:p>';
}
const wh = t => wp(t, { bold: true, size: 28, color: BLUE, before: 280, after: 100, border: true, keepNext: true, outline: 0 });
const wsub = t => wp(t, { bold: true, size: 20, color: '555555', before: 140, after: 40, keepNext: true });
const wtext = t => String(t || '').split(/\r?\n/).filter((x, i, a) => x.trim() || a.length === 1).map(x => wp(x)).join('');
function wtable(widths, rows) {
  const total = widths.reduce((a, b) => a + b, 0);
  const bd = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(s => '<w:' + s + ' w:val="single" w:sz="4" w:space="0" w:color="CCCCCC"/>').join('');
  let x = '<w:tbl><w:tblPr><w:tblW w:w="' + total + '" w:type="dxa"/><w:tblBorders>' + bd + '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' + widths.map(w => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>';
  rows.forEach(r => {
    x += '<w:tr><w:trPr><w:cantSplit/></w:trPr>';
    r.forEach((c, i) => {
      if (typeof c === 'string') c = { t: c };
      x += '<w:tc><w:tcPr><w:tcW w:w="' + widths[i] + '" w:type="dxa"/>' + (c.fill ? '<w:shd w:val="clear" w:color="auto" w:fill="' + c.fill + '"/>' : '') + '<w:vAlign w:val="center"/></w:tcPr>' +
        wp(c.t || '', { bold: c.b, align: c.a, before: 0, after: 0, color: c.color }) + '</w:tc>';
    });
    x += '</w:tr>';
  });
  return x + '</w:tbl>';
}
function kv(rows, widths = [5800, 3838]) {
  return wtable(widths, rows.map(r => {
    const bold = r[2] === 'total';
    const fill = bold ? SHADE : undefined;
    return [{ t: r[0], b: bold, fill }, { t: r[1], b: bold, fill, a: 'right' }];
  }));
}
const gap = () => wp('', { before: 0, after: 0 });

function buildDocx(m, p) {
  const nvt = 'n.v.t.';
  const inc = m.income.map(x => [x.label, x.cents !== 0 ? eur(x.cents) : (x.label === 'Salaris' ? eur(0) : nvt)]);
  const exp = m.expense.map(x => [x.label, x.cents !== 0 ? eur(x.cents) : nvt]);
  const z = (v, fb) => (v && String(v).trim()) ? v : fb;
  const y0 = m.period.start.replace(/-/g, ''), y1 = m.period.end.replace(/-/g, '');
  const B = [];
  B.push(wp('Rekening en verantwoording', { bold: true, size: 40, color: BLUE, align: 'center', before: 0, after: 360 }));
  B.push(wh('Betreft'), kv([['Naam', p.naam], ['Geboortedatum', p.geboortedatum]]));
  B.push(wh('Zaakinformatie'), kv([
    ['Zaak', p.zaak], ['Soort maatregel', p.soortMaatregel], ['Grond', p.grond], ['Economische eenheid', p.economischeEenheid],
    ['Zaakkenmerk', p.zaakkenmerk], ['CBM-nummer', p.cbm], ['In staat om R&V op te nemen', p.inStaatRV],
    ['In staat tot beschikkingshandeling', p.inStaatBeschikking], ['Behandelstatus', p.behandelstatus]]));
  B.push(wh('Verslaginformatie'), kv([
    ['Datum ingediend', p.datumIngediend], ['Datum laatst ingediend', p.datumLaatstIngediend], ['Ingediend door', p.ingediendDoor],
    ['Vorig verslag', p.vorigVerslag], ['Aanvang periode', nlDate(m.period.start).replace(/^0/, '').replace(/-0/g, '-')],
    ['Einde periode', nlDate(m.period.end).replace(/^0/, '').replace(/-0/g, '-')], ['Toelichting', z(p.toelichtingVerslag, nvt)]]));
  B.push(wh('Toelichting afwijking'));
  B.push(m.dev === 0 ? wp('In deze situatie hoeven hier geen gegevens ingevuld te worden') : wtext(z(p.toelichtingAfwijking, 'Afwijking van ' + (m.dev == null ? '…' : eur(m.dev)) + ': toelichting invullen.')));
  B.push(wh('Samenvatting'), wp('Netto-inkomen & uitgaven', { bold: true, size: 24, before: 120, after: 80 }));
  B.push(wsub('Netto-inkomen'), kv([...inc, ['Totaal netto-inkomen (A)', eur(m.A), 'total']]));
  B.push(wsub('Netto-uitgaven'), kv(exp));
  B.push(wsub('Overige uitgaven'));
  if (m.overige.length) {
    B.push(wtable([1300, 2900, 3638, 1800], [
      [{ t: 'Datum', b: 1, fill: SHADE }, { t: 'Naam', b: 1, fill: SHADE }, { t: 'Omschrijving', b: 1, fill: SHADE }, { t: 'Bedrag', b: 1, fill: SHADE, a: 'right' }],
      ...m.overige.map(o => [nlDate(o.date), o.name, o.desc, { t: eur(-o.cents), a: 'right' }]),
      [{ t: 'Totaal overige uitgaven', b: 1, fill: SHADE }, { t: '', fill: SHADE }, { t: '', fill: SHADE }, { t: eur(m.overigeTotal), b: 1, fill: SHADE, a: 'right' }]]));
  } else B.push(wp(nvt));
  B.push(wsub('Interne overboeking'));
  if (m.interne.length) {
    const lab = z(p.interneOmschrijving, 'Interne overboeking');
    B.push(wtable([2400, 2600, 2600, 2038], [
      [{ t: 'Omschrijving', b: 1, fill: SHADE }, { t: 'Van rekeningnummer', b: 1, fill: SHADE }, { t: 'Naar rekeningnummer', b: 1, fill: SHADE }, { t: 'Bedrag', b: 1, fill: SHADE, a: 'right' }],
      ...m.interne.map(i => [lab, i.van, i.naar, { t: eur(i.cents), a: 'right' }])]));
  } else B.push(wp(nvt));
  B.push(gap(), kv([
    ['Totaal netto-inkomen (A)', eur(m.A), 'total'], ['Totaal uitgaven (B)', eur(m.B), 'total'], ['Verschil inkomen - uitgaven (C)', eur(m.C), 'total'],
    ['Afwijking totalen (Verschil F - C)', m.dev === 0 ? nvt : (m.dev == null ? '' : eur(m.dev))],
    ['Totaal saldo rekeningen op begindatum (D)', m.D == null ? '' : eur(m.D)], ['Totaal saldo rekeningen op einddatum (E)', m.E == null ? '' : eur(m.E)],
    ['Verschil rekeningen einddatum - begindatum (F)', m.F == null ? '' : eur(m.F)],
    ['Totaal schulden op begindatum', z(p.schuldenBegin, eur(0))], ['Totaal schulden op einddatum', z(p.schuldenEind, eur(0))]]));
  B.push(wh('Persoonsgebonden budget'), kv([
    ['Heeft de betrokkene een PGB?', p.pgbHeeft]].concat(String(p.pgbHeeft).toLowerCase() === 'nee' ? [] : [
    ['Wie beheert het PGB?', p.pgbBeheerder], ['Op welk IBAN is de PGB ontvangen?', p.pgbIban],
    ['Wat is het ontvangen bedrag aan PGB gelden?', p.pgbBedrag], ['Verleningsbeschikking PGB', z(p.pgbBeschikking, '')]])));
  B.push(wh('Bezittingen'), wsub('Rekeningen'), wtable([2900, 2600, 2069, 2069], [
    [{ t: 'Omschrijving rekeningen', b: 1, fill: SHADE }, { t: 'Rekeningnummer', b: 1, fill: SHADE }, { t: 'Saldo begindatum', b: 1, fill: SHADE, a: 'right' }, { t: 'Saldo einddatum', b: 1, fill: SHADE, a: 'right' }],
    ...m.accounts.map(a => [a.label, a.iban, { t: a.opening == null ? '' : eur(a.opening), a: 'right' }, { t: a.closing == null ? '' : eur(a.closing), a: 'right' }]),
    [{ t: 'Totaal saldo rekeningen (D / E)', b: 1, fill: SHADE }, { t: '', fill: SHADE }, { t: m.D == null ? '' : eur(m.D), b: 1, fill: SHADE, a: 'right' }, { t: m.E == null ? '' : eur(m.E), b: 1, fill: SHADE, a: 'right' }]]));
  B.push(wp('Rekeningafschriften: zie bijlage RA_A_accounts_' + y0 + '_' + y1 + '.pdf', { before: 120 }));
  ['Aandelen/obligaties', 'Verzekeringen (overige polissen)', 'Onroerend goed', 'Waardevolle roerende goederen', 'Vorderingen betrokkene'].forEach(t => B.push(wp(t + ': (geen gegevens aanwezig)')));
  B.push(wh('Schulden'), kv([['Totaal schulden op begindatum', z(p.schuldenBegin, eur(0))], ['Totaal schulden op einddatum', z(p.schuldenEind, eur(0))],
    ['Heeft betrokkene recht op een nalatenschap die nog niet verdeeld is?', z(p.nalatenschap, 'Nee')]]));
  const vak = m.expense.find(x => x.key === 'U:Vakantie/uitjes');
  if ((vak && vak.cents) || (p.toelichtingVakantie || '').trim()) {
    B.push(wh('Toelichting uitgavenposten'), wp('Toelichting op de post “Vakantie/uitjes”', { bold: true, before: 80, after: 40, keepNext: true }), wtext(p.toelichtingVakantie));
  }
  if (m.specs && m.specs.length) {
    B.push(wh('Specificatie uitgavenposten boven ' + eur(SPEC_LIMIT)));
    B.push(wp('Voor de onderstaande uitgavenposten is een specificatie met bonnen en facturen bijgevoegd.', { before: 40, after: 80 }));
    m.specs.forEach(x => {
      B.push(wsub(x.label + ' (totaal ' + eur(x.cents) + ')'));
      B.push(wtable([1300, 2900, 3638, 1800], [
        [{ t: 'Datum', b: 1, fill: SHADE }, { t: 'Naam', b: 1, fill: SHADE }, { t: 'Omschrijving', b: 1, fill: SHADE }, { t: 'Bedrag', b: 1, fill: SHADE, a: 'right' }],
        ...x.items.map(o => [nlDate(o.date), o.name, o.desc, { t: eur(o.cents), a: 'right' }]),
        [{ t: 'Totaal', b: 1, fill: SHADE }, { t: '', fill: SHADE }, { t: '', fill: SHADE }, { t: eur(x.cents), b: 1, fill: SHADE, a: 'right' }]]));
      B.push(wp('Specificatie en toelichting', { bold: true, before: 100, after: 40, keepNext: true }), wtext(x.tekst || '(specificatie invullen)'));
      B.push(wp('Bijgevoegde bonnen en facturen', { bold: true, before: 100, after: 40, keepNext: true }));
      const docs = x.bijlagen.split(/\r?\n/).map(t => t.trim()).filter(Boolean);
      if (docs.length) docs.forEach((d, i) => B.push(wp((i + 1) + '. ' + d))); else B.push(wp('(bonnen en facturen vermelden)'));
    });
  }
  B.push(wh('Ondertekening'), kv([
    ['Betrokkene is in staat het verslag te begrijpen en beoordelen', p.begrijpt], ['Vindt u dat de betrokkene in staat is het verslag te begrijpen en te beoordelen?', p.oordeel],
    ['Is het verslag besproken met betrokkene?', p.besproken], ['Op welke manier is het verslag besproken met de betrokkene?', p.besprokenWijze],
    ['Datum besproken met betrokkene', p.datumBesproken], ['Heeft de betrokkene het verslag ondertekend?', p.ondertekend],
    ['Mede-uitvoerder(s) aanwezig?', p.medeUitvoerder], ['Ondergetekende verklaart dat de inhoud ook gecontroleerd is door de mede-uitvoerder(s)', p.controleMede]]));
  const bij = String(p.bijlagen || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (bij.length) { B.push(wh('Overige documenten')); bij.forEach((b, i) => B.push(wp((i + 1) + '. ' + b))); }
  const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + W_NS + '><w:body>' + B.join('') +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ' + W_NS + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="nl-NL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>';
  return zipBlob([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'word/document.xml', data: doc }, { name: 'word/styles.xml', data: styles }]);
}

/* ---------- Excel ---------- */
const colL = i => { let s = ''; i++; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };
function buildXlsx(m, txs) {
  const S = { n: 0, b: 1, m: 2, bm: 3, h: 4 };
  const cell = (r, c, v, o = {}) => {
    const ref = colL(c) + (r + 1);
    if (o.f != null) return '<c r="' + ref + '" s="' + (o.s || 0) + '"><f>' + esc(o.f) + '</f><v>' + (v / 100) + '</v></c>';
    if (typeof v === 'number') return '<c r="' + ref + '" s="' + (o.s || 0) + '"><v>' + (o.raw ? v : v / 100) + '</v></c>';
    return '<c r="' + ref + '" s="' + (o.s || 0) + '" t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
  };
  const sheet = (rows, widths) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
    widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols><sheetData>' +
    rows.map((cs, r) => '<row r="' + (r + 1) + '">' + cs.join('') + '</row>').join('') + '</sheetData></worksheet>';
  /* Transacties */
  const t = txs.slice().sort((a, b) => a.date.localeCompare(b.date) || a.iban.localeCompare(b.iban) || a.n - b.n);
  const last = t.length + 1;
  const tr = [['Datum', 'Rekening', 'Tegenpartij', 'Omschrijving', 'Bedrag', 'Categorie', 'Code', 'Bron'].map((h, i) => cell(0, i, h, { s: S.h }))];
  t.forEach((x, i) => {
    const r = i + 1, cat = x.internal ? 'Interne overboeking' : (CAT_BY_KEY[x.cat] ? CAT_BY_KEY[x.cat].label : 'Niet ingedeeld');
    tr.push([cell(r, 0, nlDate(x.date)), cell(r, 1, x.iban), cell(r, 2, x.cp), cell(r, 3, x.desc), cell(r, 4, x.amount, { s: S.m }), cell(r, 5, cat), cell(r, 6, x.cat || ''), cell(r, 7, x.source || '')]);
  });
  /* Overzicht (met SUMIF naar Transacties) */
  const rng = (c) => 'Transacties!$' + c + '$2:$' + c + '$' + Math.max(last, 2);
  const sumif = (key, sign) => (sign < 0 ? '-' : '') + 'SUMIF(' + rng('G') + ',"' + key.replace(/"/g, '""') + '",' + rng('E') + ')';
  const o = [[cell(0, 0, 'Post', { s: S.h }), cell(0, 1, 'Bedrag', { s: S.h })]];
  let r = 1;
  const add = (cs) => { o.push(cs); r++; };
  add([cell(r, 0, 'Netto-inkomen', { s: S.b })]);
  const i0 = r;
  m.income.forEach(x => add([cell(r, 0, x.label), cell(r, 1, x.cents, { f: sumif(x.key, 1), s: S.m })]));
  const i1 = r - 1;
  const rowA = r; add([cell(r, 0, 'Totaal netto-inkomen (A)', { s: S.b }), cell(r, 1, m.A, { f: 'SUM(B' + (i0 + 1) + ':B' + (i1 + 1) + ')', s: S.bm })]);
  add([cell(r, 0, '')]);
  add([cell(r, 0, 'Netto-uitgaven', { s: S.b })]);
  const u0 = r;
  m.expense.forEach(x => add([cell(r, 0, x.label), cell(r, 1, x.cents, { f: sumif(x.key, -1), s: S.m })]));
  const rowOv = r; add([cell(r, 0, 'Overige uitgaven (per post gespecificeerd)'), cell(r, 1, m.overigeTotal, { f: sumif(OVERIG, -1), s: S.m })]);
  const rowB = r; add([cell(r, 0, 'Totaal uitgaven (B)', { s: S.b }), cell(r, 1, m.B, { f: 'SUM(B' + (u0 + 1) + ':B' + (rowOv + 1) + ')', s: S.bm })]);
  add([cell(r, 0, '')]);
  const rowC = r; add([cell(r, 0, 'Verschil inkomen - uitgaven (C)', { s: S.b }), cell(r, 1, m.C, { f: 'B' + (rowA + 1) + '-B' + (rowB + 1), s: S.bm })]);
  const acc0 = r;
  m.accounts.forEach(a => add([cell(r, 0, 'Beginsaldo ' + a.label + ' ' + a.iban), cell(r, 1, a.opening == null ? 0 : a.opening, { s: S.m })]));
  const acc1 = r - 1;
  const rowD = r; add([cell(r, 0, 'Totaal saldo begindatum (D)', { s: S.b }), cell(r, 1, m.D || 0, { f: 'SUM(B' + (acc0 + 1) + ':B' + (acc1 + 1) + ')', s: S.bm })]);
  const e0 = r;
  m.accounts.forEach(a => add([cell(r, 0, 'Eindsaldo ' + a.label + ' ' + a.iban), cell(r, 1, a.closing == null ? 0 : a.closing, { s: S.m })]));
  const e1 = r - 1;
  const rowE = r; add([cell(r, 0, 'Totaal saldo einddatum (E)', { s: S.b }), cell(r, 1, m.E || 0, { f: 'SUM(B' + (e0 + 1) + ':B' + (e1 + 1) + ')', s: S.bm })]);
  const rowF = r; add([cell(r, 0, 'Verschil rekeningen (F = E - D)', { s: S.b }), cell(r, 1, m.F || 0, { f: 'B' + (rowE + 1) + '-B' + (rowD + 1), s: S.bm })]);
  add([cell(r, 0, 'Afwijking (F - C)', { s: S.b }), cell(r, 1, m.dev || 0, { f: 'B' + (rowF + 1) + '-B' + (rowC + 1), s: S.bm })]);
  /* Tegenpartijen */
  const cp = counterparties(txs, []).map(e => e);
  const tp = [['Tegenpartij', 'Aantal', 'Totaal', 'Categorie'].map((h, i) => cell(0, i, h, { s: S.h }))];
  cp.forEach((e, i) => {
    const cats = [...new Set(e.txs.map(x => CAT_BY_KEY[x.cat] ? CAT_BY_KEY[x.cat].label : 'Niet ingedeeld'))].join(' / ');
    tp.push([cell(i + 1, 0, e.name), cell(i + 1, 1, e.txs.length, { raw: true }), cell(i + 1, 2, e.total, { s: S.m }), cell(i + 1, 3, cats)]);
  });
  const sheets = [['Overzicht', sheet(o, [62, 18])], ['Transacties', sheet(tr, [12, 22, 34, 60, 14, 42, 44, 12])], ['Tegenpartijen', sheet(tp, [44, 9, 14, 46])]];
  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]\\-#,##0.00"/></numFmts><fonts count="3"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF2E5E9E"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5"><xf fontId="0" fillId="0" borderId="0"/><xf fontId="1" fillId="0" borderId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="0" applyNumberFormat="1" applyFont="1"/><xf fontId="2" fillId="2" borderId="0" applyFont="1" applyFill="1"/></cellXfs></styleSheet>';
  return zipBlob([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets.map((s, i) => '<sheet name="' + s[0] + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets><calcPr fullCalcOnLoad="1"/></workbook>' },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: styles },
    ...sheets.map((s, i) => ({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: s[1] }))]);
}

if (typeof module !== 'undefined') module.exports = { SPEC_LIMIT, CATS, CAT_IN, CAT_OUT, OVERIG, INTERN, CAT_BY_KEY, toCents, eur, num, nlDate, decodeBytes, parseCsv, readStatement, combineRows, analyseAccounts, detectPeriod, classify, counterparties, computeReport, buildDocx, buildXlsx, keyOf };
