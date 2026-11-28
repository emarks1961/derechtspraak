/* Nagemaakte api voor de browsertest: zelfde interface als src/api.js, data in localStorage. */
(function () {
  const KEY = 'fake-db';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { users: [], dossiers: [], leden: [], uitn: [], rap: [], seq: 1 }; } catch (e) { return { users: [], dossiers: [], leden: [], uitn: [], rap: [], seq: 1 }; } };
  const save = db => localStorage.setItem(KEY, JSON.stringify(db));
  const ctl = window.__fake = { seed(email, pw) { const db = load(); db.users.push({ id: 'u' + db.seq++, email, pw, ok: true }); save(db); }, conflictOnce: false, failSaves: 0, saves: { dossier: 0, rap: 0 }, log: [] };
  let cb = () => {};
  const cur = () => { try { return JSON.parse(localStorage.getItem('fake-session')); } catch (e) { return null; } };
  const err = m => { const e = new Error(m); throw e; };
  const clone = x => JSON.parse(JSON.stringify(x));
  const rolIn = (db, d, uid) => (db.leden.find(l => l.dossier_id === d && l.user_id === uid) || {}).rol;
  window.RV_API = {
    configured: true,
    async session() { return cur(); },
    onAuth(f) { cb = f; },
    async signIn(email, pw) { const db = load(); const u = db.users.find(x => x.email === email && x.pw === pw && x.ok); if (!u) err('E-mailadres of wachtwoord klopt niet.'); localStorage.setItem('fake-session', JSON.stringify({ id: u.id, email })); },
    async signUp(email, pw) { const db = load(); if (!db.users.find(x => x.email === email)) { const u = { id: 'u' + db.seq++, email, pw, ok: ctl.autoConfirm !== false }; db.users.push(u); save(db); if (u.ok) localStorage.setItem('fake-session', JSON.stringify({ id: u.id, email })); return { needsConfirm: !u.ok }; }
      save(db); return { needsConfirm: true }; },
    async signOut() { localStorage.removeItem('fake-session'); cb('SIGNED_OUT', null); },
    async resetPassword() {}, async setPassword() {},
    async claim() { const db = load(), u = cur(); let n = 0; db.uitn = db.uitn.filter(i => { if (i.email === u.email) { db.leden.push({ dossier_id: i.dossier_id, user_id: u.id, rol: i.rol }); n++; return false; } return true; }); save(db); return n; },
    async dossiers(uid) { const db = load(); return db.dossiers.filter(d => rolIn(db, d.id, uid)).map(d => ({ id: d.id, naam: d.naam, versie: d.versie, rol: rolIn(db, d.id, uid) })); },
    async dossier(id, uid) { const db = load(); const d = db.dossiers.find(x => x.id === id); if (!d) err('Dossier niet gevonden.'); return { ...clone(d), rol: rolIn(db, id, uid) || 'lezer' }; },
    async createDossier(naam, i) { const db = load(), u = cur(); const d = { id: 'd' + db.seq++, naam, profiel: i.profiel || {}, regels: i.regels || [], rekeningen: i.rekeningen || {}, versie: 1 }; db.dossiers.push(d); db.leden.push({ dossier_id: d.id, user_id: u.id, rol: 'eigenaar' }); save(db); return { ...clone(d), rol: 'eigenaar' }; },
    async saveDossier(id, versie, patch) {
      if (ctl.failSaves > 0) { ctl.failSaves--; err('Geen verbinding met de server.'); }
      const db = load(), d = db.dossiers.find(x => x.id === id);
      if (!rolIn(db, id, cur().id) || rolIn(db, id, cur().id) === 'lezer') ctl.log.push('LEZER SCHREEF');
      if (ctl.conflictOnce) { ctl.conflictOnce = false; d.versie++; d.naam = d.naam; save(db); return null; }
      if (d.versie !== versie) return null;
      Object.assign(d, clone(patch)); d.versie++; ctl.saves.dossier++; save(db); return { versie: d.versie, naam: d.naam };
    },
    async deleteDossier(id) { const db = load(); db.dossiers = db.dossiers.filter(d => d.id !== id); db.leden = db.leden.filter(l => l.dossier_id !== id); save(db); },
    async jaren(id) { return load().rap.filter(r => r.dossier_id === id).map(r => ({ jaar: r.jaar, updated_at: new Date().toISOString() })); },
    async rapportage(id, jaar) { const r = load().rap.find(x => x.dossier_id === id && x.jaar === jaar); return r ? clone(r) : null; },
    async saveRapportage(id, jaar, versie, inh) {
      if (typeof jaar !== 'number') ctl.log.push('JAAR GEEN GETAL');
      const db = load(); let r = db.rap.find(x => x.dossier_id === id && x.jaar === jaar);
      if (versie == null) { if (r) return null; r = { dossier_id: id, jaar, versie: 1, overrides: {}, handmatig: {}, specificaties: {} }; db.rap.push(r); }
      else { if (!r || r.versie !== versie) return null; r.versie++; }
      r.overrides = clone(inh.overrides); r.handmatig = clone(inh.handmatig); r.specificaties = clone(inh.specificaties || {}); ctl.saves.rap++; save(db); return { versie: r.versie };
    },
    async leden(d) { const db = load(), me = cur(); return db.leden.filter(l => l.dossier_id === d).map(l => ({ user_id: l.user_id, email: db.users.find(u => u.id === l.user_id).email, rol: l.rol, is_ik: l.user_id === me.id })); },
    async uitnodigingen(d) { return load().uitn.filter(i => i.dossier_id === d); },
    async nodigUit(d, mail, rol) { const db = load(); const m = mail.trim().toLowerCase(); const u = db.users.find(x => x.email === m && x.ok); if (u) { db.leden.push({ dossier_id: d, user_id: u.id, rol }); save(db); return 'toegevoegd'; } db.uitn.push({ dossier_id: d, email: m, rol }); save(db); return 'uitgenodigd'; },
    async zetRol(d, uid, rol) { const db = load(); db.leden.find(l => l.dossier_id === d && l.user_id === uid).rol = rol; save(db); },
    async verwijderLid(d, uid) { const db = load(); db.leden = db.leden.filter(l => !(l.dossier_id === d && l.user_id === uid)); save(db); },
    async trekUitnodigingIn(d, email) { const db = load(); db.uitn = db.uitn.filter(i => !(i.dossier_id === d && i.email === email)); save(db); },
  };
})();
