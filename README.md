# R&V Bewind

Maakt de jaarlijkse *rekening en verantwoording* voor de rechtbank uit een Rabobank CSV-export.
Met login, meerdere dossiers (personen onder bewind) en meerdere gebruikers per dossier.

**Privacy-opzet:** bankafschriften en transacties worden alleen in de browser verwerkt en nooit opgeslagen.
In Supabase staan alleen de zaakgegevens, de indelingsregels (tegenpartij → categorie), de rekeningomschrijvingen
en per jaar de handmatige keuzes (transactie-id → categorie, handmatige saldi).

## Onderdelen

| Map | Inhoud |
|---|---|
| `src/` | De site (statisch, geen framework): `index.html`, `app.js`, `api.js` (Supabase), `core.js` (rekenregels, Word/Excel) |
| `supabase/schema.sql` | Tabellen, rollen en toegangsregels (Row Level Security) |
| `scripts/build.mjs` | Kopieert `src/` naar `dist/` en schrijft `config.js` uit omgevingsvariabelen |
| `test/` | Rekentest, schema-test (Postgres in-memory) en browsertest |

## Opzetten

1. **Supabase** (kies een EU-regio, bijvoorbeeld Frankfurt)
   - Project aanmaken.
   - *SQL Editor* → plak `supabase/schema.sql` → *Run*.
   - *Authentication → Providers → Email*: laat **Confirm email** aan. De uitnodigingen werken alleen met bevestigde adressen.
   - *Authentication → URL Configuration*: zet **Site URL** op de Netlify-URL en voeg die ook toe aan *Redirect URLs*.
   - *Authentication → Password*: minimale lengte 10 en *leaked password protection* aan, als je plan dat toestaat.
   - *Project Settings → API*: noteer de **Project URL** en de **anon / publishable key**. Gebruik nooit de `service_role` of `secret` key.
2. **Netlify**: nieuwe site uit deze GitHub-repository. Build en publish staan in `netlify.toml`.
   Zet bij *Site configuration → Environment variables*:
   - `SUPABASE_URL` = de Project URL
   - `SUPABASE_ANON_KEY` = de anon/publishable key
   De build stopt met een duidelijke melding als een geheime sleutel is ingevuld.
3. Deploy, open de site, maak een account, bevestig je e-mail en maak je eerste dossier. Importeer daarbij het instellingenbestand (`.json`) van eerder gebruik.

## Specificatieplicht boven € 2.000

Komt een categorie in het rapport in totaal boven € 2.000,00 uit (exact € 2.000,00 telt niet), dan eist de app een specificatie van de uitgaven en de bijbehorende bonnen/facturen. Bij zo'n categorie in stap 4 vul je een toelichting in en een lijst van de bijgevoegde bonnen en facturen. Zolang een van beide ontbreekt staat er een rode melding en is het rapport niet compleet. De ingevulde teksten worden per dossier en jaar bewaard in `rapportages.specificaties`. De bonnen zelf worden niet geüpload; het Word-verslag bevat een sectie met de transacties, de toelichting en de bonnenlijst, zodat je de stukken zelf kunt bijvoegen. Bestaande databases krijgen de kolom met `alter table public.rapportages add column if not exists specificaties jsonb not null default '{}'::jsonb;` (staat ook in `supabase/schema.sql`).

## Rollen

| Rol | Mag |
|---|---|
| Eigenaar | alles, ook mensen toevoegen en het dossier verwijderen |
| Bewerker | instellingen en indelingen wijzigen |
| Lezer | kijken en rapporten maken; wijzigingen worden niet bewaard |

Accounts worden niet zelf aangemaakt (aanmelden staat uit in Supabase). De beheerder maakt of nodigt ze uit in Supabase (*Authentication → Users → Add user / Invite user*).
Een eigenaar geeft daarna in de app toegang tot een dossier met het e-mailadres. Heeft die persoon al een bevestigd account, dan is de toegang direct actief; anders gaat ze in bij de eerste keer inloggen. Zonder toegang ziet een account niets.
Een dossier houdt altijd minstens één eigenaar. Twee mensen die tegelijk wijzigen overschrijven elkaar niet: de app meldt een conflict.

## Lokaal draaien en testen

```
npm install
SUPABASE_URL=https://xxxx.supabase.co SUPABASE_ANON_KEY=... npm run build   # dist/ bekijken met een statische server
npm test            # rekentest + schema-test
npx playwright install chromium && npm run test:e2e   # browsertest met nagemaakte Supabase-laag
```

## Let op

- Zet de repository op **privé**; hij bevat geen persoonsgegevens, maar er is ook geen reden hem openbaar te hebben. `.gitignore` houdt CSV's en instellingenbestanden buiten Git.
- Het instellingenbestand (`.json`) bevat zaakgegevens. Bewaar het als back-up op een veilige plek.
- `src/vendor/supabase.js` is `@supabase/supabase-js` 2.119.2 (MIT), lokaal meegeleverd zodat de site geen scripts van derden laadt.
