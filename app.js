// Page de paiement GRAILL (plan B, cahier §10). Le serveur décide : cette page affiche, demande, puis attend la confirmation de Stripe côté serveur.
// Mêmes prix et mêmes phrases que l'app (graill-mobile/src/lib/abonnement.ts) : le serveur ne facture que l'un d'eux.
(() => {
  const { supabase: URL_SUPA, cle: CLE, stripe: CLE_STRIPE } = window.GRAILL;
  const $ = (id) => document.getElementById(id);
  const NBSP = '\u00a0';
  const euros = (c) => (c / 100).toFixed(2).replace('.', ',') + NBSP + '€';

  const FORMULES = ['annuel', 'semestre', 'mensuel'];
  const MOIS = { mensuel: 1, semestre: 6, annuel: 12 };
  const NORMAL = { mensuel: 390, semestre: 2190, annuel: 2990 };
  const LANCEMENT = { mensuel: 299, semestre: 1690, annuel: 2390 };
  const NOMS = { mensuel: 'Mensuel', semestre: 'Semestre', annuel: 'Annuel' };

  const offre = (formule, lancement) => {
    const table = lancement ? LANCEMENT : NORMAL;
    const mois = MOIS[formule], prix = table[formule], enMensuel = table.mensuel * mois;
    return { formule, mois, prix, parMois: Math.round(prix / mois), pourcent: Math.round((1 - prix / enMensuel) * 1000) / 10 };
  };
  const facture = (o) => o.formule === 'mensuel' ? 'facturé chaque mois' : o.formule === 'semestre' ? `facturé ${euros(o.prix)} tous les 6 mois` : `facturé ${euros(o.prix)} par an`;
  const renouvellement = (o) => `Renouvelé automatiquement ${o.formule === 'mensuel' ? 'chaque mois' : o.formule === 'semestre' ? 'tous les 6 mois' : 'chaque année'} jusqu'à ce que tu résilies.`;

  // --- Session : gardée seulement le temps de l'onglet (elle survit au retour de la banque, pas à la fermeture).
  const lireSession = () => { try { return JSON.parse(sessionStorage.getItem('graill-session')); } catch { return null; } };
  const ecrireSession = (s) => sessionStorage.setItem('graill-session', JSON.stringify(s));
  let session = lireSession();
  let email = sessionStorage.getItem('graill-email') || '';

  const entetes = (jeton) => ({ apikey: CLE, 'Content-Type': 'application/json', Authorization: `Bearer ${jeton || CLE}` });
  const appel = async (chemin, corps, jeton) => {
    const r = await fetch(`${URL_SUPA}${chemin}`, { method: 'POST', headers: entetes(jeton), body: JSON.stringify(corps) });
    return { ok: r.ok, corps: await r.json().catch(() => ({})) };
  };

  const ETAPES = ['email', 'code', 'formule', 'paiement', 'retractation', 'merci'];
  const montrer = (nom) => { for (const e of ETAPES) $('etape-' + e).hidden = e !== nom; const t = document.querySelector(`#etape-${nom} h1`); if (t) t.focus?.(); };
  const occupe = (bouton, texte, oui) => { bouton.disabled = oui; if (texte) bouton.textContent = texte; };

  // --- 1. E-mail → code. Réponse identique que le compte existe ou non (on ne révèle rien) ; on ne crée jamais de compte ici.
  $('f-email').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const valeur = $('email').value.trim().toLowerCase();
    $('m-email').textContent = '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(valeur)) { $('m-email').textContent = 'Vérifie ton e-mail.'; return; }
    occupe($('b-email'), 'Envoi…', true);
    const r = await appel('/auth/v1/otp', { email: valeur, create_user: false });
    occupe($('b-email'), 'Recevoir mon code', false);
    if (!r.ok && r.corps?.error_code === 'over_email_send_rate_limit') { $('m-email').textContent = 'Trop de demandes. Réessaie dans quelques minutes.'; return; }
    email = valeur; sessionStorage.setItem('graill-email', email);
    montrer('code'); $('code').focus();
  });
  $('b-autre-email').addEventListener('click', () => { montrer('email'); $('email').focus(); });

  $('f-code').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const code = $('code').value.replace(/\D/g, '');
    $('m-code').textContent = '';
    if (code.length !== 6) { $('m-code').textContent = 'Le code a 6 chiffres.'; return; }
    occupe($('b-code'), 'Vérification…', true);
    const r = await appel('/auth/v1/verify', { type: 'email', email, token: code });
    occupe($('b-code'), 'Continuer', false);
    if (!r.ok || !r.corps?.access_token) { $('m-code').textContent = 'Code incorrect ou expiré. Redemande un code.'; return; }
    session = { jeton: r.corps.access_token };
    ecrireSession(session);
    await apresConnexion();
  });

  // --- 3. Formules.
  let lancement = false, choix = 'annuel';
  async function versFormules() {
    $('m-formule').textContent = '';
    // Le prix de lancement n'existe que si sa date de fin existe et n'est pas passée (même règle que le serveur).
    try {
      const r = await fetch(`${URL_SUPA}/rest/v1/reglages_publics?select=lancement_jusqu_a&limit=1`, { headers: entetes() });
      const lignes = await r.json();
      const jusqua = Array.isArray(lignes) && lignes[0]?.lancement_jusqu_a;
      lancement = !!jusqua && Date.parse(jusqua) > Date.now();
    } catch { lancement = false; }
    const zone = $('formules'); zone.textContent = '';
    for (const f of FORMULES) {
      const o = offre(f, lancement);
      const l = document.createElement('label'); l.className = 'formule';
      const i = document.createElement('input'); i.type = 'radio'; i.name = 'formule'; i.value = f; i.checked = f === choix;
      i.addEventListener('change', () => { choix = f; maj(); });
      const nom = document.createElement('span'); nom.className = 'nom';
      const g = document.createElement('span'); g.textContent = NOMS[f];
      if (f === 'annuel') { const p = document.createElement('span'); p.className = 'puce'; p.textContent = 'Meilleur prix'; g.append(p); }
      if (lancement) { const p = document.createElement('span'); p.className = 'puce lancement'; p.textContent = 'Prix de lancement'; g.append(p); }
      const d = document.createElement('span'); d.className = 'prix'; d.textContent = `${euros(o.parMois)}${NBSP}/${NBSP}mois`;
      nom.append(g, d);
      const pf = document.createElement('small'); pf.textContent = facture(o) + (f !== 'mensuel' ? ` · −${String(o.pourcent).replace('.', ',')}${NBSP}% face au mensuel` : '');
      l.append(i, nom, pf); zone.append(l);
    }
    maj(); montrer('formule');
  }
  const maj = () => { const o = offre(choix, lancement); $('renouvellement').textContent = renouvellement(o); $('b-formule').textContent = `S'abonner · ${euros(o.prix)}`; $('b-formule').disabled = !$('accord').checked; };
  $('accord').addEventListener('change', () => maj());
  $('b-formule').addEventListener('click', () => versPaiement());

  // --- 4. Paiement : le serveur crée l'abonnement (en attente) et donne le secret du paiement ; la carte part directement chez Stripe.
  let stripe, elements;
  async function versPaiement() {
    $('m-formule').textContent = '';
    const o = offre(choix, lancement);
    if (!$('accord').checked) return;
    occupe($('b-formule'), 'Préparation…', true);
    const r = await appel('/functions/v1/abonnement-creer', { formule: choix, demarrage_immediat: true }, session.jeton);
    maj();
    const c = r.corps || {};
    if (c.statut === 'deja_abonne') { $('m-formule').textContent = 'Tu es déjà abonné. Rien à payer : ouvre l\'app GRAILL.'; return; }
    if (c.statut === 'compte_inactif') { $('m-formule').textContent = 'Ton compte n\'est pas actif. Écris-nous : contact@graill.fr.'; return; }
    if (r.corps?.code === 401 || r.corps?.message === 'Invalid JWT') { reinitialiser(); return; }
    if (!r.ok || c.statut !== 'ok' || !c.client_secret) { $('m-formule').textContent = 'Le paiement n\'est pas disponible pour le moment. Réessaie dans un instant.'; return; }
    // Garde-fou : le montant que le serveur va facturer doit être celui affiché.
    if (c.montant_centimes !== o.prix) { $('m-formule').textContent = 'Le prix vient de changer. Recharge la page pour voir le nouveau prix.'; return; }
    $('r-nom').textContent = `Premium · ${NOMS[choix]}`;
    $('r-prix').textContent = euros(o.prix);
    $('r-detail').textContent = `${facture(o)}. ${renouvellement(o)}`;
    stripe = stripe || Stripe(CLE_STRIPE, { locale: 'fr' });
    if (elements) $('element-paiement').textContent = '';
    elements = stripe.elements({ clientSecret: c.client_secret, locale: 'fr', appearance: { theme: 'stripe', variables: { colorPrimary: '#D6304C', colorText: '#0F172A', borderRadius: '16px' } } });
    const element = elements.create('payment', { layout: 'tabs', wallets: { applePay: 'auto', googlePay: 'auto' } });
    element.mount('#element-paiement');
    element.on('ready', () => occupe($('b-paiement'), `Payer ${euros(o.prix)}`, false));
    $('b-paiement').textContent = 'Chargement…'; $('b-paiement').disabled = true; $('m-paiement').textContent = '';
    montrer('paiement');
  }
  $('b-changer').addEventListener('click', () => montrer('formule'));

  $('f-paiement').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const o = offre(choix, lancement);
    occupe($('b-paiement'), 'Paiement en cours…', true);
    $('m-paiement').textContent = '';
    const { error } = await stripe.confirmPayment({ elements, confirmParams: { return_url: `${location.origin}/` }, redirect: 'if_required' });
    if (error) { $('m-paiement').textContent = error.message || 'Le paiement a échoué.'; occupe($('b-paiement'), `Payer ${euros(o.prix)}`, false); return; }
    await attendre();
  });

  // --- 5. Confirmation : Premium n'existe qu'une fois la ligne écrite par le serveur après l'avis de Stripe.
  async function attendre() {
    montrer('merci');
    for (let i = 0; i < 20; i++) {
      try {
        const r = await fetch(`${URL_SUPA}/rest/v1/abonnements?select=statut,periode_fin&order=cree_le.desc&limit=1`, { headers: entetes(session.jeton) });
        const l = (await r.json())?.[0];
        if (l && ['actif', 'resiliation_programmee'].includes(l.statut) && Date.parse(l.periode_fin) > Date.now()) {
          $('t-merci').textContent = 'Bienvenue dans Premium';
          $('d-merci').textContent = 'Ton abonnement est actif. Ouvre l\'app GRAILL : tes réductions t\'attendent.';
          return;
        }
      } catch { /* on réessaie */ }
      await new Promise((ok) => setTimeout(ok, 1500));
    }
    $('t-merci').textContent = 'Paiement reçu';
    $('d-merci').textContent = 'L\'activation prend un peu plus de temps que prévu. Ouvre l\'app GRAILL dans une minute : si Premium n\'apparaît pas, écris-nous à contact@graill.fr.';
  }

  const reinitialiser = () => { sessionStorage.removeItem('graill-session'); session = null; montrer('email'); $('m-email').textContent = 'Ta connexion a expiré. Redemande un code.'; };

  // --- Rétractation (D221-5) : même serveur que l'app.
  const veutRenoncer = new URLSearchParams(location.search).has('retractation');
  const apresConnexion = () => (veutRenoncer ? versRetractation() : versFormules());
  async function versRetractation() {
    montrer('retractation');
    $('f-retractation').hidden = true;
    $('d-retractation').textContent = 'Chargement…';
    const r = await appel('/functions/v1/abonnement-retractation', { action: 'etat' }, session.jeton);
    const c = r.corps || {};
    if (r.corps?.code === 401 || r.corps?.message === 'Invalid JWT') { reinitialiser(); return; }
    if (c.statut === 'aucun') { $('d-retractation').textContent = 'Aucun abonnement de moins de 14 jours sur ce compte. Tu peux résilier depuis l\'app, dans ton profil.'; return; }
    if (!r.ok || c.statut !== 'ok') { $('d-retractation').textContent = 'Ça ne répond pas. Recharge la page, ou écris à legal@graill.fr.'; return; }
    $('d-retractation').textContent = `GRAILL Premium ${NOMS[c.formule] || ''}, souscrit le ${new Date(c.souscrit_le).toLocaleDateString('fr-FR')}. Premium s'arrête tout de suite et tu es remboursé de ${euros(c.a_rembourser_centimes)} sur ${euros(c.paye_centimes)}.`;
    $('r-email').value = email;
    $('f-retractation').hidden = false;
  }
  $('f-retractation').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const nom = $('r-nom-complet').value.trim(), adresse = $('r-email').value.trim();
    if (!nom || !adresse.includes('@')) { $('m-retractation').textContent = 'Écris ton nom et ton e-mail.'; return; }
    occupe($('b-retractation'), 'Envoi…', true);
    const r = await appel('/functions/v1/abonnement-retractation', { action: 'confirmer', nom, email: adresse }, session.jeton);
    occupe($('b-retractation'), 'Confirmer la rétractation', false);
    if (!r.ok || r.corps?.statut !== 'ok') { $('m-retractation').textContent = 'La rétractation n\'est pas partie. Réessaie, ou écris à legal@graill.fr.'; return; }
    $('f-retractation').hidden = true;
    $('d-retractation').textContent = `Rétractation enregistrée. Premium est arrêté et tu es remboursé de ${euros(r.corps.a_rembourser_centimes)} sous 14 jours. ` + (r.corps.accuse ? `L'accusé de réception est envoyé à ${adresse}.` : 'L\'accusé de réception n\'est pas parti : fais une capture et écris à legal@graill.fr.');
  });

  // --- Démarrage : retour de la banque (3-D Secure) ou session déjà ouverte.
  const params = new URLSearchParams(location.search);
  if (session && params.get('redirect_status') === 'succeeded') attendre();
  else if (session) apresConnexion();
  else { $('email').value = email; montrer('email'); }
})();
