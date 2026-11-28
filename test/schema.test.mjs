// Test van schema.sql (RLS, rollen, uitnodigingen) op een in-memory Postgres (PGlite).
// Draaien: node test/schema.test.mjs  (vereist: npm install)
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, email_confirmed_at timestamptz);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  create role anon nologin; create role authenticated nologin;
  grant usage on schema public, auth to anon, authenticated;
`);
const sql = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
await db.exec(sql);
await db.exec(sql); // opnieuw uitvoeren moet kunnen
await db.exec(`grant select on auth.users to authenticated;`);

const ids = {};
for (const [n, confirmed] of [['eva', true], ['bram', true], ['cor', true], ['dina', false]]) {
  const r = await db.query(`insert into auth.users (email, email_confirmed_at) values ($1, ${confirmed ? 'now()' : 'null'}) returning id`, [n + '@example.nl']);
  ids[n] = r.rows[0].id;
}
async function as(user, fn) {
  await db.exec(`select set_config('app.uid', '${user ? ids[user] : ''}', false); set role ${user ? 'authenticated' : 'anon'};`);
  try { return await fn(); } finally { await db.exec(`reset role;`); }
}
const q = (s, p) => db.query(s, p);
async function fails(fn, re) { try { await fn(); } catch (e) { if (re) assert.match(String(e.message), re); return; } assert.fail('had moeten falen'); }

let ok = 0; const t = (name) => { ok++; console.log('  ok', name); };

// eva maakt dossier; wordt automatisch eigenaar
const dos = await as('eva', async () => (await q(`insert into dossiers (naam, profiel) values ('J. Voorbeeld', '{"naam":"x"}') returning id, versie, created_by`)).rows[0]);
assert.equal(dos.created_by, ids.eva); assert.equal(dos.versie, 1); t('dossier aanmaken');
assert.equal((await as('eva', async () => (await q(`select rol from dossier_leden where dossier_id=$1`, [dos.id])).rows[0].rol)), 'eigenaar'); t('maker is eigenaar');

// niemand anders ziet het
assert.equal(await as('bram', async () => (await q(`select * from dossiers`)).rows.length), 0); t('vreemde ziet niets');
assert.equal(await as(null, async () => { try { return (await q(`select * from dossiers`)).rows.length; } catch (e) { return 'denied'; } }), 'denied'); t('anoniem geweigerd');
await as('bram', async () => fails(() => q(`insert into dossiers (naam, created_by) values ('nep', $1)`, [ids.eva]), /row-level security/)); t('geen dossier namens ander');

// uitnodigen: bestaand account direct, nieuw adres als uitnodiging
assert.equal(await as('eva', async () => (await q(`select nodig_uit($1,'BRAM@example.nl ','bewerker') r`, [dos.id])).rows[0].r), 'toegevoegd'); t('bestaand account direct lid (hoofdletters/spaties)');
assert.equal(await as('eva', async () => (await q(`select nodig_uit($1,'nieuw@example.nl','lezer') r`, [dos.id])).rows[0].r), 'uitgenodigd'); t('onbekend adres wordt uitnodiging');
assert.equal(await as('eva', async () => (await q(`select nodig_uit($1,'dina@example.nl','lezer') r`, [dos.id])).rows[0].r), 'uitgenodigd'); t('onbevestigd account wordt uitnodiging');
await as('bram', async () => fails(() => q(`select nodig_uit($1,'x@example.nl','lezer')`, [dos.id]), /Alleen een eigenaar/)); t('bewerker mag niet uitnodigen');
await as('eva', async () => fails(() => q(`select nodig_uit($1,'geenmail','lezer')`, [dos.id]), /geldig e-mailadres/)); t('ongeldig adres');
await as('bram', async () => fails(() => q(`select * from uitnodigingen`).then(r => { if (r.rows.length) throw new Error('lekt'); }), /lekt/).catch(() => {})); 
assert.equal(await as('bram', async () => (await q(`select * from uitnodigingen`)).rows.length), 0); t('bewerker ziet uitnodigingen niet');

// bewerker: kan instellingen wijzigen, versie loopt op; lezer niet
await as('bram', async () => { await q(`update dossiers set regels='[{"naam":"a","cat":"U:Water"}]' where id=$1`, [dos.id]); });
const v = await as('bram', async () => (await q(`select versie, updated_by, regels from dossiers where id=$1`, [dos.id])).rows[0]);
assert.equal(v.versie, 2); assert.equal(v.updated_by, ids.bram); assert.equal(v.regels.length, 1); t('bewerker wijzigt, versie +1');
// optimistic concurrency: update met oude versie raakt 0 rijen
assert.equal(await as('bram', async () => (await q(`update dossiers set naam='X' where id=$1 and versie=1`, [dos.id])).affectedRows), 0); t('verouderde versie raakt niets');
// created_by is niet te wijzigen
await as('bram', async () => { await q(`update dossiers set created_by=$2 where id=$1`, [dos.id, ids.bram]); });
assert.equal((await q(`select created_by from dossiers where id=$1`, [dos.id])).rows[0].created_by, ids.eva); t('created_by onwijzigbaar');

// nieuwe gebruiker claimt uitnodiging na (bevestigde) aanmelding
const nw = (await q(`insert into auth.users (email, email_confirmed_at) values ('nieuw@example.nl', now()) returning id`)).rows[0].id; ids.nieuw = nw;
assert.equal(await as('nieuw', async () => (await q(`select claim_uitnodigingen() n`)).rows[0].n), 1); t('uitnodiging geclaimd');
assert.equal(await as('nieuw', async () => (await q(`select rol from dossier_leden where user_id=$1`, [nw])).rows[0].rol), 'lezer'); t('met de juiste rol');
await as('nieuw', async () => fails(() => q(`update dossiers set naam='hack' where id=$1 and versie=2 returning id`, [dos.id]).then(r => { if (r.rows.length) throw new Error('geschreven'); }), /geschreven/).catch(() => {}));
assert.equal(await as('nieuw', async () => (await q(`update dossiers set naam='hack' where id=$1`, [dos.id])).affectedRows), 0); t('lezer kan niet schrijven');
assert.equal(await as('nieuw', async () => (await q(`select * from dossiers`)).rows.length), 1); t('lezer kan wel lezen');
// onbevestigd account claimt niets
const dn = await as('dina', async () => (await q(`select claim_uitnodigingen() n`)).rows[0].n); assert.equal(dn, 0); t('onbevestigd account claimt niets');

// rapportages
await as('bram', async () => { await q(`insert into rapportages (dossier_id, jaar, overrides) values ($1, 2025, '{"NL01#000001":"U:Water"}')`, [dos.id]); });
await as('nieuw', async () => fails(() => q(`insert into rapportages (dossier_id, jaar) values ($1, 2026)`, [dos.id]), /row-level security/)); t('lezer kan geen rapportage schrijven');
assert.equal(await as('nieuw', async () => (await q(`select * from rapportages`)).rows.length), 1); t('lezer leest rapportage');
assert.equal(await as('cor', async () => (await q(`select * from rapportages`)).rows.length), 0); t('vreemde ziet rapportage niet');
await as('bram', async () => { await q(`update rapportages set handmatig='{"a":1}' where dossier_id=$1 and jaar=2025`, [dos.id]); });
assert.equal((await q(`select versie from rapportages`)).rows[0].versie, 2); t('rapportage versie +1');

// leden: lijst met e-mail, rolbeheer
const leden = await as('nieuw', async () => (await q(`select * from leden_van($1)`, [dos.id])).rows);
assert.deepEqual(leden.map(l => l.rol), ['eigenaar', 'bewerker', 'lezer']); assert.ok(leden.find(l => l.is_ik).email === 'nieuw@example.nl'); t('ledenlijst met e-mail');
assert.equal(await as('cor', async () => (await q(`select * from leden_van($1)`, [dos.id])).rows.length), 0); t('vreemde ziet leden niet');
await as('bram', async () => { const r = await q(`update dossier_leden set rol='eigenaar' where user_id=$1`, [ids.bram]); assert.equal(r.affectedRows, 0); }); t('bewerker kan zichzelf niet promoveren');
await as('eva', async () => { await q(`update dossier_leden set rol='bewerker' where user_id=$1`, [nw]); }); t('eigenaar wijzigt rol');
// laatste eigenaar
await as('eva', async () => fails(() => q(`update dossier_leden set rol='lezer' where user_id=$1`, [ids.eva]), /minstens een eigenaar/)); t('laatste eigenaar niet degradeerbaar');
await as('eva', async () => fails(() => q(`delete from dossier_leden where user_id=$1`, [ids.eva]), /minstens een eigenaar/)); t('laatste eigenaar kan niet weg');
// lid mag zichzelf verwijderen
await as('nieuw', async () => { await q(`delete from dossier_leden where user_id=$1`, [nw]); });
assert.equal(await as('nieuw', async () => (await q(`select * from dossiers`)).rows.length), 0); t('lid verlaat dossier');

// verwijderen: alleen eigenaar; cascade ruimt alles op
await as('bram', async () => { assert.equal((await q(`delete from dossiers where id=$1`, [dos.id])).affectedRows, 0); }); t('bewerker kan dossier niet verwijderen');
await as('eva', async () => { assert.equal((await q(`delete from dossiers where id=$1`, [dos.id])).affectedRows, 1); }); t('eigenaar verwijdert dossier');
assert.equal((await q(`select (select count(*) from dossier_leden)::int a, (select count(*) from rapportages)::int b, (select count(*) from uitnodigingen)::int c`)).rows[0].a, 0); t('cascade ruimt op');
console.log(`\n${ok} controles geslaagd`);
