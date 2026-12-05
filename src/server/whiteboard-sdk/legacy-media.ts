export const LEGACY_MEDIA_SCRIPT = `  /** Upgrades pre-existing Video/Image artifact pages stored before built-in fullscreen controls shipped. */
  var legacyUpgraded = false;
  var legacyWaitingDom = false;
  function upgradeLegacyMedia() {
    if (legacyUpgraded || rendering) return;
    if (document.getElementById('v-fs')) {
      legacyUpgraded = true;
      return;
    }
    var controls = document.querySelector('.vid-controls');
    var vid = document.getElementById('wb-video');
    var stage = vid && vid.closest && vid.closest('.vid-stage');
    if (!controls || !vid || !stage) {
      if (document.readyState === 'loading' && !legacyWaitingDom) {
        legacyWaitingDom = true;
        document.addEventListener('DOMContentLoaded', upgradeLegacyMedia, { once: true });
      }
      return;
    }
    var wrap = stage.parentElement;
    if (!wrap || wrap.classList.contains('vid-player')) {
      legacyUpgraded = true;
      return;
    }
    legacyUpgraded = true;
    var box = document.createElement('div');
    box.id = 'vid-player';
    box.className = 'vid-player';
    box.style.cssText = 'display:flex;flex-direction:column;gap:12px;width:100%';
    wrap.insertBefore(box, stage);
    box.appendChild(stage);
    box.appendChild(controls);
    var css = document.createElement('style');
    css.textContent =
      '.vid-player:fullscreen,.vid-player:-webkit-full-screen{width:100vw;height:100vh;gap:0;background:#020202;justify-content:space-between}' +
      '.vid-player:fullscreen .vid-stage,.vid-player:-webkit-full-screen .vid-stage{flex:1;min-height:0;border:0;border-radius:0;display:flex;align-items:center;justify-content:center}' +
      '.vid-player:fullscreen video,.vid-player:-webkit-full-screen video{max-height:100%;width:100%;height:100%}' +
      '.vid-player:fullscreen .vid-controls,.vid-player:-webkit-full-screen .vid-controls{border:0;border-top:1px solid var(--border-strong);border-radius:0;padding:12px 20px}';
    (document.head || document.documentElement).appendChild(css);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'v-fs';
    btn.className = 'wb-btn sm';
    btn.setAttribute('data-wb-ignore', '');
    btn.setAttribute('aria-label', 'Full screen video');
    btn.title = 'Full screen video';
    btn.innerHTML = EXPAND_SVG + '<span>FULL</span>';
    var activeFs = function () { return document.fullscreenElement || document.webkitFullscreenElement; };
    var toggle = function () {
      if (activeFs()) {
        if (document.exitFullscreen) callFs(function () { return document.exitFullscreen(); });
        else if (document.webkitExitFullscreen) callFs(function () { return document.webkitExitFullscreen(); });
        return;
      }
      var vidFallback = function () {
        if (vid.requestFullscreen) callFs(function () { return vid.requestFullscreen(); });
        else if (vid.webkitEnterFullscreen) callFs(function () { return vid.webkitEnterFullscreen(); });
      };
      if (box.requestFullscreen) {
        callFs(function () { return box.requestFullscreen({ navigationUI: 'hide' }); }, function () {
          callFs(function () { return box.requestFullscreen(); }, vidFallback);
        });
      } else if (box.webkitRequestFullscreen) {
        callFs(function () { return box.webkitRequestFullscreen(); }, vidFallback);
      } else {
        vidFallback();
      }
    };
    btn.addEventListener('click', toggle);
    vid.addEventListener('dblclick', function (e) {
      if (document.documentElement.getAttribute('data-wb-mode') === 'markup') return;
      e.preventDefault();
      toggle();
    });
    var syncBtn = function () {
      var on = !!activeFs();
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.innerHTML = (on ? COLLAPSE_SVG : EXPAND_SVG) + '<span>' + (on ? 'EXIT' : 'FULL') + '</span>';
    };
    document.addEventListener('fullscreenchange', syncBtn);
    document.addEventListener('webkitfullscreenchange', syncBtn);
    window.addEventListener('keydown', function (e) {
      var cur = activeFs();
      if ((e.key === 'Escape' || e.key === 'f' || e.key === 'F') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && (cur === box || cur === vid)) {
        e.preventDefault();
        e.stopPropagation();
        toggle();
      }
    });
    controls.appendChild(btn);
  }
`;
