/* app.js: schermen, inloggen, dossiers, opslaan. De rekenregels staan in core.js, het contact met Supabase in api.js. */
(function () {
'use strict';
const api = window.RV_API;
const $ = (s, r) => (r || document).querySelector(s);
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const k in props) {
    const v = props[k]; if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e) e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  kids.flat(9).forEach(c => { if (c == null || c === false) return; e.append(c.nodeType ? c : document.createTextNode(String(c))); });
  return e;
}
const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const dmy = iso => { try { return new Date(iso).toLocaleDateString('nl-NL'); } catch (e) { return ''; } };

/* ---------- vaste invulvelden van het verslag ---------- */
const DEFAULTS = {
  naam: '', geboortedatum: '', zaak: '', soortMaatregel: 'Bewind', grond: 'Lichamelijke of geestelijke toestand', economischeEenheid: 'n.v.t.', zaakkenmerk: '', cbm: '',
  inStaatRV: 'Nee', inStaatBeschikking: 'Nee', behandelstatus: 'In behandeling genomen',
  datumIngediend: '', datumLaatstIngediend: '', ingediendDoor: '', vorigVerslag: 'Rekening en verantwoording', toelichtingVerslag: 'n.v.t.',
  pgbHeeft: 'Nee', pgbBeheerder: 'Bewindvoerder/Curator', pgbIban: 'SVB', pgbBedrag: '', pgbBeschikking: '',
  interneOmschrijving: 'Interne overboeking', schuldenBegin: '€ 0,00', schuldenEind: '€ 0,00', nalatenschap: 'Nee',
  toelichtingVakantie: '', toelichtingAfwijking: '', bijlagen: '',
  begrijpt: 'Nee', oordeel: 'Nee', besproken: 'Ja', besprokenWijze: 'Bij betrokkene thuis', datumBesproken: '',
  ondertekend: 'Ja, een afschrift is opgeslagen in het dossier van de uitvoerder.', medeUitvoerder: 'Ja', controleMede: 'Ja',
};
const YN = ['Ja', 'Nee'];
const GROUPS = [
  ['Betrokkene', [['naam', 'Naam'], ['geboortedatum', 'Geboortedatum']]],
  ['Zaak', [['zaak', 'Zaak'], ['soortMaatregel', 'Soort maatregel'], ['grond', 'Grond'], ['economischeEenheid', 'Economische eenheid'], ['zaakkenmerk', 'Zaakkenmerk'], ['cbm', 'CBM-nummer'], ['inStaatRV', 'In staat om R&V op te nemen', YN], ['inStaatBeschikking', 'In staat tot beschikkingshandeling', YN], ['behandelstatus', 'Behandelstatus']]],
  ['Verslag', [['ingediendDoor', 'Ingediend door'], ['datumIngediend', 'Datum ingediend'], ['datumLaatstIngediend', 'Datum laatst ingediend'], ['vorigVerslag', 'Vorig verslag'], ['toelichtingVerslag', 'Toelichting']]],
  ['Persoonsgebonden budget', [['pgbHeeft', 'Heeft de betrokkene een PGB?', YN], ['pgbBeheerder', 'Wie beheert het PGB?'], ['pgbIban', 'Op welk IBAN is het PGB ontvangen?'], ['pgbBedrag', 'Ontvangen bedrag aan PGB-gelden'], ['pgbBeschikking', 'Verleningsbeschikking PGB', 'wide']]],
  ['Rekeningen en schulden', [['interneOmschrijving', 'Omschrijving interne overboeking'], ['schuldenBegin', 'Schulden op begindatum'], ['schuldenEind', 'Schulden op einddatum'], ['nalatenschap', 'Recht op onverdeelde nalatenschap?', YN]]],
  ['Toelichting en bijlagen', [['toelichtingVakantie', 'Toelichting op Vakantie/uitjes', 'area'], ['toelichtingAfwijking', 'Toelichting afwijking (alleen nodig bij afwijking)', 'area'], ['bijlagen', 'Overige documenten (een per regel)', 'area']]],
  ['Ondertekening', [['begrijpt', 'Betrokkene kan het verslag begrijpen', YN], ['oordeel', 'Is betrokkene daartoe in staat volgens u?', YN], ['besproken', 'Verslag besproken met betrokkene', YN], ['besprokenWijze', 'Op welke manier besproken'], ['datumBesproken', 'Datum besproken'], ['ondertekend', 'Heeft de betrokkene ondertekend?', 'wide'], ['medeUitvoerder', 'Mede-uitvoerder aanwezig', YN], ['controleMede', 'Inhoud gecontroleerd door mede-uitvoerder', YN]]],
];
const ROLLEN = [['eigenaar', 'Eigenaar'], ['bewerker', 'Bewerker'], ['lezer', 'Lezer']];
const ROL_TXT = { eigenaar: 'kan alles, ook mensen uitnodigen en het dossier verwijderen', bewerker: 'kan instellingen en indelingen wijzigen', lezer: 'kan alleen kijken en rapporten maken; wijzigingen worden niet bewaard' };

/* ---------- toestand ---------- */
const LAST = 'rv-laatste-dossier';
const S = {
  user: null, dossiers: [], d: null, recovery: false, conflict: false,
  profile: { ...DEFAULTS }, rules: [], labels: {},
  rows: [], names: [], dups: 0, accounts: [], period: null, overrides: {}, manual: {}, specs: {}, filter: 'todo', q: '', open: new Set(), txs: [], cps: [], model: null, sample: false,
  rap: { jaar: null, versie: null, ready: false }, jaren: [],
};
const canEdit = () => !!S.d && (S.d.rol === 'eigenaar' || S.d.rol === 'bewerker');

function parseSettings(j, strict) {
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('Dit is geen instellingenbestand.');
  if (strict && j.formaat !== 'rv-instellingen') throw new Error('Dit bestand is geen R&V-instellingenbestand.');
  const rules = Array.isArray(j.regels) ? j.regels : [];
  const ok = rules.filter(r => r && typeof r.naam === 'string' && CAT_BY_KEY[r.cat]).map(r => ({ naam: r.naam, cat: r.cat, ...(r.bevat ? { bevat: String(r.bevat) } : {}) }));
  const rek = (j.rekeningen && typeof j.rekeningen === 'object' && !Array.isArray(j.rekeningen)) ? { ...j.rekeningen } : {};
  const prof = { ...DEFAULTS };
  if (j.profiel && typeof j.profiel === 'object') for (const k in j.profiel) if (typeof j.profiel[k] === 'string') prof[k] = j.profiel[k];
  return { profiel: prof, regels: ok, rekeningen: rek, dropped: rules.length - ok.length };
}
function useSettings(p) { S.profile = p.profiel; S.rules = p.regels; S.labels = p.rekeningen; }

