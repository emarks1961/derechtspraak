// Browsertest met een nagemaakte Supabase-laag. Draait de gebouwde site met dezelfde CSP als op Netlify.
// Gebruik: npm run build && node test/e2e.mjs
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let playwright; for (const p of ['playwright', '/opt/npm-tools/node_modules/playwright']) { try { playwright = require(p); break; } catch (e) { /* volgende */ } }
const { chromium } = playwright;
const csp = readFileSync(join(root, 'netlify.toml'), 'utf8').match(/Content-Security-Policy = "([^"]+)"/)[1];
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  let p = new URL(req.url, 'http://x').pathname; if (p === '/') p = '/index.html';
  const f = join(root, 'dist', p);
  if (!f.startsWith(join(root, 'dist')) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404); return res.end('nee'); }
  res.writeHead(200, { 'Content-Type': types[extname(f)] || 'application/octet-stream', 'Content-Security-Policy': csp }); res.end(readFileSync(f));
}).listen(0);
const base = 'http://127.0.0.1:' + server.address().port + '/';
const fakeApi = readFileSync(join(root, 'test/fake-api.js'), 'utf8');
const fix = f => join(root, 'test/fixtures', f);

const browser = await chromium.launch({ executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, acceptDownloads: true });
await ctx.addInitScript(fakeApi);
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', e => problems.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
let n = 0; const ok = m => console.log('  ok', ++n, m);
const txt = async sel => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
const visible = sel => page.isVisible(sel);

// 1. niet ingelogd
await page.goto(base);
await page.waitForSelector('#authBox');
assert.ok(await visible('#authBox') && !(await visible('#appView'))); ok('zonder sessie zie je alleen het inlogscherm');
await page.fill('#email', 'eva@example.nl'); await page.fill('#pw', 'fout-wachtwoord');
await page.click('#authGo');
await page.waitForFunction(() => /klopt niet/.test(document.querySelector('#authMsg').textContent));
ok('verkeerd wachtwoord geeft een Nederlandse melding');

// 2. accounts bestaan alleen op uitnodiging: er is geen tabblad om er zelf een te maken
assert.equal(await page.getByRole('tab', { name: /Nieuw account/ }).count(), 0); ok('geen tabblad om zelf een account te maken');
await page.evaluate(() => window.__fake.seed('eva@example.nl', 'een-lang-wachtwoord'));
await page.fill('#email', 'eva@example.nl'); await page.fill('#pw', 'een-lang-wachtwoord');
await page.click('#authGo');
await page.waitForSelector('#appView:not([hidden])');
assert.match(await txt('#emptyState'), /Nog geen dossier/); ok('ingelogd account komt in lege toestand terecht');

// 3. dossier aanmaken met instellingenbestand
await page.click('#btnNewEmpty');
await page.fill('#newName', 'Voorbeeld Betrokkene');
await page.setInputFiles('#dlgNewBody input[type=file]', fix('instellingen-voorbeeld.json'));
await page.getByRole('button', { name: 'Dossier aanmaken' }).last().click();
await page.waitForSelector('#workspace:not([hidden])');
assert.equal(await txt('#heroName'), 'Voorbeeld Betrokkene'); assert.equal(await txt('#heroRole'), 'Eigenaar');
assert.match(await txt('#st1'), /4 indelingsregels/); ok('dossier aangemaakt; onbekende categorie is overgeslagen (4 regels)');
assert.equal(await page.inputValue('#f_zaakkenmerk'), 'VOORBEELD-0001'); ok('zaakgegevens uit het bestand staan in het formulier');

// 4. CSV inlezen, indelen, opslaan
await page.setInputFiles('#fileCsv', fix('voorbeeld-2026.csv'));
await page.waitForFunction(() => /Verslagjaar 2026/.test(document.querySelector('#st2').textContent));
assert.match(await txt('#report .banner'), /Nog niet klaar/); ok('CSV ingelezen; rapport meldt dat er nog iets openstaat');
const row = page.locator('#cps tbody tr', { hasText: 'Voorbeeld Drogist' });
await row.locator('select').last().selectOption({ label: 'Leefgeld/zakgeld' });
await page.waitForFunction(() => /De cijfers sluiten/.test(document.querySelector('#report .banner').textContent));
assert.match(await txt('.figs'), /€ 2\.394,25/); ok('na indelen sluiten de cijfers (C = € 2.394,25, afwijking 0)');
await page.waitForFunction(() => /Opgeslagen/.test(document.querySelector('#saveChip').textContent) && window.__fake.saves.dossier >= 1);
const db1 = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-db')));
assert.ok(db1.dossiers[0].regels.some(r => r.naam === 'Voorbeeld Drogist' && r.cat === 'U:Leefgeld/zakgeld')); ok('nieuwe regel staat in het dossier');
// override per transactie
await page.getByRole('button', { name: /Alle tegenpartijen/ }).click();
await page.locator('#cps details.tx summary', { hasText: 'Voorbeeld Supermarkt' }).click();
await page.locator('#cps details.tx', { hasText: 'Voorbeeld Supermarkt' }).locator('select').first().selectOption({ label: 'Reiskosten betrokkene' });
await page.waitForFunction(() => { const r = JSON.parse(localStorage.getItem('fake-db')).rap[0]; return r && Object.keys(r.overrides).length === 1; });
const db2 = await page.evaluate(() => JSON.parse(localStorage.getItem('fake-db')));
assert.equal(db2.rap.length, 1); assert.equal(db2.rap[0].jaar, 2026); assert.equal(Object.keys(db2.rap[0].overrides).length, 1);
assert.deepEqual(await page.evaluate(() => window.__fake.log), []); ok('indeling per transactie bewaard per jaar (jaar is een getal)');
assert.ok(!JSON.stringify(db2).includes('Pinbetaling') && !JSON.stringify(db2).includes('2394'), 'geen transactiegegevens opgeslagen'); ok('geen omschrijvingen of bedragen in de opslag');

