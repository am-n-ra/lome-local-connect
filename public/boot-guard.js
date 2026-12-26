(function () {
  if (typeof window === 'undefined') return;

  window.__omniMounted = false;

  function makeRandomUuid() {
    var bytes = new Uint8Array(16);
    var c = globalThis.crypto;
    try {
      if (c && typeof c.getRandomValues === 'function') {
        c.getRandomValues(bytes);
      } else {
        for (var i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
      }
    } catch (_err) {
      for (var j = 0; j < 16; j += 1) bytes[j] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var hex = '';
    for (var k = 0; k < 16; k += 1) hex += bytes[k].toString(16).padStart(2, '0');
    return (
      hex.slice(0, 8) +
      '-' +
      hex.slice(8, 12) +
      '-' +
      hex.slice(12, 16) +
      '-' +
      hex.slice(16, 20) +
      '-' +
      hex.slice(20)
    );
  }

  function ensureCryptoRandomUuid() {
    var g = typeof globalThis !== 'undefined' ? globalThis : window;
    var orig = g.crypto;
    if (orig && typeof orig.randomUUID === 'function') return;

    if (orig) {
      try {
        Object.defineProperty(orig, 'randomUUID', {
          value: makeRandomUuid,
          configurable: true,
          writable: true,
        });
      } catch (_err) {}
    }

    if (orig && typeof orig.randomUUID === 'function') return;

    if (typeof Crypto !== 'undefined' && Crypto.prototype) {
      try {
        Object.defineProperty(Crypto.prototype, 'randomUUID', {
          value: makeRandomUuid,
          configurable: true,
          writable: true,
        });
      } catch (_err) {}
    }

    if (g.crypto && typeof g.crypto.randomUUID === 'function') return;

    try {
      var wrapper = {
        randomUUID: makeRandomUuid,
        getRandomValues: function (arr) {
          if (orig && typeof orig.getRandomValues === 'function') {
            return orig.getRandomValues(arr);
          }
          if (arr && typeof arr.length === 'number') {
            for (var i = 0; i < arr.length; i += 1) arr[i] = Math.floor(Math.random() * 256);
          }
          return arr;
        },
        subtle: orig ? orig.subtle : undefined,
      };
      Object.defineProperty(g, 'crypto', {
        value: wrapper,
        configurable: true,
        writable: true,
      });
    } catch (_err) {}
  }

  ensureCryptoRandomUuid();

  function clearSwAndShellCaches() {
    var tasks = [];
    try {
      if ('serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistrations === 'function') {
        tasks.push(
          navigator.serviceWorker
            .getRegistrations()
            .then(function (regs) {
              return Promise.all(
                regs.map(function (reg) {
                  return reg.unregister().catch(function () {
                    return false;
                  });
                }),
              );
            })
            .catch(function () {}),
        );
      }
    } catch (_err) {}
    try {
      if ('caches' in window && typeof caches.keys === 'function') {
        tasks.push(
          caches
            .keys()
            .then(function (keys) {
              return Promise.all(
                keys
                  .filter(function (k) {
                    return k.indexOf('omni-shell-') === 0;
                  })
                  .map(function (k) {
                    return caches.delete(k).catch(function () {
                      return false;
                    });
                  }),
              );
            })
            .catch(function () {}),
        );
      }
    } catch (_err) {}
    return Promise.all(tasks);
  }

  // In Vite dev preview, clear any legacy service workers before ES module graph loads.
  try {
    if (document.querySelector('script[src*="/src/main.tsx"]') || window.location.search.indexOf('reset-cache=1') !== -1) {
      void clearSwAndShellCaches();
    }
  } catch (_err) {}

  var recoveryShown = false;
  var firstBootError = '';

  function renderRecoveryUi(reasonText) {
    if (window.__omniMounted || recoveryShown) return;
    var root = document.getElementById('root');
    if (!root || root.childElementCount > 0) return;
    recoveryShown = true;

    void clearSwAndShellCaches();

    var wrap = document.createElement('main');
    wrap.setAttribute('role', 'alert');
    wrap.style.cssText =
      'min-height:100vh;display:grid;place-items:center;padding:24px;background:#f4f5f6;color:#0b0c0e;font-family:system-ui,-apple-system,Segoe UI,sans-serif;';

    var card = document.createElement('div');
    card.style.cssText =
      'width:100%;max-width:400px;background:#ffffff;border:1px solid #e2e5e9;border-radius:20px;padding:24px;box-shadow:0 12px 32px rgba(11,12,14,0.11);display:grid;gap:12px;';

    var eyebrow = document.createElement('div');
    eyebrow.style.cssText = 'font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#1e8e6e;';
    eyebrow.textContent = 'Démarrage Omni';

    var title = document.createElement('h1');
    title.style.cssText = 'margin:0;font-size:20px;line-height:1.25;font-weight:700;';
    title.textContent = 'La page ne s’est pas chargée correctement';

    var desc = document.createElement('p');
    desc.style.cssText = 'margin:0;font-size:13.5px;line-height:1.5;color:#5a606a;';
    desc.textContent =
      'Un fichier en cache ou une restriction du navigateur a bloqué le démarrage. Vous pouvez vider le cache local et relancer Omni.';

    var btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:4px;';

    var healBtn = document.createElement('button');
    healBtn.type = 'button';
    healBtn.style.cssText =
      'flex:1 1 180px;min-height:42px;padding:0 14px;border:0;border-radius:12px;background:#0b0c0e;color:#ffffff;font-size:13px;font-weight:700;cursor:pointer;';
    healBtn.textContent = 'Vider le cache et recharger';
    healBtn.addEventListener('click', function () {
      healBtn.disabled = true;
      healBtn.textContent = 'Nettoyage en cours...';
      void clearSwAndShellCaches().finally(function () {
        try {
          var nextUrl = new URL(window.location.href);
          nextUrl.searchParams.set('v', String(Date.now()));
          window.location.replace(nextUrl.toString());
        } catch (_err) {
          window.location.reload();
        }
      });
    });

    var retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.style.cssText =
      'flex:1 1 120px;min-height:42px;padding:0 14px;border:1px solid #e2e5e9;border-radius:12px;background:#f4f5f6;color:#0b0c0e;font-size:13px;font-weight:700;cursor:pointer;';
    retryBtn.textContent = 'Recharger';
    retryBtn.addEventListener('click', function () {
      window.location.reload();
    });

    btnRow.appendChild(healBtn);
    btnRow.appendChild(retryBtn);
    card.appendChild(eyebrow);
    card.appendChild(title);
    card.appendChild(desc);

    if (reasonText) {
      var detail = document.createElement('p');
      detail.style.cssText =
        'margin:0;padding:8px 10px;border-radius:10px;background:#f4f5f6;font-size:11px;color:#5a606a;word-break:break-word;font-family:ui-monospace,monospace;';
      detail.textContent = String(reasonText).slice(0, 220);
      card.appendChild(detail);
    }

    card.appendChild(btnRow);
    wrap.appendChild(card);
    root.appendChild(wrap);
  }

  function tryAutoHealReload(reasonText) {
    var didAutoHeal = false;
    try {
      didAutoHeal =
        (window.sessionStorage && window.sessionStorage.getItem('omni-boot-heal-v1') === '1') ||
        window.location.search.indexOf('__omni_heal=1') !== -1;
    } catch (_err) {
      didAutoHeal = window.location.search.indexOf('__omni_heal=1') !== -1;
    }

    if (!didAutoHeal) {
      try {
        if (window.sessionStorage) window.sessionStorage.setItem('omni-boot-heal-v1', '1');
      } catch (_err) {}
      void clearSwAndShellCaches().finally(function () {
        try {
          var nextUrl = new URL(window.location.href);
          nextUrl.searchParams.set('__omni_heal', '1');
          nextUrl.searchParams.set('v', String(Date.now()));
          window.location.replace(nextUrl.toString());
        } catch (_err) {
          window.location.reload();
        }
      });
      return;
    }
    renderRecoveryUi(reasonText);
  }

  function handlePreMountFailure(reasonText, isChunkOrScript) {
    if (window.__omniMounted) return;
    if (!firstBootError && reasonText) firstBootError = reasonText;
    window.setTimeout(function () {
      if (window.__omniMounted) return;
      var root = document.getElementById('root');
      if (root && root.childElementCount > 0) return;
      if (isChunkOrScript) {
        tryAutoHealReload(firstBootError || reasonText);
      } else {
        renderRecoveryUi(firstBootError || reasonText);
      }
    }, 350);
  }

  window.addEventListener(
    'error',
    function (event) {
      if (window.__omniMounted) return;
      var target = event && event.target;
      if (target && target !== window && target.tagName === 'SCRIPT') {
        var src = target.getAttribute ? target.getAttribute('src') : '';
        handlePreMountFailure('Chargement script impossible: ' + (src || 'module principal'), true);
        return;
      }
      if (event && event.message) {
        var msg = String(event.message);
        var chunkLike =
          msg.indexOf('dynamically imported module') !== -1 ||
          msg.indexOf('Loading chunk') !== -1 ||
          msg.indexOf('MIME type') !== -1;
        handlePreMountFailure(msg, chunkLike);
      }
    },
    true,
  );

  window.addEventListener('unhandledrejection', function (event) {
    if (window.__omniMounted) return;
    var reason = event && event.reason;
    var msg = reason && reason.message ? String(reason.message) : typeof reason === 'string' ? reason : '';
    if (!msg) return;
    var chunkLike =
      msg.indexOf('dynamically imported module') !== -1 ||
      msg.indexOf('Failed to fetch') !== -1 ||
      msg.indexOf('MIME type') !== -1;
    if (chunkLike || msg.indexOf('randomUUID') !== -1) {
      handlePreMountFailure(msg, chunkLike);
    }
  });

  window.setTimeout(function () {
    if (window.__omniMounted) return;
    var root = document.getElementById('root');
    if (root && root.childElementCount === 0) {
      renderRecoveryUi(firstBootError || 'Délai de démarrage dépassé.');
    }
  }, 9000);
})();
