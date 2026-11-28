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