/* ---------- schermen ---------- */
function show(view) { ['boot', 'authView', 'appView'].forEach(id => { $('#' + id).hidden = id !== view; }); }
function say(id, msg, cls) { const el = $('#' + id) || $('#st1'); el.textContent = msg; el.className = 'status' + (cls ? ' ' + cls : ''); }
function saveFile(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000); return true;
}
const yearify = (p, y) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === 'string' ? v.replace(/\{jaar\}/g, y) : v]));

/* ---------- inloggen ---------- */
let authTab = 'in';
function renderAuth(msg, cls) {
  const box = clear($('#authBox'));
  if (S.recovery) {
    const p1 = h('input', { type: 'password', autocomplete: 'new-password', required: true, minLength: 10, id: 'np1' });
    const p2 = h('input', { type: 'password', autocomplete: 'new-password', required: true, minLength: 10, id: 'np2' });
    box.append(h('h2', { text: 'Nieuw wachtwoord kiezen' }), h('p', { class: 'lead', text: 'Kies een wachtwoord van minstens 10 tekens.' }),
      h('form', { class: 'form', onsubmit: async e => {
        e.preventDefault();
        if (p1.value !== p2.value) return authSay('De twee wachtwoorden zijn niet gelijk.', 'err');
        try { await api.setPassword(p1.value); S.recovery = false; const u = await api.session(); await enterApp(u); } catch (err) { authSay(err.message, 'err'); }
      } }, h('label', null, 'Nieuw wachtwoord', p1), h('label', null, 'Herhaal wachtwoord', p2), h('button', { class: 'btn primary', type: 'submit', text: 'Wachtwoord opslaan' })),
      h('p', { class: 'status', id: 'authMsg', role: 'status' }));
    return;
  }
  const email = h('input', { type: 'email', id: 'email', autocomplete: 'username', required: true, placeholder: 'naam@voorbeeld.nl' });
  const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true });
  const tab = (id, label) => h('button', { type: 'button', role: 'tab', 'aria-selected': authTab === id ? 'true' : 'false', onclick: () => { authTab = id; renderAuth(); } }, label);
  const go = { in: 'Inloggen', vergeten: 'Mail sturen' }[authTab];
  box.append(...[
    h('div', { class: 'tabs', role: 'tablist' }, tab('in', 'Inloggen'), tab('vergeten', 'Wachtwoord kwijt of eerste keer')),
    h('form', { class: 'form', onsubmit: onAuthSubmit },
      h('label', null, 'E-mailadres', email),
      authTab === 'vergeten' ? null : h('label', null, 'Wachtwoord', pw),
      h('button', { class: 'btn primary', type: 'submit', id: 'authGo', text: go })),
    h('p', { class: 'status', id: 'authMsg', role: 'status' }),
    authTab === 'vergeten' ? h('p', { class: 'note', text: 'Heb je een uitnodiging gekregen of ben je je wachtwoord vergeten? Vul je e-mailadres in; je krijgt een mail met een link om een wachtwoord te kiezen. Een account aanmaken kan alleen op uitnodiging.' }) : null
  ].filter(Boolean));
  if (msg) authSay(msg, cls);
}
function authSay(msg, cls) { const el = $('#authMsg'); if (el) { el.textContent = msg; el.className = 'status' + (cls ? ' ' + cls : ''); } }
async function onAuthSubmit(e) {
  e.preventDefault();
  const email = $('#email').value.trim(), pw = $('#pw') ? $('#pw').value : '';
  const btn = $('#authGo'); btn.disabled = true; authSay('Even geduld…');
  try {
    if (authTab === 'in') { await api.signIn(email, pw); const u = await api.session(); await enterApp(u); }
    else { await api.resetPassword(email); authSay('Als dit adres bij ons bekend is, is er een mail verstuurd met een link om een nieuw wachtwoord te kiezen.', 'ok'); }
  } catch (err) { authSay(err.message, 'err'); } finally { const b = $('#authGo'); if (b) b.disabled = false; }
}

/* ---------- binnenkomen en dossier kiezen ---------- */
async function enterApp(user) {
  if (!user) { show('authView'); renderAuth(); return; }
  S.user = user;
  try { await api.claim(); } catch (e) { /* uitnodigingen koppelen is een extra; inloggen gaat door */ }
  await loadDossiers();
}
async function loadDossiers(keepId) {
  try { S.dossiers = await api.dossiers(S.user.id); } catch (e) { S.dossiers = []; show('appView'); renderTop(); renderWorkspace(); say('st1', 'Dossiers laden mislukt: ' + e.message, 'err'); return; }
  let id = keepId; try { id = id || localStorage.getItem(LAST); } catch (e) { /* geen opslag */ }
  if (!S.dossiers.some(d => d.id === id)) id = S.dossiers[0] && S.dossiers[0].id;
  show('appView');
  if (id) await openDossier(id); else { S.d = null; resetCsv(); renderTop(); renderWorkspace(); }
}
async function openDossier(id) {
  await flushAll();
  try {
    const d = await api.dossier(id, S.user.id);
    S.d = d; S.conflict = false; useSettings(parseSettings({ profiel: d.profiel, regels: d.regels, rekeningen: d.rekeningen }, false));
    try { localStorage.setItem(LAST, id); } catch (e) { /* geen opslag */ }
  } catch (e) { S.d = null; renderTop(); renderWorkspace(); say('st1', 'Dossier openen mislukt: ' + e.message, 'err'); return; }
  resetCsv(); setSave(canEdit() ? 'ok' : 'ro', canEdit() ? 'Opgeslagen' : 'Alleen lezen');
  renderTop(); renderWorkspace(); renderProfile(); renderAll(); settingsMsg(); refreshJaren();
}
function resetCsv() {
  S.rows = []; S.names = []; S.dups = 0; S.accounts = []; S.period = null; S.overrides = {}; S.manual = {}; S.specs = {}; S.txs = []; S.cps = []; S.model = null; S.sample = false;
  S.open = new Set(); S.filter = 'todo'; S.q = ''; S.rap = { jaar: null, versie: null, ready: false };
}

