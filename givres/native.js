/* =================================================================================
   GIVRÉS — pont entre le jeu et Android (pubs AdMob, achats Google Play,
   notifications, partage, bouton retour). Chargé AVANT le jeu.
   ================================================================================= */
(function () {
  const C = window.Capacitor;
  if (!C || !C.isNativePlatform || !C.isNativePlatform()) return; // navigateur : le jeu garde ses modes test
  const P = C.Plugins;
  const AdMob = P.AdMob, Store = P.NativePurchases, Notif = P.LocalNotifications, Share = P.Share, FS = P.Filesystem, App = P.App;
  const DEBUG = !!(window.GivresAndroid && window.GivresAndroid.isDebug());

  /* ---------- MOUCHARD (version de test uniquement) : affiche les erreurs à l'écran ---------- */
  if (DEBUG) {
    const errs = [];
    const show = (m) => {
      m = String(m).slice(0, 220); if (errs.includes(m)) return; errs.push(m);
      let box = document.getElementById('dbgbox');
      if (!box) { box = document.createElement('div'); box.id = 'dbgbox'; box.style.cssText = 'position:fixed;left:6px;right:6px;bottom:6px;z-index:99999;background:rgba(160,0,0,.92);color:#fff;font:12px monospace;padding:8px;border-radius:8px;max-height:40vh;overflow:auto;white-space:pre-wrap'; box.onclick = () => box.remove(); (document.body || document.documentElement).appendChild(box); }
      box.textContent = '🐞 ERREURS (touche pour fermer)\n' + errs.slice(-6).join('\n---\n');
    };
    window.addEventListener('error', e => show((e.message || 'erreur') + ' @' + (e.lineno || '?')));
    window.addEventListener('unhandledrejection', e => show('promesse: ' + (e.reason && (e.reason.message || e.reason))));
    const ce = console.error; console.error = function (...a) { try { show(a.map(x => x && x.stack ? x.stack.split('\n').slice(0, 2).join(' ') : x).join(' ')); } catch (e) {} return ce.apply(console, a); };
    // test canvas : signale si le téléphone refuse de créer de grandes images
    window.addEventListener('load', () => setTimeout(() => { try { const c = document.createElement('canvas'); c.width = 2000; c.height = 2000; if (!c.getContext('2d')) show('canvas 2000px refusé'); } catch (e) { show('canvas: ' + e.message); } }, 3000));
  }

  /* ---------- PUBS RÉCOMPENSÉES (AdMob) ---------- */
  const REWARD_ID = 'ca-app-pub-6950826248524498/6168204477';
  let adReady = false, adLoading = null;
  let adsStarted = null;
  function ensureAds() { if (!adsStarted) adsStarted = startAds(); return adsStarted; }
  async function loadAd() {
    await ensureAds();
    if (adReady) return true;
    if (adLoading) return adLoading;
    adLoading = AdMob.prepareRewardVideoAd({ adId: REWARD_ID, isTesting: DEBUG })
      .then(() => { adReady = true; return true; })
      .catch(() => false)
      .finally(() => { adLoading = null; });
    return adLoading;
  }
  async function startAds() {
    try {
      await AdMob.initialize({ initializeForTesting: DEBUG });
      // formulaire de consentement RGPD (Europe) si nécessaire
      try {
        const info = await AdMob.requestConsentInfo();
        if (info && info.isConsentFormAvailable && info.status === 'REQUIRED') await AdMob.showConsentForm();
      } catch (e) {}
    } catch (e) {}
  }
  // pendant la pub : le jeu se tait complètement (et ne se relance pas tout seul)
  function muteGame(on) {
    window.audioHold = on;
    try { if (typeof master !== 'undefined' && master && AC) master.gain.setTargetAtTime(on || (typeof muted !== 'undefined' && muted) ? 0 : .9, AC.currentTime, 0.05); } catch (e) {}
    try { if (typeof AC !== 'undefined' && AC) { on ? AC.suspend() : AC.resume(); } } catch (e) {}
  }
  window.GivresAds = {
    rewarded() {
      return new Promise(async (resolve) => {
        try { toast('📺 Chargement de la pub…'); } catch (e) {}
        const ok = await loadAd();
        if (!ok) { try { toast('📺 Pas de pub disponible pour le moment, réessaie dans un instant'); } catch (e) {} resolve(false); return; }
        let got = false; const hs = [];
        const done = (v) => { hs.forEach(h => h && h.remove && h.remove()); muteGame(false); adReady = false; resolve(v); };
        hs.push(await AdMob.addListener('onRewardedVideoAdReward', () => { got = true; }));
        hs.push(await AdMob.addListener('onRewardedVideoAdDismissed', () => done(got)));
        hs.push(await AdMob.addListener('onRewardedVideoAdFailedToShow', () => done(false)));
        muteGame(true);
        AdMob.showRewardVideoAd().then(r => { if (r) got = true; }).catch(() => done(false));
      });
    }
  };

  /* ---------- ACHATS INTÉGRÉS (Google Play) ---------- */
  const IDS = ['starter', 'gems_s', 'gems_m', 'gems_l', 'gems_xl', 'pass_givre'];
  const prices = {};
  function loadPrices() {
    Store.getProducts({ productIdentifiers: IDS, productType: 'inapp' })
      .then(r => (r.products || []).forEach(p => { if (p.identifier && p.priceString) prices[p.identifier] = p.priceString; }))
      .catch(() => {});
  }
  window.GivresStore = {
    price(id) { return prices[id] || null; },
    buy(id) {
      return Store.purchaseProduct({ productIdentifier: id, productType: 'inapp', isConsumable: id !== 'starter' })
        .then(t => !!t)
        .catch(() => false);
    },
    restore() {
      return Store.getPurchases({ productType: 'inapp' })
        .then(r => (r.purchases || []).map(p => p.productIdentifier).filter(Boolean))
        .catch(() => []);
    }
  };

  /* ---------- NOTIFICATIONS + PARTAGE ---------- */
  let notifAsked = false;
  window.GivresNative = {
    async notify(list) {
      try {
        if (!notifAsked) { notifAsked = true; const p = await Notif.checkPermissions(); if (p.display !== 'granted') await Notif.requestPermissions(); }
        const ids = [1, 2, 3, 4, 5, 6, 7].map(id => ({ id }));
        await Notif.cancel({ notifications: ids }).catch(() => {});
        const now = Date.now();
        const n = list.filter(x => x.at > now + 60000).map(x => ({ id: x.id, title: x.title, body: x.body, schedule: { at: new Date(x.at), allowWhileIdle: true } }));
        if (n.length) await Notif.schedule({ notifications: n });
      } catch (e) {}
    },
    async shareImage(dataUrl, text) {
      try {
        const f = await FS.writeFile({ path: 'givres-partage.jpg', data: dataUrl.split(',')[1], directory: 'CACHE' });
        await Share.share({ text, files: [f.uri], dialogTitle: 'Givrés !' });
      } catch (e) { try { await Share.share({ text }); } catch (e2) {} }
    }
  };
  // demande l'autorisation des notifications au 2e lancement (pas dès la 1re seconde)
  try { const k = 'givres_launches', n = (+localStorage.getItem(k) || 0) + 1; localStorage.setItem(k, n); if (n === 2) Notif.requestPermissions().catch(() => {}); notifAsked = n >= 2; } catch (e) {}

  /* ---------- BOUTON RETOUR ANDROID ---------- */
  App.addListener('backButton', () => {
    try {
      if (document.getElementById('adov')) { document.getElementById('adov').remove(); return; }
      if (window.CAL && CAL.isOpen && CAL.isOpen()) { CAL.close(); return; }
      if (typeof state !== 'undefined' && ['play', 'intro', 'clear', 'bonus', 'race'].includes(state)) { togglePause(); return; }
      if (typeof state !== 'undefined' && state === 'pause') { togglePause(); return; }
      if (typeof MAP !== 'undefined' && MAP.active) { UI.main(); return; }
      if (document.querySelector('#ui .mm')) { App.minimizeApp(); return; }
      UI.main();
    } catch (e) { App.minimizeApp(); }
  });
  // l'appli passe en arrière-plan : pause + notifications programmées
  App.addListener('pause', () => { try { if (typeof planNotifs === 'function') planNotifs(); } catch (e) {} });

  // 1.4.1 : plus de pub préchargée au démarrage (elle ralentissait les tablettes) ; AdMob démarre à la 1re demande de pub
  window.addEventListener('load', () => { loadPrices(); });
})();