// 5. verslagen downloaden
for (const [naam, re] of [['Word-verslag maken', /^Rekening_verantwoording_2026\.docx$/], ['Excel-controlebestand', /^2026_rekening\.xlsx$/]]) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: new RegExp(naam) }).click()]);
  assert.match(dl.suggestedFilename(), re);
}
ok('Word en Excel worden gedownload');

// 6. na herladen: dossier, regels en indeling terug
await page.reload();
await page.waitForSelector('#workspace:not([hidden])');
assert.equal(await txt('#heroName'), 'Voorbeeld Betrokkene'); assert.match(await txt('#st1'), /5 indelingsregels/);
await page.setInputFiles('#fileCsv', fix('voorbeeld-2026.csv'));
await page.waitForFunction(() => /hersteld/.test(document.querySelector('#st2').textContent));
assert.match(await txt('#jaren'), /2026/);
assert.match(await txt('#report .banner'), /De cijfers sluiten/); ok('na herladen en opnieuw inlezen is alles hersteld');

// 6b. specificatieplicht: categorie boven EUR 2.000
await page.setInputFiles('#fileCsv', fix('voorbeeld-groot-2026.csv'));
await page.waitForFunction(() => /4 transacties/.test(document.querySelector('#st2').textContent));
assert.match(await txt('#repBanner'), /Energie \(gas en elektra\) komt uit op € 2\.400,00, meer dan € 2\.000,00: specificatie en bonnen\/facturen ontbreken/);
assert.equal(await page.locator('#repSpecs details.spec').count(), 1);
assert.match(await txt('#repSpecs [data-spec]'), /Specificatie en bonnen ontbreken/); ok('boven EUR 2.000: rapport eist specificatie en bonnen');
await page.fill('#repSpecs textarea[aria-label^="Specificatie en toelichting"]', 'Jaarafrekening energie in twee delen.');
assert.match(await txt('#repSpecs [data-spec]'), /Bonnen\/facturen ontbreken/); assert.match(await txt('#repBanner'), /bonnen\/facturen ontbreken/);
await page.fill('#repSpecs textarea[aria-label^="Bonnen en facturen"]', 'Energie BV, 03-02-2026, 1500,00\nEnergie BV, 03-03-2026, 900,00');
assert.match(await txt('#repSpecs [data-spec]'), /^Compleet$/); assert.doesNotMatch(await txt('#repBanner'), /Energie/); ok('na invullen is de specificatie compleet en verdwijnt de melding');
await page.waitForFunction(() => { const r = JSON.parse(localStorage.getItem('fake-db')).rap[0]; return r && r.specificaties && Object.keys(r.specificaties).length === 1; });
if (process.env.SHOT) { await page.locator('#repSpecs').scrollIntoViewIfNeeded(); await page.locator('#repSpecs').screenshot({ path: process.env.SHOT }); }
const [dlSpec] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Word-verslag maken/ }).click()]);
await dlSpec.saveAs('/tmp/spec.docx');
const dx = (await import('node:child_process')).execFileSync('unzip', ['-p', '/tmp/spec.docx', 'word/document.xml']).toString('utf8');
assert.ok(dx.includes('Specificatie uitgavenposten boven') && dx.includes('Jaarafrekening energie in twee delen.') && dx.includes('Energie BV, 03-03-2026, 900,00')); ok('Word-verslag bevat specificatie, transacties en bonnenlijst');
await page.reload(); await page.waitForSelector('#workspace:not([hidden])');
await page.setInputFiles('#fileCsv', fix('voorbeeld-groot-2026.csv'));
await page.waitForFunction(() => /hersteld/.test(document.querySelector('#st2').textContent));
assert.match(await txt('#repSpecs [data-spec]'), /^Compleet$/); ok('specificatie komt terug na herladen');