function renderTop() {
  const sel = clear($('#dossierSel'));
  if (!S.dossiers.length) sel.append(h('option', { value: '', text: 'Geen dossiers' }));
  S.dossiers.forEach(d => sel.append(h('option', { value: d.id, text: d.naam })));
  sel.value = S.d ? S.d.id : ''; sel.disabled = !S.dossiers.length;
  $('#who').textContent = S.user ? S.user.email : ''; $('#who').title = S.user ? S.user.email : '';
  $('#btnAccess').hidden = !S.d;
  $('#saveChip').hidden = !S.d;
}
function renderWorkspace() {
  const has = !!S.d;
  $('#workspace').hidden = !has; $('#emptyState').hidden = has;
  if (has) {
    $('#heroName').textContent = S.d.naam;
    $('#heroRole').textContent = ROLE_LABEL(S.d.rol);
    $('#roNote').hidden = canEdit();
    $('#btnImport').disabled = !canEdit();
    $('#conflict').hidden = !S.conflict;
  } else {
    $('#mailHint').textContent = S.user ? S.user.email : '';
  }
}
const ROLE_LABEL = r => (ROLLEN.find(x => x[0] === r) || [0, r])[1];

/* ---------- opslaan: dossier (instellingen en regels) ---------- */
let dTimer = 0, dDirty = false, dBusy = false;
function setSave(cls, text) { const c = $('#saveChip'); c.className = 'save ' + cls; c.textContent = text; c.disabled = cls !== 'err'; }
function persist() {
  if (!S.d || !canEdit()) return;
  dDirty = true;
  if (S.conflict) return;
  setSave('busy', 'Opslaan…'); clearTimeout(dTimer); dTimer = setTimeout(flushDossier, 900);
}
async function flushDossier() {
  clearTimeout(dTimer);
  if (!dDirty || !S.d || S.conflict || !canEdit()) return;
  if (dBusy) { dTimer = setTimeout(flushDossier, 300); return; }
  dBusy = true; dDirty = false;
  try {
    const r = await api.saveDossier(S.d.id, S.d.versie, { profiel: S.profile, regels: S.rules, rekeningen: S.labels });
    if (!r) { dDirty = true; S.conflict = true; setSave('err', 'Conflict'); renderWorkspace(); }
    else { S.d.versie = r.versie; if (!dDirty) setSave('ok', 'Opgeslagen'); }
  } catch (e) { dDirty = true; setSave('err', 'Niet opgeslagen. Klik om opnieuw te proberen.'); say('st1', 'Opslaan mislukt: ' + e.message, 'err'); }
  finally { dBusy = false; if (dDirty && !S.conflict && $('#saveChip').className.includes('busy')) dTimer = setTimeout(flushDossier, 900); }
}
async function resolveConflict(keepMine) {
  try {
    const d = await api.dossier(S.d.id, S.user.id);
    if (keepMine) { S.d.versie = d.versie; S.conflict = false; dDirty = true; renderWorkspace(); await flushDossier(); say('st1', 'Jouw wijzigingen zijn bewaard.', 'ok'); }
    else { S.d = d; S.conflict = false; dDirty = false; useSettings(parseSettings({ profiel: d.profiel, regels: d.regels, rekeningen: d.rekeningen }, false)); if (S.rows.length) recompute(); renderTop(); renderWorkspace(); renderProfile(); renderAll(); setSave('ok', 'Opgeslagen'); say('st1', 'De versie van je collega is geladen.', 'ok'); }
  } catch (e) { say('st1', 'Dit lukte niet: ' + e.message, 'err'); }
}

/* ---------- opslaan: indelingen per jaar ---------- */
let rTimer = 0, rBusy = false, rDirty = false;
function persistRap() {
  if (!S.d || !canEdit() || S.sample || !S.period || !S.rap.ready) return;
  rDirty = true; setSave('busy', 'Opslaan…'); clearTimeout(rTimer); rTimer = setTimeout(flushRap, 900);
}
async function flushRap() {
  clearTimeout(rTimer);
  if (!rDirty || !S.d || !S.rap.ready) return;
  if (rBusy) { rTimer = setTimeout(flushRap, 300); return; }
  rBusy = true; rDirty = false;
  try {
    for (let poging = 0; poging < 2; poging++) {
      const r = await api.saveRapportage(S.d.id, S.rap.jaar, S.rap.versie, { overrides: S.overrides, handmatig: S.manual, specificaties: S.specs });
      if (r) { S.rap.versie = r.versie; if (!dDirty && !rDirty) setSave('ok', 'Opgeslagen'); refreshJaren(); break; }
      // iemand anders was ons voor: voeg hun keuzes samen met de onze (de onze gelden) en probeer opnieuw
      const cur = await api.rapportage(S.d.id, S.rap.jaar);
      if (cur) { S.overrides = { ...cur.overrides, ...S.overrides }; S.manual = { ...cur.handmatig, ...S.manual }; S.specs = { ...(cur.specificaties || {}), ...S.specs }; S.rap.versie = cur.versie; } else S.rap.versie = null;
      recompute(); renderAll();
    }
  } catch (e) { rDirty = true; setSave('err', 'Niet opgeslagen. Klik om opnieuw te proberen.'); say('st3', 'Opslaan van de indeling mislukt: ' + e.message, 'err'); }
  finally { rBusy = false; }
}
async function flushAll() { await flushDossier(); await flushRap(); let n = 0; while ((dBusy || rBusy) && n++ < 50) await wait(100); }
async function retrySave() { await flushDossier(); await flushRap(); }
async function refreshJaren() {
  if (!S.d) return; try { S.jaren = await api.jaren(S.d.id); } catch (e) { S.jaren = []; }
  const el = $('#jaren'); if (!el) return;
  el.textContent = S.jaren.length ? 'Bewaarde indelingen: ' + S.jaren.map(j => j.jaar + ' (gewijzigd ' + dmy(j.updated_at) + ')').join(', ') + '.' : 'Nog geen indelingen per jaar bewaard voor dit dossier.';
}

/* ---------- herberekenen ---------- */
function recompute() {
  S.txs = classify(S.rows, S.rules, S.overrides);
  S.cps = counterparties(S.txs, S.rules);
  S.model = S.rows.length ? computeReport(S.txs, S.accounts, { manual: S.manual, labels: S.labels, period: S.period, specs: S.specs }) : null;
}
let tmr = 0;
function later(fn) { clearTimeout(tmr); tmr = setTimeout(fn, 250); }

