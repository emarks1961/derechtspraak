/* api.js: alle contact met Supabase staat hier. De app praat alleen met dit object,
   zodat de tests het kunnen vervangen door een nepversie (window.RV_API). */
'use strict';
(function () {
  const cfg = window.RV_CONFIG || {};

  function nl(err) {
    const m = String((err && err.message) || err || '');
    const map = [
      [/invalid login credentials/i, 'E-mailadres of wachtwoord klopt niet.'],
      [/email not confirmed/i, 'Bevestig eerst je e-mailadres met de link in de e-mail die je hebt gekregen.'],
      [/password should be at least/i, 'Dit wachtwoord is te kort.'],
      [/weak|pwned|easy to guess/i, 'Dit wachtwoord is te zwak. Kies een langer wachtwoord.'],
      [/signups? not allowed|signup is disabled/i, 'Een account aanmaken kan alleen op uitnodiging. Vraag een eigenaar om je uit te nodigen.'],
      [/rate limit|too many/i, 'Te veel pogingen. Wacht even en probeer het opnieuw.'],
      [/same password/i, 'Kies een ander wachtwoord dan het huidige.'],
      [/failed to fetch|networkerror|load failed/i, 'Geen verbinding met de server. Controleer je internet en probeer het opnieuw.'],
      [/row-level security|permission denied/i, 'Je hebt hier geen rechten voor.'],
      [/jwt expired|invalid jwt|not authenticated/i, 'Je sessie is verlopen. Log opnieuw in.'],
    ];
    for (const [re, t] of map) if (re.test(m)) return t;
    return m || 'Er ging iets mis.';
  }
  const fail = e => { const x = new Error(nl(e)); x.code = e && (e.code || e.status); x.raw = e; throw x; };
  const ok = r => { if (r.error) fail(r.error); return r.data; };

  function create() {
    if (!cfg.url || !cfg.key || !window.supabase) return null;
    const sb = window.supabase.createClient(cfg.url, cfg.key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
    });
    const home = () => location.origin + location.pathname;
    const api = {
      configured: true,
      async session() { const { data, error } = await sb.auth.getSession(); if (error) fail(error); return data.session ? { id: data.session.user.id, email: data.session.user.email } : null; },
      onAuth(cb) { sb.auth.onAuthStateChange((event, s) => cb(event, s ? { id: s.user.id, email: s.user.email } : null)); },
      async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
      async signUp(email, password) { const d = ok(await sb.auth.signUp({ email, password, options: { emailRedirectTo: home() } })); return { needsConfirm: !d.session }; },
      async signOut() { ok(await sb.auth.signOut()); },
      async resetPassword(email) { ok(await sb.auth.resetPasswordForEmail(email, { redirectTo: home() })); },
      async setPassword(password) { ok(await sb.auth.updateUser({ password })); },
      async claim() { return ok(await sb.rpc('claim_uitnodigingen')) || 0; },

      async dossiers(userId) {
        const [d, l] = await Promise.all([
          sb.from('dossiers').select('id, naam, versie').order('naam'),
          sb.from('dossier_leden').select('dossier_id, rol').eq('user_id', userId),
        ]);
        const rol = Object.fromEntries(ok(l).map(x => [x.dossier_id, x.rol]));
        return ok(d).map(x => ({ ...x, rol: rol[x.id] || 'lezer' }));
      },
      async dossier(id, userId) {
        const [d, l] = await Promise.all([
          sb.from('dossiers').select('*').eq('id', id).single(),
          sb.from('dossier_leden').select('rol').eq('dossier_id', id).eq('user_id', userId).maybeSingle(),
        ]);
        const row = ok(d); const lid = ok(l);
        return { ...row, rol: lid ? lid.rol : 'lezer' };
      },
      async createDossier(naam, inhoud) {
        const row = ok(await sb.from('dossiers').insert({ naam, profiel: inhoud.profiel || {}, regels: inhoud.regels || [], rekeningen: inhoud.rekeningen || {} }).select('*').single());
        return { ...row, rol: 'eigenaar' };
      },
      /* Geeft null terug als iemand anders het dossier ondertussen wijzigde (versie klopt niet meer). */
      async saveDossier(id, versie, patch) {
        const r = ok(await sb.from('dossiers').update(patch).eq('id', id).eq('versie', versie).select('versie, naam'));
        return r.length ? r[0] : null;
      },
      async deleteDossier(id) { ok(await sb.from('dossiers').delete().eq('id', id)); },

      async jaren(dossierId) { return ok(await sb.from('rapportages').select('jaar, updated_at').eq('dossier_id', dossierId).order('jaar', { ascending: false })); },
      async rapportage(dossierId, jaar) { return ok(await sb.from('rapportages').select('*').eq('dossier_id', dossierId).eq('jaar', jaar).maybeSingle()); },
      async saveRapportage(dossierId, jaar, versie, inhoud) {
        if (versie == null) {
          const r = await sb.from('rapportages').insert({ dossier_id: dossierId, jaar, overrides: inhoud.overrides, handmatig: inhoud.handmatig, specificaties: inhoud.specificaties }).select('versie').single();
          if (r.error && (r.error.code === '23505')) return null;      // iemand anders was eerst
          return ok(r);
        }
        const r = ok(await sb.from('rapportages').update({ overrides: inhoud.overrides, handmatig: inhoud.handmatig, specificaties: inhoud.specificaties }).eq('dossier_id', dossierId).eq('jaar', jaar).eq('versie', versie).select('versie'));
        return r.length ? r[0] : null;
      },

      async leden(d) { return ok(await sb.rpc('leden_van', { d })); },
      async uitnodigingen(d) { return ok(await sb.from('uitnodigingen').select('email, rol').eq('dossier_id', d).order('email')); },
      async nodigUit(d, mail, rol) { return ok(await sb.rpc('nodig_uit', { d, mail, nieuwe_rol: rol })); },
      async zetRol(d, userId, rol) { ok(await sb.from('dossier_leden').update({ rol }).eq('dossier_id', d).eq('user_id', userId)); },
      async verwijderLid(d, userId) { ok(await sb.from('dossier_leden').delete().eq('dossier_id', d).eq('user_id', userId)); },
      async trekUitnodigingIn(d, email) { ok(await sb.from('uitnodigingen').delete().eq('dossier_id', d).eq('email', email)); },
    };
    return api;
  }

  window.RV_API = window.RV_API || create() || { configured: false };
})();