// 7. conflict
await page.evaluate(() => { window.__fake.conflictOnce = true; });
await page.locator('#profileForm summary', { hasText: /^Zaak$/ }).click();
await page.fill('#f_cbm', 'CBM-123');
await page.waitForSelector('#conflict:not([hidden])');
assert.match(await txt('#saveChip'), /Conflict/);
await page.click('#btnConflictMine');
await page.waitForFunction(() => /Opgeslagen/.test(document.querySelector('#saveChip').textContent) && window.__fake.saves.dossier >= 1);
assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('fake-db')))).dossiers[0].profiel.cbm, 'CBM-123'); ok('conflict: eigen versie bewaren werkt');
// mislukte opslag, daarna opnieuw proberen
await page.evaluate(() => { window.__fake.failSaves = 1; });
await page.fill('#f_cbm', 'CBM-456');
await page.waitForFunction(() => /Niet opgeslagen/.test(document.querySelector('#saveChip').textContent));
await page.click('#saveChip');
await page.waitForFunction(() => /^Opgeslagen/.test(document.querySelector('#saveChip').textContent));
assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('fake-db')))).dossiers[0].profiel.cbm, 'CBM-456'); ok('mislukte opslag toont fout en kan opnieuw');

// 8. toegang beheren
await page.click('#btnAccess');
await page.waitForSelector('#dlgAccess[open] form input[type=email]');
await page.fill('#dlgAccess form input[type=email]', 'Bram@Example.nl');
await page.getByRole('button', { name: 'Toevoegen' }).click();
await page.waitForFunction(() => /nog geen bevestigd account/.test(document.querySelector('#dlgAccessBody').textContent));
assert.match(await txt('#dlgAccessBody'), /Uitgenodigd, nog niet aangemeld/); ok('uitnodiging voor nieuw adres');
await page.getByRole('button', { name: 'Sluiten' }).click();

// 9. tweede gebruiker (lezer) logt in en wordt via de uitnodiging gekoppeld
await page.evaluate(() => { const db = JSON.parse(localStorage.getItem('fake-db')); db.uitn[0].rol = 'lezer'; db.users.push({ id: 'ub', email: 'bram@example.nl', pw: 'bram-lang-wachtwoord', ok: true }); localStorage.setItem('fake-db', JSON.stringify(db)); });
await page.click('#btnOut');
await page.waitForSelector('#authBox');
await page.fill('#email', 'bram@example.nl'); await page.fill('#pw', 'bram-lang-wachtwoord'); await page.click('#authGo');
await page.waitForSelector('#workspace:not([hidden])');
assert.equal(await txt('#heroRole'), 'Lezer'); assert.ok(await visible('#roNote'));
assert.ok(await page.isDisabled('#f_naam') && await page.isDisabled('#btnImport')); ok('uitnodiging wordt bij inloggen gekoppeld; lezer krijgt een alleen-lezen scherm');
await page.setInputFiles('#fileCsv', fix('voorbeeld-2026.csv'));
await page.waitForFunction(() => /Verslagjaar/.test(document.querySelector('#st2').textContent));
const r2 = page.locator('#cps tbody tr').first();
if (await r2.count()) await r2.locator('select').last().selectOption({ index: 3 });
await page.waitForTimeout(1500);
assert.deepEqual(await page.evaluate(() => window.__fake.log), []); ok('lezer schrijft niets weg');
await page.click('#btnAccess'); await page.waitForSelector('#dlgAccess[open] table');
assert.ok(!(await page.locator('#dlgAccess form').count())); assert.match(await txt('#dlgAccessBody'), /Alleen een eigenaar/); ok('lezer ziet de ledenlijst maar kan niemand toevoegen');
await page.getByRole('button', { name: 'Sluiten' }).click();

// 10. voorbeeldknop bewaart niets
await page.click('#btnSample'); await page.waitForTimeout(400);
assert.match(await txt('#st2'), /niets wordt bewaard/); ok('voorbeeld bewaart niets');

// 11. mobiel: geen horizontale scroll
await page.setViewportSize({ width: 390, height: 800 });
await page.waitForTimeout(200);
const sw = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
assert.ok(sw[0] <= sw[1], 'horizontale scroll in app: ' + sw); ok('mobiel (390px): geen horizontale scroll in de app');
await page.click('#btnOut'); await page.waitForSelector('#authBox');
const sw2 = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
assert.ok(sw2[0] <= sw2[1]); ok('mobiel: geen horizontale scroll op het inlogscherm');

assert.deepEqual(problems, [], 'fouten in de console of CSP-schendingen: ' + problems.join(' | '));
ok('geen scriptfouten of CSP-schendingen');
await browser.close(); server.close();
console.log('\n' + n + ' controles geslaagd');