/* ---------- stap 1: instellingen ---------- */
function renderProfile() {
  const box = clear($('#profileForm'));
  const ro = !canEdit();
  GROUPS.forEach(([title, fields], gi) => {
    const grid = h('div', { class: 'fields' });
    fields.forEach(([k, label, kind]) => {
      const set = e => { S.profile[k] = e.target.value; persist(); later(renderReport); };
      let input;
      if (Array.isArray(kind)) { input = h('select', { id: 'f_' + k, disabled: ro, onchange: set }, kind.map(o => h('option', { value: o, text: o }))); input.value = S.profile[k] || kind[1]; }
      else if (kind === 'area') input = h('textarea', { id: 'f_' + k, disabled: ro, value: S.profile[k] || '', oninput: set });
      else input = h('input', { type: 'text', id: 'f_' + k, disabled: ro, value: S.profile[k] || '', oninput: set });
      grid.append(h('label', { class: (kind === 'area' || kind === 'wide') ? 'wide' : '' }, h('span', { text: label }), input));
    });
    box.append(h('details', { class: 'group', open: gi === 0 }, h('summary', { text: title }), grid));
  });
  box.append(h('p', { class: 'small muted', text: 'Schrijf {jaar} in een tekst. Het wordt in het verslag vervangen door het jaar van de afschriften.' }));
}
function settingsMsg() {
  const n = S.rules.length;
  say('st1', n ? n + ' indelingsregels in dit dossier.' : 'Dit dossier heeft nog geen indelingsregels. Importeer het instellingenbestand van vorig jaar, of deel de tegenpartijen hieronder in.', n ? 'ok' : '');
}
function exportSettings() {
  const data = { formaat: 'rv-instellingen', versie: 1, profiel: S.profile, rekeningen: S.labels, regels: S.rules };
  saveFile('instellingen-' + (S.d ? S.d.naam.replace(/[^\w.-]+/g, '_') : 'dossier') + '.json', new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  say('st1', 'Back-up bewaard als bestand.', 'ok');
}

/* ---------- stap 2: bankafschriften ---------- */
async function loadCsv(files) {
  const lists = [], names = [], errs = [];
  for (const f of files) {
    try { lists.push(readStatement(decodeBytes(await f.arrayBuffer()), f.name)); names.push(f.name); }
    catch (e) { errs.push(e.message); }
  }
  if (!lists.length) { say('st2', errs.join(' ') || 'Geen bestand gelezen.', 'err'); return; }
  await setRows(lists, names, false);
  if (errs.length) say('st2', $('#st2').textContent + ' Niet gelezen: ' + errs.join(' '), 'err');
}
async function setRows(lists, names, sample) {
  await flushRap();
  const c = combineRows(lists);
  S.rows = c.rows; S.dups = c.dups; S.names = names; S.sample = sample;
  S.accounts = analyseAccounts(S.rows); S.period = detectPeriod(S.rows);
  S.overrides = {}; S.manual = {}; S.specs = {}; S.open = new Set(); S.filter = 'todo'; S.q = '';
  S.rap = { jaar: Number(S.period.year), versie: null, ready: false };
  recompute();
  say('st2', (sample ? 'Voorbeeld geladen (verzonnen gegevens, niets wordt bewaard). ' : '') + S.rows.length + ' transacties uit ' + names.length + ' bestand' + (names.length > 1 ? 'en' : '') + ' ingelezen' + (S.dups ? ', ' + S.dups + ' dubbele regels overgeslagen' : '') + '. Verslagjaar ' + S.period.year + '.', 'ok');
  renderAll();
  if (sample) return;
  try {
    const row = await api.rapportage(S.d.id, S.rap.jaar);
    if (row) {
      S.overrides = row.overrides || {}; S.manual = row.handmatig || {}; S.specs = row.specificaties || {}; S.rap.versie = row.versie;
      const n = Object.keys(S.overrides).length + Object.keys(S.manual).length + Object.keys(S.specs).length;
      recompute(); renderAll();
      if (n) say('st2', $('#st2').textContent + ' Eerder bewaarde indeling van ' + S.period.year + ' hersteld (' + n + ' keuzes).', 'ok');
    }
    S.rap.ready = true;
  } catch (e) { say('st2', $('#st2').textContent + ' Bewaarde indeling ophalen mislukt: ' + e.message + ' Wijzigingen worden niet bewaard tot je opnieuw inleest.', 'err'); }
}
const SAMPLE = [
  '"IBAN/BBAN","Volgnr","Datum","Bedrag","Saldo na trn","Tegenrekening IBAN/BBAN","Naam tegenpartij","Omschrijving-1"',
  '"NL00TEST0000000001","000001","2026-01-02","+1500,00","+2500,00","","Voorbeeld Uitkeringsinstantie","Uitkering januari"',
  '"NL00TEST0000000001","000002","2026-01-03","-450,00","+2050,00","","Voorbeeld Zorginstelling","Eigen bijdrage verblijf"',
  '"NL00TEST0000000001","000003","2026-01-06","-15,00","+2035,00","NL00TEST0000000002","Voorbeeld Betrokkene","Zakgeld"',
  '"NL00TEST0000000001","000004","2026-02-02","+1500,00","+3535,00","","Voorbeeld Uitkeringsinstantie","Uitkering februari"',
  '"NL00TEST0000000001","000005","2026-02-05","-120,00","+3415,00","","Voorbeeld Energie","Termijnbedrag"',
  '"NL00TEST0000000002","000001","2026-01-06","+15,00","+215,00","NL00TEST0000000001","Voorbeeld Betrokkene","Zakgeld"',
  '"NL00TEST0000000002","000002","2026-01-08","-23,45","+191,55","","Voorbeeld Supermarkt","Boodschappen"',
  '"NL00TEST0000000002","000003","2026-01-15","-12,30","+179,25","","Voorbeeld Drogist","Pinbetaling"',
].join('\n');

function renderAccounts() {
  const box = clear($('#accounts'));
  if (!S.rows.length) return;
  const tb = h('tbody');
  S.model.accounts.forEach(a => {
    const manual = (val, tag) => (val != null && S.manual[a.iban + '|' + tag] == null) ? eur(val) :
      h('input', { type: 'text', value: S.manual[a.iban + '|' + tag] != null ? num(S.manual[a.iban + '|' + tag]) : '', placeholder: '0,00', 'aria-label': (tag === 'o' ? 'Beginsaldo ' : 'Eindsaldo ') + a.iban, style: 'width:120px;text-align:right',
        onchange: e => { const c = toCents(e.target.value); if (c == null || Number.isNaN(c)) delete S.manual[a.iban + '|' + tag]; else S.manual[a.iban + '|' + tag] = c; persistRap(); recompute(); renderAccounts(); renderReport(); renderNav(); } });
    tb.append(h('tr', null,
      h('td', null, h('input', { type: 'text', value: S.labels[a.iban] || '', placeholder: 'Betaalrekening', 'aria-label': 'Omschrijving ' + a.iban, onchange: e => { S.labels[a.iban] = e.target.value.trim(); persist(); recompute(); renderReport(); } })),
      h('td', { class: 'mono' }, a.iban),
      h('td', { class: 'num' }, String(a.count)),
      h('td', null, nlDate(a.first) + ' t/m ' + nlDate(a.last)),
      h('td', { class: 'num' }, manual(a.opening, 'o')),
      h('td', { class: 'num' }, manual(a.closing, 'c')),
      h('td', null, a.issues.length ? h('span', { class: 'pill warn', title: 'Eerste afwijking op ' + nlDate(a.issues[0].date), text: a.issues.length + ' sprong(en) in saldo' }) : h('span', { class: 'pill ok', text: 'Saldo sluit aan' }))));
  });
  box.append(h('div', { class: 'scroll' }, h('table', null,
    h('thead', null, h('tr', null, ['Omschrijving', 'Rekening', 'Transacties', 'Periode', 'Beginsaldo', 'Eindsaldo', 'Controle'].map((t, i) => h('th', { class: i > 1 && i < 6 && i !== 3 ? 'num' : '', text: t })))), tb)));
}

/* ---------- stap 3: indelen ---------- */
function catOptions(first) {
  const frag = document.createDocumentFragment();
  frag.append(h('option', { value: '', text: first }));
  const grp = (label, type) => frag.append(h('optgroup', { label }, CATS.filter(c => c.type === type).map(c => h('option', { value: c.key, text: c.label }))));
  grp('Inkomsten', 'I'); grp('Uitgaven', 'U'); grp('Overig', 'O');
  return frag;
}
function setRule(cp, cat) {
  S.rules = S.rules.filter(r => !(keyOf(r.naam) === cp.key && !r.bevat));
  if (cat) S.rules.push({ naam: cp.name, cat });
  cp.txs.forEach(t => delete S.overrides[t.id]);
  persist(); persistRap(); recompute(); renderCps(); renderReport(); renderNav();
}
function setOverride(t, cat) {
  if (cat) S.overrides[t.id] = cat; else delete S.overrides[t.id];
  persistRap(); recompute(); renderCps(); renderReport(); renderNav();
}
let armed = 0;
function renderCps() {
  const box = clear($('#cps'));
  if (!S.rows.length) { box.append(h('div', { class: 'empty' }, 'Lees eerst een bankbestand in bij stap 2.')); return; }
  const todo = S.cps.filter(c => c.todo).length;
  const q = S.q.trim().toLowerCase();
  const list = S.cps.filter(c => (S.filter === 'all' || c.todo) && (!q || c.name.toLowerCase().includes(q)));
  const chip = (id, label) => h('button', { class: 'chip', type: 'button', 'aria-pressed': S.filter === id ? 'true' : 'false', onclick: () => { S.filter = id; renderCps(); } }, label);
  const search = h('input', { type: 'text', value: S.q, placeholder: 'Zoek tegenpartij', 'aria-label': 'Zoek tegenpartij', id: 'q', oninput: e => { S.q = e.target.value; const pos = e.target.selectionStart; renderCps(); const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); } });
  box.append(h('div', { class: 'tools' }, h('div', { class: 'chips' }, chip('todo', 'Nog indelen (' + todo + ')'), chip('all', 'Alle tegenpartijen (' + S.cps.length + ')')), search));
  if (todo) {
    const b = h('button', { class: 'btn small', type: 'button', onclick: () => {
      if (!armed) { b.textContent = 'Zeker? Klik nogmaals'; armed = setTimeout(() => { armed = 0; b.textContent = 'Alles wat open staat naar Leefgeld/zakgeld'; }, 4000); return; }
      clearTimeout(armed); armed = 0;
      S.cps.filter(c => c.todo && !c.hasFilterRule).forEach(c => { S.rules = S.rules.filter(r => !(keyOf(r.naam) === c.key && !r.bevat)); S.rules.push({ naam: c.name, cat: 'U:Leefgeld/zakgeld' }); });
      persist(); recompute(); renderCps(); renderReport(); renderNav();
    } }, 'Alles wat open staat naar Leefgeld/zakgeld');
    box.append(h('p', { class: 'small muted', style: 'margin:10px 0 0' }, 'Handig als je de overige pinbetalingen op de leefgeldrekening allemaal als leefgeld wilt boeken. Controleer de lijst eerst.', ' ', b));
  }
  if (!list.length) { box.append(h('div', { class: 'empty' }, todo ? 'Geen resultaten voor deze zoekopdracht.' : 'Alles is ingedeeld. Ga door naar het rapport.')); return; }
  const tb = h('tbody');
  list.slice(0, 400).forEach(c => {
    const det = h('details', { class: 'tx', open: S.open.has(c.key), ontoggle: e => { if (e.target.open) S.open.add(c.key); else S.open.delete(c.key); } },
      h('summary', null, c.name),
      h('div', { class: 'scroll' }, h('table', null, h('tbody', null, c.txs.slice().sort((a, b) => a.date.localeCompare(b.date)).map(t => {
        const sel = h('select', { 'aria-label': 'Categorie voor deze transactie', onchange: e => setOverride(t, e.target.value) }, catOptions('Volgens regel'));
        sel.value = S.overrides[t.id] || '';
        return h('tr', null, h('td', null, nlDate(t.date)), h('td', null, t.desc || ''), h('td', { class: 'num' }, eur(t.amount)), h('td', null, sel));
      })))));
    const common = c.mixed ? '' : (c.cats[0] || '');
    const sel = h('select', { 'aria-label': 'Categorie voor ' + c.name, disabled: c.hasFilterRule, onchange: e => setRule(c, e.target.value) }, catOptions(c.mixed ? 'Gemengd (per transactie)' : 'Kies categorie'));
    sel.value = common;
    tb.append(h('tr', { class: c.todo ? 'todo' : '' },
      h('td', null, det, c.hasFilterRule ? h('div', { class: 'small muted', text: 'Regel met tekstfilter: kies per transactie of pas de regel aan via een instellingenbestand.' }) : null),
      h('td', { class: 'num' }, String(c.txs.length)), h('td', { class: 'num' }, eur(c.total)), h('td', null, sel)));
  });
  box.append(h('div', { class: 'scroll' }, h('table', null,
    h('thead', null, h('tr', null, h('th', { text: 'Tegenpartij' }), h('th', { class: 'num', text: 'Aantal' }), h('th', { class: 'num', text: 'Totaal' }), h('th', { text: 'Categorie' }))), tb)));
  if (list.length > 400) box.append(h('p', { class: 'small muted', text: 'De eerste 400 van ' + list.length + ' staan hier. Gebruik het zoekveld voor de rest.' }));
}

