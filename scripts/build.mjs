// Bouwt de site: kopieert src/ naar dist/ en schrijft dist/config.js uit de Netlify-omgevingsvariabelen.
// Geheimen horen hier niet in: alleen de publieke project-URL en de publieke (anon/publishable) sleutel.
import { cpSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, 'src'), dist, { recursive: true });

const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const key = (process.env.SUPABASE_ANON_KEY || '').trim();
const production = process.env.CONTEXT === 'production';

function stop(msg) { console.error('\nBouwen gestopt: ' + msg + '\n'); process.exit(1); }
function jwtRole(k) { try { return JSON.parse(Buffer.from(k.split('.')[1], 'base64url').toString('utf8')).role; } catch { return null; } }

if (!url || !key) {
  const msg = 'SUPABASE_URL en/of SUPABASE_ANON_KEY ontbreken (Netlify: Site configuration > Environment variables).';
  if (production) stop(msg);
  console.warn('\nWaarschuwing: ' + msg + ' De site toont dan een melding "Nog niet ingesteld".\n');
}
if (url && !/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$/i.test(url)) stop('SUPABASE_URL ziet er niet uit als https://<project>.supabase.co');
if (key) {
  if (key.startsWith('sb_secret_') || jwtRole(key) === 'service_role') stop('Dit is een GEHEIME sleutel (service_role / secret). Gebruik alleen de anon- of publishable-sleutel; die is bedoeld om in de browser te staan.');
  if (!(key.startsWith('sb_publishable_') || jwtRole(key) === 'anon')) stop('SUPABASE_ANON_KEY is niet herkend als anon- of publishable-sleutel.');
}
writeFileSync(join(dist, 'config.js'), 'window.RV_CONFIG = ' + JSON.stringify({ url, key }) + ';\n');
console.log('dist/ gebouwd' + (url ? ' voor ' + url : ' zonder Supabase-configuratie'));
