// The browser side of the web app (lib/core/browser_web.dart calls these).
'use strict';
(() => {
  // Phones report three or more dots per point; drawing that many costs far more than the eye
  // gains. Two are drawn (fewer on weak phones), which is less than half the work.
  const most = (navigator.deviceMemory || 8) <= 3 ? 1.6 : 2;
  if (devicePixelRatio > most) Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => most });

  const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
  const script = (src) => new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('not loaded')); };
    document.head.append(s);
  });

  // a sheet over the app that ends with a value, or null when it is closed
  const sheet = (title, fill) => new Promise((done) => {
    const box = el(`<div class="sheet" role="dialog" aria-modal="true"><div><h2></h2><div class="slot">…</div><button class="x" type="button">إغلاق</button></div></div>`);
    const end = (v) => { box.remove(); done(v); };
    box.querySelector('h2').textContent = title;
    box.querySelector('.x').onclick = () => end(null);
    document.body.append(box);
    const slot = box.querySelector('.slot');
    fill(slot, end).catch(() => { slot.textContent = 'تعذّر الاتصال، حاول مرة أخرى'; });
  });

  const google = (clientId) => sheet('الدخول بحساب Google', async (slot, end) => {
    if (!window.google?.accounts?.id) await script('https://accounts.google.com/gsi/client');
    window.google.accounts.id.initialize({ client_id: clientId, callback: (r) => end(r.credential || null), ux_mode: 'popup' });
    slot.textContent = '';
    window.google.accounts.id.renderButton(slot, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', locale: 'ar', width: 280 });
  });

  const captcha = (sitekey, language) => sheet('تأكيد أنك لست روبوتاً', async (slot, end) => {
    if (!window.turnstile) await script('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
    slot.textContent = '';
    window.turnstile.render(slot, { sitekey, language, theme: 'dark', callback: end });
  });

  // sounds: one audio line, opened by the first touch (an iPhone rule), files kept decoded
  let line = null;
  const files = new Map();
  const open = () => {
    if (!line) { const A = window.AudioContext || window.webkitAudioContext; if (A) line = new A(); }
    if (line && line.state !== 'running') line.resume().catch(() => {});
  };
  for (const e of ['touchend', 'pointerup', 'keydown']) addEventListener(e, open, { passive: true, capture: true });
  const sound = async (asset, volume) => {
    if (!line || line.state !== 'running') return;
    try {
      if (!files.has(asset)) files.set(asset, fetch('assets/assets/' + asset).then((r) => r.arrayBuffer()).then((b) => new Promise((ok, no) => line.decodeAudioData(b, ok, no))));
      const src = line.createBufferSource(), vol = line.createGain();
      src.buffer = await files.get(asset);
      vol.gain.value = volume;
      src.connect(vol).connect(line.destination);
      src.start();
    } catch (_) { files.delete(asset); }
  };

  const file = (parts, type) => URL.createObjectURL(new Blob(parts, { type }));

  // inside the dashboard (?watch=game) the app only shows one table: the dashboard hands it the
  // match as the server sends it, and nothing can be played from here
  const framed = window.parent !== window ? new URLSearchParams(location.search).get('watch') || '' : '';
  const tell = (m) => window.parent.postMessage(m, location.origin);
  const watch = (onData) => {
    if (!framed) return '';
    addEventListener('message', (e) => {
      if (e.origin === location.origin && e.source === window.parent && e.data && e.data.rxTable) onData(e.data.rxTable);
    });
    setTimeout(() => tell({ rxWatch: 'ready' }), 0);
    return framed;
  };
  const unwatch = () => framed && tell({ rxWatch: 'close' });

  // on an iPhone the app is installed from Safari's share menu: show how, once
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const how = () => {
    let seen = false;
    try { seen = localStorage.getItem('rx_install') === '1'; } catch (_) {}
    if (framed || standalone || !iPhone || seen) return;
    const share = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#4CA6FF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg>';
    const safari = !/CriOS|FxiOS|EdgiOS|FBAN|FBAV|Instagram|Snapchat|TikTok/i.test(navigator.userAgent);
    const box = el(`<div class="sheet" id="install" role="dialog" aria-modal="true"><div><h2>ثبّت RivalX على الآيفون</h2>${safari ? '' : '<p>افتح هذه الصفحة في Safari أولاً.</p>'}<ol><li>اضغط زر المشاركة ${share}</li><li>اختر «إضافة إلى الشاشة الرئيسية»</li><li>اضغط «إضافة»، ثم افتح RivalX من شاشتك</li></ol><button class="x" type="button">أكمل في المتصفح</button></div></div>`);
    box.querySelector('.x').onclick = () => { box.remove(); try { localStorage.setItem('rx_install', '1'); } catch (_) {} };
    document.body.append(box);
  };

  // Android has a real app: a bar on top offers it (closed for a week when dismissed)
  const android = () => {
    if (framed || !/Android/i.test(navigator.userAgent)) return;
    let until = 0;
    try { until = Number(localStorage.getItem('rx_getapp')) || 0; } catch (_) {}
    if (Date.now() < until) return;
    // the page itself gets shorter when the keyboard opens, so the box under the bar does too
    document.querySelector('meta[name=viewport]').content += ',interactive-widget=resizes-content';
    const bar = el('<div id="getapp"><img src="icons/Icon-192.png" alt=""><div><b>حمّل RivalX على هاتفك</b>أسرع وأخف من المتصفح</div><a href="../download/">تحميل</a><button type="button" aria-label="إغلاق">×</button></div>');
    const host = el('<div id="host"></div>');
    bar.querySelector('button').onclick = () => {
      bar.remove();
      host.style.top = 0;
      try { localStorage.setItem('rx_getapp', String(Date.now() + 7 * 864e5)); } catch (_) {}
    };
    document.body.append(host, bar);
    window.rxHost = host;
  };
  android();

  // notifications: Google's own library makes this browser's address for them. The question is
  // asked from a real button, as iPhones require (there only once the app is on the home screen).
  const pushState = () => (!('Notification' in window) || !('PushManager' in window) || !navigator.serviceWorker ? 'none' : Notification.permission);
  const pushToken = async (options) => {
    if (!window.firebase) await script('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
    if (!window.firebase.messaging) await script('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');
    const app = window.firebase.apps[0] || window.firebase.initializeApp(options);
    return app.messaging().getToken({ serviceWorkerRegistration: await navigator.serviceWorker.ready });
  };
  const push = async (options, ask) => {
    if (pushState() === 'none') return null;
    if (Notification.permission === 'default' && ask) {
      await sheet('إشعارات الساحة', async (slot, end) => {
        slot.innerHTML = '<button class="x" type="button" style="background:#FF4A1C;margin:0">السماح بالإشعارات</button>';
        slot.firstChild.onclick = () => Notification.requestPermission().then(end, () => end(null));
      });
    }
    if (Notification.permission !== 'granted') return null;
    return (await pushToken(JSON.parse(options))) || null;
  };

  let started = false;
  const ready = () => {
    if (started) return;
    started = true;
    const s = document.getElementById('start');
    s.style.opacity = 0;
    setTimeout(() => s.remove(), 320);
    setTimeout(how, 3500); // after the intro
  };

  window.rx = { google, captcha, sound, file, ready, push, pushState, watch, unwatch };
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
})();