/* ---------- stap 4: rapport ---------- */
function lines(items) {
  const nz = items.filter(x => x.cents);
  if (!nz.length) return h('p', { class: 'muted small', text: 'Geen posten' });
  return h('div', { class: 'scroll', style: 'margin-top:0' }, h('table', null, h('tbody', null, nz.map(x => h('tr', null, h('td', { text: x.label }), h('td', { class: 'num', text: eur(x.cents) }))))));
}
function bannerNode(m) {
  const errs = m.warnings.filter(w => w.lvl === 'err');
  if (!m.warnings.length) return h('div', { class: 'banner ok' }, h('strong', null, 'De cijfers sluiten. '), 'Afwijking ' + eur(0) + '. Je kunt het verslag maken.');
  return h('div', { class: 'banner ' + (errs.length ? 'err' : 'warn') }, h('strong', null, errs.length ? 'Nog niet klaar' : 'Let op'), h('ul', null, m.warnings.map(w => h('li', { text: w.msg }))));
}
const specState = x => x.complete ? 'Compleet' : (!x.hasText && !x.hasDocs ? 'Specificatie en bonnen ontbreken' : !x.hasText ? 'Specificatie ontbreekt' : 'Bonnen/facturen ontbreken');
function specChanged() {
  persistRap();
  S.model = computeReport(S.txs, S.accounts, { manual: S.manual, labels: S.labels, period: S.period, specs: S.specs });
  const m = S.model;
  const hold = $('#repBanner'); if (hold) clear(hold).append(bannerNode(m));
  m.specs.forEach(x => { const pill = document.querySelector('[data-spec="' + CSS.escape(x.key) + '"]'); if (pill) { pill.className = 'pill ' + (x.complete ? 'ok' : 'err'); pill.textContent = specState(x); } });
  renderNav();
}
function specPanel(m) {
  const box = h('div', { id: 'repSpecs' }, h('h3', { text: 'Specificatie bij uitgaven boven ' + eur(SPEC_LIMIT) }),
    h('p', { class: 'small muted', style: 'margin:0 0 8px;max-width:75ch', text: 'Voor elke uitgavencategorie die in totaal boven ' + eur(SPEC_LIMIT) + ' uitkomt, is een specificatie nodig van de uitgaven met de bonnen of facturen. Beschrijf waaraan het geld is besteed en vermeld per bon of factuur de leverancier, de datum en het bedrag (of de bestandsnaam). De bestanden zelf voeg je bij het verslag; ze komen niet in deze app.' }));
  m.specs.forEach(x => {
    const cur = S.specs[x.key] || {};
    const set = k => e => { S.specs[x.key] = { ...(S.specs[x.key] || {}), [k]: e.target.value }; specChanged(); };
    const pill = h('span', { class: 'pill ' + (x.complete ? 'ok' : 'err'), 'data-spec': x.key, text: specState(x) });
    box.append(h('details', { class: 'tx spec', open: true },
      h('summary', null, x.label, ' ', h('span', { class: 'mono', text: eur(x.cents) }), ' ', pill),
      h('div', { class: 'scroll' }, h('table', null, h('thead', null, h('tr', null, ['Datum', 'Naam', 'Omschrijving', 'Bedrag'].map((t, i) => h('th', { class: i === 3 ? 'num' : '', text: t })))),
        h('tbody', null, x.items.map(o => h('tr', null, h('td', { text: nlDate(o.date) }), h('td', { text: o.name }), h('td', { text: o.desc }), h('td', { class: 'num', text: eur(o.cents) })))))),
      h('div', { class: 'fields' },
        h('label', { class: 'wide' }, h('span', { text: 'Specificatie en toelichting' }), h('textarea', { 'aria-label': 'Specificatie en toelichting voor ' + x.label, value: cur.tekst || '', oninput: set('tekst') })),
        h('label', { class: 'wide' }, h('span', { text: 'Bonnen en facturen (een per regel: leverancier, datum, bedrag of bestandsnaam)' }), h('textarea', { 'aria-label': 'Bonnen en facturen voor ' + x.label, value: cur.bijlagen || '', oninput: set('bijlagen') })))));
  });
  return box;
}
function renderReport() {
  const box = clear($('#report'));
  const m = S.model;
  if (!m) { box.append(h('div', { class: 'empty' }, 'Het rapport verschijnt zodra een bankbestand is ingelezen.')); return; }
  box.append(h('div', { id: 'repBanner' }, bannerNode(m)));
  const fig = (l, v, key) => h('div', { class: 'fig' + (key ? ' key' : '') }, h('span', { text: l }), h('strong', { text: v == null ? 'ontbreekt' : eur(v) }));
  box.append(h('div', { class: 'figs' }, fig('Inkomen (A)', m.A, 1), fig('Uitgaven (B)', m.B, 1), fig('Verschil (C)', m.C, 1), fig('Saldo begin (D)', m.D), fig('Saldo eind (E)', m.E), fig('Saldoverschil (F)', m.F), fig('Afwijking (F min C)', m.dev, 1)));
  box.append(h('div', { class: 'cols' }, h('div', null, h('h3', { text: 'Inkomsten' }), lines(m.income)), h('div', null, h('h3', { text: 'Uitgaven' }), lines(m.expense))));
  if (m.overige.length) box.append(h('h3', { text: 'Overige uitgaven' }), h('div', { class: 'scroll', style: 'margin-top:4px' }, h('table', null,
    h('tbody', null, m.overige.map(o => h('tr', null, h('td', { text: nlDate(o.date) }), h('td', { text: o.name }), h('td', { text: o.desc }), h('td', { class: 'num', text: eur(-o.cents) }))),
      h('tr', null, h('td', { colSpan: 3 }, h('strong', { text: 'Totaal overige uitgaven' })), h('td', { class: 'num' }, h('strong', { text: eur(m.overigeTotal) })))))));
  if (m.interne.length) box.append(h('h3', { text: 'Interne overboekingen' }), h('div', { class: 'scroll', style: 'margin-top:4px' }, h('table', null, h('tbody', null, m.interne.map(i => h('tr', null, h('td', { class: 'mono', text: i.van }), h('td', { text: 'naar' }), h('td', { class: 'mono', text: i.naar }), h('td', { class: 'num', text: eur(i.cents) })))))));
  if (m.specs.length) box.append(specPanel(m));
  const y = m.period.year;
  const word = h('button', { class: 'btn primary', type: 'button', onclick: () => { saveFile('Rekening_verantwoording_' + y + '.docx', buildDocx(S.model, yearify(S.profile, y))); say('st4', 'Word-bestand klaar. Controleer de ingevulde gegevens voor je het indient.', 'ok'); } }, 'Word-verslag maken (.docx)');
  const xl = h('button', { class: 'btn', type: 'button', onclick: () => { saveFile(y + '_rekening.xlsx', buildXlsx(m, S.txs)); say('st4', 'Excel-controlebestand klaar.', 'ok'); } }, 'Excel-controlebestand (.xlsx)');
  box.append(h('div', { class: 'row', style: 'margin-top:22px' }, word, xl), h('p', { class: 'status', id: 'st4', role: 'status' }));
  if (S.sample) box.append(h('p', { class: 'small muted', text: 'Dit rapport komt uit het voorbeeld met verzonnen gegevens.' }));
}

