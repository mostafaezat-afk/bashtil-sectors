(function () {
  const STORAGE_KEY = 'bashtil_view_mode';
  const FIXED_MODE = window.FORCE_VIEW_MODE || null;
  let currentMode = 'laptop';
  let currentMobileTab = 'map';
  let lastClickSource = 'map';

  function detectInitialMode() {
    if (FIXED_MODE === 'mobile' || FIXED_MODE === 'laptop') return FIXED_MODE;
    try {
      const params = new URLSearchParams(window.location.search);
      const qMode = params.get('mode');
      if (qMode === 'mobile' || qMode === 'laptop') return qMode;
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'mobile' || saved === 'laptop') return saved;
    } catch (e) {}
    return window.innerWidth <= 900 ? 'mobile' : 'laptop';
  }

  function ensureModeToggleButton() {
    let btn = document.getElementById('btnViewModeToggle');
    if (btn) return btn;
    const actions = document.querySelector('.topbar-actions');
    if (!actions) return null;
    btn = document.createElement('button');
    btn.id = 'btnViewModeToggle';
    btn.type = 'button';
    btn.className = 'btn view-mode-btn';
    const adminBtn = document.getElementById('btnAdminToggle');
    if (adminBtn) {
      actions.insertBefore(btn, adminBtn);
    } else {
      actions.appendChild(btn);
    }
    btn.addEventListener('click', function () {
      if (FIXED_MODE === 'mobile') {
        window.location.href = 'laptop.html';
        return;
      }
      if (FIXED_MODE === 'laptop') {
        window.location.href = 'mobile.html';
        return;
      }
      const next = currentMode === 'mobile' ? 'laptop' : 'mobile';
      try { localStorage.setItem(STORAGE_KEY, next); } catch (e) {}
      applyMode(next);
    });
    return btn;
  }

  function ensureMobileTabs() {
    let bar = document.getElementById('mobileTabsBar');
    if (bar) return bar;
    const workspace = document.querySelector('main.workspace');
    if (!workspace) return null;
    bar = document.createElement('nav');
    bar.id = 'mobileTabsBar';
    bar.className = 'mobile-tabs';
    bar.setAttribute('aria-label', 'التنقل في نسخة الموبايل');
    bar.innerHTML =
      '<button type="button" class="mobile-tab-btn active" data-mobile-tab="map">🗺️ الخريطة التفاعلية</button>' +
      '<button type="button" class="mobile-tab-btn" data-mobile-tab="list">📋 القطاعات والشوارع</button>';
    workspace.insertAdjacentElement('afterend', bar);
    bar.querySelectorAll('.mobile-tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setMobileTab(btn.getAttribute('data-mobile-tab'));
      });
    });
    return bar;
  }

  function ensureMobileSectorBar() {
    let bar = document.getElementById('mobileSectorBar');
    if (bar) return bar;
    const stage = document.querySelector('.map-stage');
    if (!stage) return null;
    bar = document.createElement('div');
    bar.id = 'mobileSectorBar';
    bar.className = 'mobile-sector-bar hidden';
    bar.innerHTML =
      '<div class="mobile-sector-bar-info">' +
        '<div id="mobileSectorBarTitle" class="mobile-sector-bar-title"></div>' +
        '<div id="mobileSectorBarSub" class="mobile-sector-bar-sub"></div>' +
      '</div>' +
      '<button type="button" id="btnMobileOpenDetails" class="btn btn-primary btn-xs">📋 التفاصيل</button>';
    stage.appendChild(bar);
    document.getElementById('btnMobileOpenDetails').addEventListener('click', function () {
      setMobileTab('list');
    });
    return bar;
  }

  function ensureDetailMapButton() {
    const quick = document.querySelector('.detail-quick-actions');
    if (!quick || document.getElementById('btnMobileShowOnMap')) return;
    const btn = document.createElement('button');
    btn.id = 'btnMobileShowOnMap';
    btn.type = 'button';
    btn.className = 'btn btn-sm btn-glass mobile-only-btn';
    btn.textContent = '🗺️ الخريطة';
    btn.title = 'عرض القطاع على الخريطة';
    btn.addEventListener('click', function () {
      setMobileTab('map');
    });
    quick.appendChild(btn);
  }

  function setMobileTab(tab) {
    currentMobileTab = tab === 'list' ? 'list' : 'map';
    document.body.classList.remove('mobile-tab-map', 'mobile-tab-list');
    document.body.classList.add('mobile-tab-' + currentMobileTab);
    document.querySelectorAll('.mobile-tab-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-mobile-tab') === currentMobileTab);
    });
    window.dispatchEvent(new Event('resize'));
  }

  function applyMode(mode) {
    currentMode = mode === 'mobile' ? 'mobile' : 'laptop';
    document.body.classList.remove('mode-mobile', 'mode-laptop');
    document.body.classList.add('mode-' + currentMode);

    if (currentMode === 'mobile') {
      setMobileTab(currentMobileTab);
    } else {
      document.body.classList.remove('mobile-tab-map', 'mobile-tab-list');
    }

    const toggleBtn = ensureModeToggleButton();
    if (toggleBtn) {
      if (currentMode === 'mobile') {
        toggleBtn.textContent = '💻 نسخة اللاب توب';
        toggleBtn.title = 'التبديل إلى نسخة العرض على اللاب توب';
      } else {
        toggleBtn.textContent = '📱 نسخة الموبايل';
        toggleBtn.title = 'التبديل إلى نسخة العرض على الموبايل';
      }
    }
    window.dispatchEvent(new Event('resize'));
  }

  function syncMobileSectorBar() {
    const detailPanel = document.getElementById('detailPanel');
    const bar = ensureMobileSectorBar();
    if (!detailPanel || !bar) return;
    const isDetailOpen = !detailPanel.classList.contains('hidden');
    if (!isDetailOpen) {
      bar.classList.add('hidden');
      return;
    }
    const badge = document.getElementById('detailBadge');
    const sub = document.getElementById('detailSubtitle');
    const count = document.getElementById('detailStreetCount');
    const len = document.getElementById('detailLength');
    const titleEl = document.getElementById('mobileSectorBarTitle');
    const subEl = document.getElementById('mobileSectorBarSub');
    if (titleEl) {
      titleEl.textContent = ((badge ? badge.textContent : '') + ' — ' + (sub ? sub.textContent : '')).trim();
    }
    if (subEl) {
      subEl.textContent = (count ? count.textContent : '0') + ' شوارع • ' + (len ? len.textContent : '');
    }
    bar.classList.remove('hidden');
  }

  function setupObservers() {
    document.addEventListener('click', function (e) {
      if (e.target.closest('#mapSvg')) {
        lastClickSource = 'map';
      } else if (e.target.closest('#sectorCardsList') || e.target.closest('#searchDropdown')) {
        lastClickSource = 'list';
      } else if (e.target.closest('#detailStreetsList .street-item')) {
        if (currentMode === 'mobile') {
          setTimeout(function () { setMobileTab('map'); }, 60);
        }
      }
    }, true);

    const detailPanel = document.getElementById('detailPanel');
    if (detailPanel) {
      let wasHidden = detailPanel.classList.contains('hidden');
      const obs = new MutationObserver(function () {
        const isHidden = detailPanel.classList.contains('hidden');
        syncMobileSectorBar();
        if (wasHidden && !isHidden && currentMode === 'mobile' && lastClickSource === 'list') {
          setMobileTab('list');
        }
        wasHidden = isHidden;
      });
      obs.observe(detailPanel, { attributes: true, attributeFilter: ['class'] });

      const badge = document.getElementById('detailBadge');
      if (badge) {
        const textObs = new MutationObserver(syncMobileSectorBar);
        textObs.observe(badge, { childList: true, characterData: true, subtree: true });
      }
    }
  }

  function init() {
    ensureModeToggleButton();
    ensureMobileTabs();
    ensureMobileSectorBar();
    ensureDetailMapButton();
    applyMode(detectInitialMode());
    setupObservers();
    syncMobileSectorBar();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
