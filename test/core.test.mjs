// Controleert de rekenkern met het verzonnen voorbeeld (geen persoonsgegevens).
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const C = createRequire(import.meta.url)('../src/core.js');
const fx = f => readFileSync(new URL('./fixtures/' + f, import.meta.url));
const cfg = JSON.parse(fx('instellingen-voorbeeld.json').toString('utf8'));
const rules = cfg.regels.filter(r => C.CAT_BY_KEY[r.cat]);

const rows = C.readStatement(C.decodeBytes(fx('voorbeeld-2026.csv')), 'voorbeeld.csv');
const { rows: all, dups } = C.combineRows([rows]);
assert.equal(all.length, 8); assert.equal(dups, 0);
const accounts = C.analyseAccounts(all), period = C.detectPeriod(all);
assert.equal(Number(period.year), 2026);

// Drogist is nog niet ingedeeld: het rapport moet dat melden.
let txs = C.classify(all, rules, {});
let m = C.computeReport(txs, accounts, { manual: {}, labels: cfg.rekeningen, period });
assert.equal(m.unassigned, 1);
assert.ok(m.warnings.some(w => w.lvl === 'err'));

// Na indelen sluiten de cijfers exact.
const drog = txs.find(t => /Drogist/.test(t.cp));
txs = C.classify(all, rules, { [drog.id]: 'U:Leefgeld/zakgeld' });
m = C.computeReport(txs, accounts, { manual: {}, labels: cfg.rekeningen, period });
assert.equal(m.unassigned, 0);
assert.deepEqual([m.A, m.B, m.C, m.D, m.E, m.F, m.dev], [300000, 60575, 239425, 120000, 359425, 239425, 0]);
assert.equal(m.warnings.length, 0);
assert.equal(m.internNet, 0);

// Documenten worden gemaakt en zijn zip-bestanden (PK).
for (const b of [C.buildDocx(m, { naam: 'Voorbeeld' }), C.buildXlsx(m, txs)]) {
  const head = Buffer.from(await b.slice(0, 2).arrayBuffer());
  assert.equal(head.toString('latin1'), 'PK'); assert.ok(b.size > 2000);
}
console.log('core: alle controles geslaagd');

// Specificatieplicht: uitgavencategorie boven EUR 2.000,00
{
  const mk = (id, date, cat, cents, cp) => ({ id, date, cat, amount: -cents, cp, desc: 'x', internal: false });
  const t = [mk('a#1', '2026-02-01', 'U:Energie (gas en elektra)', 150000, 'Energie BV'), mk('a#2', '2026-03-01', 'U:Energie (gas en elektra)', 60000, 'Energie BV'),
             mk('a#3', '2026-03-05', 'U:Water', 200000, 'Waterbedrijf'),            // precies 2.000,00: niet "boven"
             mk('a#4', '2026-03-06', 'O:Overige uitgaven', 250000, 'Aannemer')];
  const acc = [{ iban: 'NL00TEST0000000001', opening: 0, closing: -660000, issues: [], count: 4 }];
  const per = { year: '2026', start: '2026-01-01', end: '2026-12-31' };
  const run = specs => C.computeReport(t, acc, { manual: {}, labels: {}, period: per, specs });
  let r = run({});
  assert.deepEqual(r.specs.map(x => x.key), ['U:Energie (gas en elektra)', 'O:Overige uitgaven']);
  assert.equal(r.specs[0].cents, 210000); assert.equal(r.specs[0].items.length, 2);
  assert.equal(r.warnings.filter(w => /specificatie en bonnen\/facturen ontbreken/.test(w.msg)).length, 2);
  r = run({ 'U:Energie (gas en elektra)': { tekst: 'Jaarnota plus eindafrekening', bijlagen: '' } });
  assert.ok(r.warnings.some(w => /Energie.*bonnen\/facturen ontbreken/.test(w.msg)) && !r.warnings.some(w => /Energie.*specificatie ontbreekt/.test(w.msg)));
  r = run({ 'U:Energie (gas en elektra)': { tekst: '', bijlagen: 'factuur 12-03' } });
  assert.ok(r.warnings.some(w => /Energie.*specificatie ontbreekt/.test(w.msg)));
  r = run({ 'U:Energie (gas en elektra)': { tekst: 'ok', bijlagen: 'f1\nf2' }, 'O:Overige uitgaven': { tekst: 'ok', bijlagen: 'f3' } });
  assert.equal(r.specs.every(x => x.complete), true); assert.ok(!r.warnings.some(w => /komt uit op/.test(w.msg)));
  const buf = Buffer.from(await C.buildDocx(r, { naam: 'Voorbeeld' }).arrayBuffer());
  assert.equal(buf.slice(0, 2).toString('latin1'), 'PK');
  // categorie onder de grens (voorbeeld uit het begin) vraagt niets
  assert.deepEqual(C.computeReport(txs, accounts, { manual: {}, labels: {}, period, specs: {} }).specs, []);
  console.log('core: specificatieplicht geslaagd');
}