/* ---------- nav ---------- */
function renderNav() {
  const nav = clear($('#steps'));
  const done = [S.rules.length > 0, S.rows.length > 0, S.rows.length > 0 && S.model && !S.model.unassigned, !!S.model && !S.model.warnings.length];
  ['Instellingen', 'Afschriften', 'Indelen', 'Rapport'].forEach((t, i) => nav.append(h('button', { type: 'button', 'data-done': done[i] ? '1' : '0', onclick: () => $('#s' + (i + 1)).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }) }, h('b', { text: String(i + 1) }), t)));
}
function renderAll() { renderNav(); renderAccounts(); renderCps(); renderReport(); }

/* ---------- dialoog: nieuw dossier ---------- */
function openNew(first) {
  const dlg = $('#dlgNew'), body = clear($('#dlgNewBody'));
  let file = null;
  const name = h('input', { type: 'text', id: 'newName', placeholder: 'Bijvoorbeeld: J. Voorbeeld', required: true, maxLength: 120 });
  const msg = h('p', { class: 'status', role: 'status' });
  const fl = h('input', { type: 'file', accept: '.json,application/json', onchange: e => { file = e.target.files[0] || null; } });
  body.append(h('form', { class: 'form', onsubmit: async e => {
    e.preventDefault();
    const naam = name.value.trim(); if (!naam) return;
    msg.textContent = 'Aanmaken…'; msg.className = 'status';
    try {
      let inhoud = {};
      if (file) { const p = parseSettings(JSON.parse(await file.text()), true); inhoud = { profiel: p.profiel, regels: p.regels, rekeningen: p.rekeningen }; if (!inhoud.profiel.naam) inhoud.profiel.naam = naam; }
      else inhoud = { profiel: { ...DEFAULTS, naam }, regels: [], rekeningen: {} };
      const d = await api.createDossier(naam, inhoud);
      dlg.close(); await loadDossiers(d.id);
    } catch (err) { msg.textContent = 'Aanmaken mislukt: ' + err.message; msg.className = 'status err'; }
  } },
  h('label', null, 'Naam van het dossier (de persoon onder bewind)', name),
  h('label', null, 'Instellingenbestand importeren (optioneel)', fl),
  h('p', { class: 'note', text: 'Een instellingenbestand (.json) van eerder gebruik bevat de zaakgegevens en je indelingsregels. Je kunt het later ook importeren. Bankafschriften worden nooit meegestuurd of bewaard.' }),
  msg,
  h('div', { class: 'row end' }, first ? null : h('button', { class: 'btn', type: 'button', onclick: () => dlg.close(), text: 'Annuleren' }), h('button', { class: 'btn primary', type: 'submit', text: 'Dossier aanmaken' }))));
  if (!dlg.open) dlg.showModal(); name.focus();
}

/* ---------- dialoog: toegang ---------- */
async function openAccess() {
  const dlg = $('#dlgAccess'), body = clear($('#dlgAccessBody'));
  body.append(h('p', { class: 'muted', text: 'Laden…' }));
  if (!dlg.open) dlg.showModal();
  await drawAccess();
}
async function drawAccess() {
  const dlg = $('#dlgAccess'), body = clear($('#dlgAccessBody'));
  const owner = S.d.rol === 'eigenaar';
  let leden = [], inv = [];
  try { leden = await api.leden(S.d.id); if (owner) inv = await api.uitnodigingen(S.d.id); } catch (e) { body.append(h('p', { class: 'status err', text: 'Laden mislukt: ' + e.message })); body.append(closeRow()); return; }
  const msg = h('p', { class: 'status', role: 'status' });
  const flash = (t, c) => { msg.textContent = t; msg.className = 'status' + (c ? ' ' + c : ''); };
  const run = async (fn, okMsg) => { try { await fn(); await drawAccess(); const m = $('#dlgAccessBody .status'); if (m && okMsg) { m.textContent = okMsg; m.className = 'status ok'; } } catch (e) { flash(e.message, 'err'); } };
  const rolSel = (cur, onchange, disabled) => { const s = h('select', { 'aria-label': 'Rol', disabled, onchange: e => onchange(e.target.value) }, ROLLEN.map(([v, l]) => h('option', { value: v, text: l }))); s.value = cur; return s; };
  const rows = leden.map(l => h('tr', null,
    h('td', null, l.email, l.is_ik ? h('span', { class: 'tag', style: 'margin-left:8px', text: 'jij' }) : null),
    h('td', null, rolSel(l.rol, v => run(() => api.zetRol(S.d.id, l.user_id, v), 'Rol gewijzigd.'), !owner)),
    h('td', { class: 'num' }, (owner || l.is_ik) ? h('button', { class: 'btn small', type: 'button', onclick: async () => {
      if (l.is_ik) { try { await api.verwijderLid(S.d.id, l.user_id); dlg.close(); await loadDossiers(); } catch (e) { flash(e.message, 'err'); } }
      else run(() => api.verwijderLid(S.d.id, l.user_id), l.email + ' heeft geen toegang meer.');
    } }, l.is_ik ? 'Verlaten' : 'Verwijderen') : null)));
  body.append(h('h2', { text: 'Toegang tot ' + S.d.naam }),
    h('p', { class: 'muted small', text: 'Iedereen met toegang ziet de zaakgegevens en indelingsregels van dit dossier. Bankafschriften worden niet bewaard.' }),
    h('div', { class: 'scroll' }, h('table', { class: 'members' }, h('thead', null, h('tr', null, h('th', { text: 'Gebruiker' }), h('th', { text: 'Rol' }), h('th'))), h('tbody', null, rows))));
  if (owner) {
    if (inv.length) body.append(h('h3', { text: 'Uitgenodigd, nog niet aangemeld' }), h('div', { class: 'scroll' }, h('table', { class: 'members' }, h('tbody', null, inv.map(i => h('tr', null, h('td', { text: i.email }), h('td', { text: ROLE_LABEL(i.rol) }), h('td', { class: 'num' }, h('button', { class: 'btn small', type: 'button', onclick: () => run(() => api.trekUitnodigingIn(S.d.id, i.email), 'Uitnodiging ingetrokken.'), text: 'Intrekken' }))))))));
    const mail = h('input', { type: 'email', placeholder: 'naam@voorbeeld.nl', required: true, 'aria-label': 'E-mailadres', autocomplete: 'off' });
    const rol = h('select', { 'aria-label': 'Rol' }, ROLLEN.map(([v, l]) => h('option', { value: v, text: l }))); rol.value = 'bewerker';
    body.append(h('h3', { text: 'Iemand toevoegen' }), h('form', { class: 'row', onsubmit: async e => {
      e.preventDefault();
      try {
        const r = await api.nodigUit(S.d.id, mail.value, rol.value); const adres = mail.value.trim();
        await drawAccess(); const m = $('#dlgAccessBody .status');
        m.textContent = r === 'toegevoegd' ? adres + ' heeft nu toegang.' : adres + ' heeft nog geen bevestigd account. De toegang gaat in zodra die persoon een account maakt met dit adres (' + location.origin + ') en inlogt.'; m.className = 'status ok';
      } catch (err) { flash(err.message, 'err'); }
    } }, h('div', { style: 'flex:1 1 220px;min-width:0' }, mail), h('div', null, rol), h('button', { class: 'btn primary', type: 'submit', text: 'Toevoegen' })),
    h('p', { class: 'note', text: 'Eigenaar: ' + ROL_TXT.eigenaar + '. Bewerker: ' + ROL_TXT.bewerker + '. Lezer: ' + ROL_TXT.lezer + '.' }));
    const conf = h('input', { type: 'text', placeholder: 'Typ de naam van het dossier', 'aria-label': 'Typ de naam om te bevestigen', autocomplete: 'off' });
    const del = h('button', { class: 'btn danger', type: 'button', disabled: true, text: 'Dossier definitief verwijderen' });
    conf.oninput = () => { del.disabled = conf.value.trim() !== S.d.naam; };
    del.onclick = async () => { try { await api.deleteDossier(S.d.id); S.d = null; dlg.close(); await loadDossiers(); } catch (e) { flash(e.message, 'err'); } };
    body.append(h('details', { class: 'group' }, h('summary', { text: 'Dossier verwijderen' }), h('p', { class: 'note', text: 'Dit verwijdert de zaakgegevens, regels, bewaarde indelingen en alle toegang. Dit kan niet ongedaan worden gemaakt. Maak eerst een back-up via Instellingen.' }), h('div', { class: 'row' }, h('div', { style: 'flex:1 1 220px;min-width:0' }, conf), del)));
  } else body.append(h('p', { class: 'note', text: 'Alleen een eigenaar kan mensen toevoegen of verwijderen. Jij bent ' + ROLE_LABEL(S.d.rol).toLowerCase() + ': ' + ROL_TXT[S.d.rol] + '.' }));
  body.append(msg, closeRow());
}
function closeRow() { return h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'button', onclick: () => $('#dlgAccess').close(), text: 'Sluiten' })); }

/* ---------- bedrading ---------- */
function wire() {
  $('#dossierSel').onchange = e => { if (e.target.value) openDossier(e.target.value); };
  $('#btnNew').onclick = () => openNew(false);
  $('#btnNewEmpty').onclick = () => openNew(true);
  $('#btnAccess').onclick = openAccess;
  $('#btnOut').onclick = async () => { try { await flushAll(); await api.signOut(); } catch (e) { say('st1', e.message, 'err'); } };
  $('#saveChip').onclick = retrySave;
  $('#btnExport').onclick = exportSettings;
  $('#btnImport').onclick = () => $('#fileSettings').click();
  $('#fileSettings').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f || !canEdit()) return;
    try {
      const p = parseSettings(JSON.parse(await f.text()), true); useSettings(p); persist();
      renderProfile(); if (S.rows.length) recompute(); renderAll();
      say('st1', f.name + ' geïmporteerd: ' + p.regels.length + ' indelingsregels' + (p.dropped ? ' (' + p.dropped + ' met onbekende categorie overgeslagen)' : '') + '. De huidige instellingen van dit dossier zijn vervangen.', 'ok');
    } catch (err) { say('st1', 'Importeren mislukt: ' + err.message, 'err'); }
  };
  $('#btnConflictTheirs').onclick = () => resolveConflict(false);
  $('#btnConflictMine').onclick = () => resolveConflict(true);
  $('#btnOpenCsv').onclick = () => $('#fileCsv').click();
  $('#fileCsv').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) loadCsv(fs); };
  $('#btnSample').onclick = () => setRows([readStatement(SAMPLE, 'voorbeeld.csv')], ['voorbeeld.csv'], true);
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { const fs = [...e.dataTransfer.files]; if (fs.length) loadCsv(fs); });
  window.addEventListener('beforeunload', e => { if (dDirty || rDirty || dBusy || rBusy) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { flushDossier(); flushRap(); } });
}

async function start() {
  if (!api || !api.configured) {
    clear($('#boot')).append(h('div', { class: 'card', style: 'max-width:520px' }, h('h2', { text: 'Nog niet ingesteld' }), h('p', { class: 'muted', text: 'Deze site mist de Supabase-gegevens. Zet SUPABASE_URL en SUPABASE_ANON_KEY bij de omgevingsvariabelen in Netlify en deploy opnieuw.' })));
    return;
  }
  wire();
  api.onAuth((ev, user) => {
    if (ev === 'PASSWORD_RECOVERY') { S.recovery = true; show('authView'); renderAuth(); return; }
    if (ev === 'SIGNED_OUT') { S.user = null; S.d = null; S.dossiers = []; resetCsv(); S.recovery = false; authTab = 'in'; show('authView'); renderAuth(); }
  });
  try {
    const u = await api.session();
    if (S.recovery) { show('authView'); renderAuth(); return; }
    if (u) await enterApp(u); else { show('authView'); renderAuth(); }
  } catch (e) { show('authView'); renderAuth(e.message, 'err'); }
}
start();
})();
