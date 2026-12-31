/* ============================================================
   Photography portfolio interaction logic
   One wall, one camera, temporary floating photographs.
   ============================================================ */
(async function () {
  'use strict';

  const GAP = 12;
  const PAD_X = 18;
  const PAD_BOTTOM = 26;
  const MIN_ROW_H = 110;
  const CLICK_MAX_MOVE = 8;
  const FLING_SAMPLE_MS = 110;
  const FLING_END_WINDOW_MS = 55;
  const FLING_STALE_MS = 90;
  const FLING_MIN_VELOCITY = 0.02;
  const FLING_MAX_VELOCITY = 6;
  const FLING_TIME_CONSTANT = 320;
  const FLING_FRAME_MAX = 48;
  const PREFETCH = 0.42;
  const MIDDLE_CYCLE = 1;
  const CAMERA_MOTION_MS = 820;
  const CLOSE_BACKDROP_MS = 420;
  const SWITCH_MOTION_MS = 680;
  const NAVIGATION_BURST_MS = 200;
  const DIRECT_SWITCH_MAX_MS = 980;
  const NAV_SPRING_STIFFNESS = 200;
  const NAV_SPRING_DAMPING = 2 * Math.sqrt(NAV_SPRING_STIFFNESS);
  const DETAIL_FADE_MS = 450;
  const LIGHTBOX_WHEEL_STEP = 72;
  const LIGHTBOX_WHEEL_GAP_MS = 110;
  const MOTION_EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';
  const FLOAT_SCALE = 1.045;
  const WHEEL_SPEED_LIMIT = 2.6;
  const WHEEL_INPUT_SCALE = 0.007;
  // Compact screens lay the wall out to the layout viewport so its bottom peek
  // can sit behind Safari's floating toolbar, while the fixed lightbox stays in
  // the visible viewport. Wide screens keep the original fixed-stage design.
  const behindChrome = window.innerWidth <= 720;
  const touchUi = (navigator.maxTouchPoints || 0) > 0
    || (window.matchMedia && window.matchMedia('(any-pointer: coarse)').matches)
    || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  document.documentElement.classList.toggle('touch-ui', touchUi);
  const rawConfig = window.GALLERY_CONFIG || {};
  const siteConfig = {
    title: typeof rawConfig.title === 'string' && rawConfig.title.trim()
      ? rawConfig.title.trim()
      : 'MY GALLERY',
    subtitle: typeof rawConfig.subtitle === 'string'
      ? rawConfig.subtitle.trim()
      : 'Photography portfolio · drag to explore, click to open',
    showSubtitle: rawConfig.showSubtitle !== false,
    theme: rawConfig.theme === 'light' ? 'light' : 'dark',
  };
  const lightTheme = siteConfig.theme === 'light';
  const BACKDROP_FOCUS_FILTER = 'blur(3px)';
  const SHADE_FOCUS = lightTheme ? 'rgba(255, 255, 255, 0.48)' : 'rgba(5, 7, 6, 0.27)';
  const SHADOW_FLOAT = lightTheme
    ? '0 17px 28px -15px rgba(25, 30, 28, 0.46)'
    : '0 18px 30px -15px rgba(0, 0, 0, 0.88)';
  const PHOTO_BACKGROUND_FILTER = lightTheme
    ? 'blur(3px) brightness(1.2) contrast(0.82) saturate(0.72)'
    : 'blur(3px) brightness(0.54) contrast(1) saturate(0.82)';
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = motionPreference.matches;
  motionPreference.addEventListener('change', event => { reducedMotion = event.matches; });

  const $ = (selector, root) => (root || document).querySelector(selector);

  const stage = $('#stage');
  const topbar = $('#topbar');
  if (behindChrome) stage.classList.add('behind-chrome');
  const wall = $('#wall');
  const emptyState = $('#emptyState');
  const metaEl = $('#wallMeta');
  const hint = $('#hint');
  const siteTitle = $('#siteTitle');
  const siteSubtitle = $('#siteSubtitle');
  const lightbox = $('#lightbox');
  if (behindChrome) {
    lightbox.classList.add('behind-chrome');
    document.documentElement.classList.add('behind-chrome');
  }
  const focusBackdrop = $('#focusBackdrop');
  const viewerBackdrop = $('#viewerBackdrop');
  if (behindChrome) {
    // The lightbox only spans the visible viewport; keep the shade on the page
    // (the full layout viewport) so the toolbar strip is covered consistently.
    lightbox.parentNode.insertBefore(focusBackdrop, lightbox);
    focusBackdrop.classList.add('behind-chrome');
    lightbox.parentNode.insertBefore(viewerBackdrop, lightbox);
    viewerBackdrop.classList.add('behind-chrome');
  }
  const focusLayer = $('#focusLayer');
  const lbTitle = $('#lbTitle');
  const lbCat = $('#lbCat');
  const lbHdr = $('#lbHdr');
  const lbChips = $('#lbChips');
  const lbInfo = $('#lbInfo');
  const lbDescription = $('#lbDescription');
  const lbPermalink = $('#lbPermalink');
  const lbRating = $('#lbRating');
  const lbRatingStars = lbRating ? Array.from(lbRating.querySelectorAll('.lb-star')) : [];
  const ratings = new Map();

  // HDR capability has two independent parts: the browser must render AVIF
  // gain maps, and the current display must actually be in HDR mode. Chrome/
  // Edge 137+ and Safari 26+ render the gain-map files we build.
  const hdrDisplayQuery = window.matchMedia ? window.matchMedia('(dynamic-range: high)') : null;
  function browserSupportsHdrGainMap() {
    const ua = navigator.userAgent || '';
    if (/Firefox|FxiOS/i.test(ua)) return false;
    const edge = /Edg\/(\d+)/.exec(ua);
    if (edge) return Number(edge[1]) >= 137;
    const chrome = /(?:Chrome|Chromium)\/(\d+)/.exec(ua);
    if (chrome) return Number(chrome[1]) >= 137;
    const safari = /Version\/(\d+)(?:\.\d+)?.*Safari\//.exec(ua);
    if (safari) return Number(safari[1]) >= 26;
    return false;
  }
  const hdrBrowserSupported = browserSupportsHdrGainMap();
  function hdrDisplayActive() {
    return hdrBrowserSupported && !!hdrDisplayQuery && hdrDisplayQuery.matches;
  }
  function updateHdrBadge(item) {
    if (!lbHdr) return;
    const hasHdr = !!(item && typeof item.hdr === 'string' && item.hdr);
    lbHdr.hidden = !hasHdr;
    if (!hasHdr) return;
    const active = hdrDisplayActive();
    lbHdr.textContent = active ? 'HDR' : 'HDR ready';
    lbHdr.title = active ? 'HDR photograph' : 'HDR version available';
  }
  function refreshHdrMode() {
    document.documentElement.classList.toggle('hdr-display', hdrDisplayActive());
    if (activeIndex >= 0 && items[activeIndex]) updateHdrBadge(items[activeIndex]);
  }
  if (hdrDisplayQuery) {
    if (hdrDisplayQuery.addEventListener) hdrDisplayQuery.addEventListener('change', refreshHdrMode);
    else if (hdrDisplayQuery.addListener) hdrDisplayQuery.addListener(refreshHdrMode);
  }
  document.documentElement.classList.toggle('hdr-display', hdrDisplayActive());

  const bundledData = (typeof window.GALLERY_DATA !== 'undefined' && window.GALLERY_DATA) || null;
  const [data, avifSupported] = await Promise.all([
    GalleryCatalog.load(rawConfig.gallerySource || null, bundledData),
    GalleryImages.supportsAvif(),
  ]);
  const allItems = GalleryCatalog.normalize(data);
  const collection = new URLSearchParams(location.search).get('collection');
  const items = collection ? allItems.filter(item => item.category === collection
    || (item.tags || []).includes(collection)) : allItems;
  const storageKey = 'gallery:' + location.pathname;
  let storage = null;
  try { storage = window.sessionStorage; } catch (_) {}
  const savedView = GalleryCatalog.read(storage, storageKey) || {};
  const requestedSeed = Number(new URLSearchParams(location.search).get('seed'));
  const seed = requestedSeed || savedView.seed || (Math.random() * 4294967296 >>> 0);
  const itemById = new Map(items.map((item, index) => [item.id, index]));
  const brickByElement = new WeakMap();
  const hiddenBricks = new Set();
  const imageLoader = GalleryImages.create();
  let mounted = new Map();
  const brickPool = [];
  const wanted = new Map(), semantic = new Map(), keepSources = new Set();
  const foregroundSources = new Map();
  const swipe = GallerySwipe.create();
  let swipeBackdrop = false, swipeNav = false, navigationDirection = 1;
  let detailNavFrame = 0;
  const scene = GalleryScene.create(mode => {
    stage.dataset.mode = mode;
    if (mode !== 'wall' && mode !== 'closing') scheduleDetailNavSync();
  });
  let geometry = null;
  let cameraFlight = null;
  let cameraFrame = null;
  let historyEntry = false;
  let historyUpdating = false;
  let routePending = false;
  let routing = false;
  let closingPromise = null;
  let returnFocus = null;
  let keyboardIndex = 0;
  let saveTimer = null;

  let displayOrder = [];
  let orderPosByItem = [];
  let vw = 0;
  let vh = 0;
  let uiVh = 0;
  let padTop = 0;
  let rowCount = 0;
  let rowH = 0;
  let rowStride = 1;
  let cycleW = 0;
  let pan = 0;
  let laidOut = false;
  let lcpPromoted = false;
  let relayoutQueued = false;
  let layoutDeferred = false;
  let visibilityCheckId = null;
  let lastVisibilityCheck = 0;
  let inertiaId = null;
  let wheelInertiaId = null;
  let wheelVelocity = 0;
  let wheelTargetVelocity = 0;
  let wheelLastFrame = 0;
  let wheelLastInput = 0;
  let interaction = null;
  let dragMoved = false;
  let suppressClickUntil = 0;
  let suppressNavClickUntil = 0;

  let activeIndex = -1;
  let activeOrderPos = -1;
  let activePlacement = null;
  let activeCamera = null;
  let activeOverlay = null;
  let activeOverlayRect = null;
  const VIEWER_MAX_ZOOM = 5;
  const VIEWER_TAP_DELAY = 320;
  const VIEWER_SWITCH_MS = 280;
  const VIEWER_MOTION_MS = 520;
  let viewerOpen = false;
  let viewerZoom = 1;
  let viewerPanX = 0;
  let viewerPanY = 0;
  let viewerFit = null;
  let viewerPointers = new Map();
  let viewerPinch = null;
  let viewerTapTimer = 0;
  let viewerLastTap = null;
  let viewerBackground = null;
  let viewerTransition = null;
  let detailPointer = null;
  let swipePhoto = false;
  let photoLongPress = null;
  let homeAnchorRatio = 0.5;
  let activeSwitchSteps = 0;
  let pendingNavigationSteps = 0;
  let navigationBurstTimer = null;
  let navTargetSteps = 0;
  let navVelocity = 0;
  let navSegment = null;
  let navBuild = null;
  let navRaf = 0;
  let navLastFrame = 0;
  let lightboxWheelDelta = 0;
  let lightboxWheelDirection = 0;
  let lightboxWheelLastInput = 0;
  let closePreparation = null;
  // Coordination memo: the expensive pass only runs when the visible ranges or
  // the semantic state actually change. Pan-only changes refresh the selection.
  let coordinationBase = '';
  let coordinationPan = 0;
  let coordinationDirty = false;
  let coordinating = false;
  let coordinationHiddenRevision = 0;
  let coordinationForegroundRevision = 0;
  let coordinationLayoutGeneration = 0;
  let rangesByCamera = new WeakMap();

  applySiteConfig();

  const collectionSelect = $('#collections');
  if (rawConfig.showCollections) {
    const labels = [...new Set(allItems.flatMap(item => [item.category, ...(item.tags || [])]).filter(Boolean))].sort();
    [['', 'All photographs'], ...labels.map(label => [label, label])].forEach(([value, label]) => {
      const option = document.createElement('option'); option.value = value; option.textContent = label;
      collectionSelect.appendChild(option);
    });
    collectionSelect.value = collection || '';
    collectionSelect.hidden = false;
    collectionSelect.addEventListener('change', () => {
      const url = new URL(location.href); url.hash = '';
      if (collectionSelect.value) url.searchParams.set('collection', collectionSelect.value);
      else url.searchParams.delete('collection');
      location.href = url.href;
    });
  }

  if (!items.length) {
    metaEl.textContent = '0 photographs';
    emptyState.hidden = false;
    return;
  }

  displayOrder = GalleryCatalog.shuffledIndices(items, seed, rawConfig.order === 'curated');
  orderPosByItem = new Array(items.length);
  displayOrder.forEach(function (itemIndex, orderPos) {
    orderPosByItem[itemIndex] = orderPos;
  });
  metaEl.textContent = items.length + ' photographs';

  function applySiteConfig() {
    document.documentElement.dataset.theme = siteConfig.theme;
    siteTitle.textContent = siteConfig.title;
    siteSubtitle.textContent = siteConfig.subtitle;
    siteSubtitle.hidden = !siteConfig.showSubtitle || !siteConfig.subtitle;
    document.title = siteConfig.title + ' · Photography Portfolio';
  }

  /* ---------- Wall layout ---------- */
  // iOS 26's floating tab bar is not included in the CSS viewport units, so
  // 100lvh still stops at the bar. The device screen height does include it;
  // extending the in-flow wall stage that far puts the bottom peek behind the
  // bar while the fixed lightbox keeps using the visible viewport.
  function fitBehindChrome() {
    if (!behindChrome || window.innerWidth > 720) return;
    const fullHeight = Math.max(
      window.innerHeight || 0,
      window.visualViewport ? window.visualViewport.height || 0 : 0,
      window.screen ? window.screen.height || 0 : 0
    );
    if (!fullHeight) return;
    stage.style.height = fullHeight + 'px';
    document.documentElement.style.height = fullHeight + 'px';
    document.body.style.height = fullHeight + 'px';
  }

  function updateViewport() {
    const rect = stage.getBoundingClientRect();
    if (vw !== rect.width || vh !== rect.height) rangesByCamera = new WeakMap();
    vw = rect.width;
    vh = rect.height;
    uiVh = vh;
    if (behindChrome) {
      // The wall can extend under Safari's toolbar, but anything the visitor
      // must tap or read (focus photograph, close button, caption) stays in the
      // visible viewport above it. Different iOS versions expose that height
      // through different sources, so take the smallest reliable one.
      const candidates = [vh];
      if (window.visualViewport && window.visualViewport.height > 0) {
        candidates.push(window.visualViewport.height);
      }
      const box = parseFloat(getComputedStyle(lightbox).height);
      if (Number.isFinite(box) && box > 0) candidates.push(box);
      uiVh = Math.max(1, Math.min.apply(null, candidates));
    }
    return vw > 0 && vh > 0;
  }

  // Deal the catalogue across both axes. Column `c` of row `r` holds
  // displayOrder[(r + c * stride) % count], so the photos visible in one
  // viewport are consecutive along the shuffled catalogue instead of the same
  // sequence shifted per row. The stride is the smallest one that keeps every
  // row a full permutation (coprime with the count) and, when the catalogue is
  // large enough, keeps the row windows from overlapping in that viewport.
  function chooseRowStride(widths) {
    const count = widths.length;
    if (count < 2) return 1;
    const totalRows = rowCount + 2;
    const average = widths.reduce((sum, width) => sum + width, 0) / count;
    const visibleColumns = Math.max(1, Math.ceil(vw / Math.max(1, average + GAP)) + 3);
    const limit = visibleColumns > 1
      ? Math.floor((count - totalRows) / (visibleColumns - 1))
      : count;
    for (let stride = totalRows; stride <= limit; stride++) {
      if (GalleryLayout.gcd(stride, count) === 1) return stride;
    }
    // The catalogue is too small for a duplicate-free viewport; still spread
    // the rows instead of stacking shifted copies of one sequence.
    for (let stride = totalRows; stride <= totalRows + count; stride++) {
      if (GalleryLayout.gcd(stride, count) === 1) return stride;
    }
    return 1;
  }

  function layout(preserveCloseCover) {
    if (scene.mode !== 'wall' || !updateViewport()) return;

    if (!preserveCloseCover) invalidateCloseCover();
    emptyState.hidden = true;
    clearHiddenBricks();
    const anchor = laidOut ? captureAnchor() : savedView.anchor;

    const layoutHeight = behindChrome && uiVh ? uiVh : vh;
    padTop = Math.min(104, Math.max(64, Math.round(layoutHeight * 0.115)));
    const edgePeek = Math.min(54, Math.max(30, Math.round(layoutHeight * 0.055)));
    // In the behind-chrome mode the real, clickable rows stop at the visible
    // viewport; the decorative peek row starts there and continues under
    // Safari's toolbar, so nothing tappable hides behind the browser chrome.
    const bottomReserve = behindChrome ? GAP : PAD_BOTTOM + edgePeek + GAP;
    const availableHeight = Math.max(
      MIN_ROW_H,
      layoutHeight - padTop - bottomReserve
    );
    const desiredRowHeight = Math.min(300, Math.max(140, availableHeight / 4.2));
    let rows;

    if (items.length <= 2) rows = 1;
    else if (items.length <= 6) rows = Math.min(items.length, Math.max(1, Math.ceil(items.length / 2)));
    else rows = Math.min(items.length, Math.max(2, Math.round(availableHeight / desiredRowHeight)));

    const rowCap = Math.max(1, Math.floor((availableHeight + GAP) / (MIN_ROW_H + GAP)));
    rowCount = Math.max(1, Math.min(rows, rowCap));
    rowH = (availableHeight - (rowCount - 1) * GAP) / rowCount;

    const widths = displayOrder.map(function (itemIndex) {
      return Math.max(40, itemAspect(items[itemIndex]) * rowH);
    });
    rowStride = chooseRowStride(widths);
    const rowPhase = value => GalleryLayout.mod(value * 0.37 + 0.13, 1);
    const rowDefinitions = [{
      row: -1,
      y: padTop - GAP - rowH,
      offset: -1,
      stride: rowStride,
      phase: rowPhase(-1),
      decorative: true,
    }];
    for (let row = 0; row < rowCount; row++) {
      rowDefinitions.push({
        row: row,
        y: padTop + row * (rowH + GAP),
        offset: row,
        stride: rowStride,
        phase: rowPhase(row),
        decorative: false,
      });
    }
    rowDefinitions.push({
      row: rowCount,
      y: padTop + rowCount * (rowH + GAP),
      offset: rowCount,
      stride: rowStride,
      phase: rowPhase(rowCount),
      decorative: true,
    });

    mounted.forEach(recycleBrick);
    mounted.clear();
    geometry = GalleryLayout.create(widths, rowDefinitions, rowH, GAP, PAD_X);
    rangesByCamera = new WeakMap();
    cycleW = geometry.cycleWidth;
    coordinationLayoutGeneration++;
    // Only the viewport is a paint surface; children retain logical wall coordinates.
    wall.style.width = vw + 'px';
    wall.style.height = vh + 'px';
    pan = -cycleW - (geometry.maxPhase || 0) - PAD_X;
    if (anchor && itemById.has(anchor.id)) {
      const brick = geometry.copy(0, orderPosByItem[itemById.get(anchor.id)], 1);
      pan = vw * (anchor.screen ?? 0.5) - brick.x - brick.w * (anchor.fraction ?? 0.5);
    }
    laidOut = true;
    applyPan();
    ensureVisibleForCameras([normalCamera()]);
    updateTopbarFade();
    promoteLcpCandidate();
  }

  function promoteLcpCandidate() {
    if (lcpPromoted || !mounted.size) return;
    lcpPromoted = true;
    const viewHeight = uiVh || vh;
    let best = null, bestArea = 0;
    mounted.forEach(function (brick) {
      const left = brick.x + pan;
      const area = Math.max(0, Math.min(left + brick.w, vw) - Math.max(left, 0))
        * Math.max(0, Math.min(brick.y + brick.h, viewHeight) - Math.max(brick.y, 0));
      if (area > bestArea) { bestArea = area; best = brick; }
    });
    if (best && best.src) imageLoader.load(best.src, 0).catch(function () {});
  }

  function updateTopbarFade() {
    if (!geometry) return;
    const fadeBottom = Math.max(0, Math.round(padTop - GAP));
    document.documentElement.style.setProperty('--topbar-fade', fadeBottom + 'px');
    const brand = $('.brand');
    if (brand) {
      const rect = brand.getBoundingClientRect();
      const cut = Math.max(0, Math.round(rect.bottom + 54 - fadeBottom));
      brand.style.setProperty('--brand-mask-cut', cut + 'px');
    }
  }

  function captureAnchor() {
    if (!geometry) return null;
    const worldX = vw / 2 - pan;
    const rowCenter = padTop + rowH / 2;
    const candidates = geometry.query(worldX - rowH * 10, worldX + rowH * 10, rowCenter, rowCenter);
    const brick = candidates.reduce((best, b) => !best || Math.abs(b.x + b.w / 2 - worldX)
      < Math.abs(best.x + best.w / 2 - worldX) ? b : best, null);
    return brick ? { id: items[displayOrder[brick.orderPos]].id,
      fraction: (worldX - brick.x) / brick.w, screen: 0.5 } : null;
  }

  function rememberView() {
    GalleryCatalog.write(storage, storageKey, { seed, anchor: captureAnchor() });
  }

  function itemAspect(item) {
    if (item && item.width > 0 && item.height > 0) return item.width / item.height;
    return 1;
  }

  function normalizedPan(value) {
    if (!cycleW) return value;
    return -cycleW - GalleryLayout.mod(-value - cycleW, cycleW);
  }

  // Move the logical wall by whole cycles while keeping every mounted node and
  // its decoded image. Periodic content makes this visually identical to a
  // rebuild, without the placeholder flash that a remount causes.
  function shiftWallCycles(cycles) {
    if (!cycles || !cycleW || !mounted.size) return;
    const stride = cycles * cycleW;
    const ordinalStep = cycles * items.length;
    const rekeyed = new Map();
    mounted.forEach(function (brick) {
      brick.ordinal += ordinalStep;
      brick.cycle = Math.floor(brick.ordinal / items.length);
      brick.x += stride;
      brick.key = brick.row + ':' + brick.ordinal;
      brick.el.dataset.cycle = brick.cycle;
      brick.el.style.left = brick.x + 'px';
      rekeyed.set(brick.key, brick);
    });
    mounted = rekeyed;
    if (activePlacement) activePlacement = { brick: activePlacement.brick, x: activePlacement.x + stride };
    coordinationDirty = true;
  }

  function applyPan() {
    pan = normalizedPan(pan);
    wall.style.transform = cameraTransform(normalCamera());
  }

  function setPan(nextPan) {
    invalidateCloseCover();
    const target = normalizedPan(nextPan);
    if (cycleW) {
      const cycles = Math.round((nextPan - target) / cycleW);
      if (cycles) shiftWallCycles(cycles);
    }
    pan = target;
    applyPan();
    scheduleVisibilityCheck();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(rememberView, 180);
  }

  function normalCamera() {
    return { tx: pan, ty: 0, scale: 1 };
  }

  /* ---------- Infinite dragging ---------- */
  function pointFromEvent(event, touch) {
    const point = touch ? (event.touches[0] || event.changedTouches[0]) : event;
    return point ? { x: point.clientX, y: point.clientY } : null;
  }

  function interactionTime(event) {
    const stamp = event && event.timeStamp;
    const now = performance.now();
    return Number.isFinite(stamp) && stamp > 0 && Math.abs(stamp - now) < 5000 ? stamp : now;
  }

  function beginInteraction(event, touch) {
    if (scene.mode !== 'wall') return;
    if (!touch && event.button !== 0) return;
    const point = pointFromEvent(event, touch);
    if (!point) return;
    stopInertia();
    stopWheelInertia();
    const now = interactionTime(event);
    interaction = {
      startX: point.x,
      startPan: pan,
      samples: [{ x: point.x, time: now }],
      brick: brickAtPoint(event.target, point.x, point.y),
    };
    dragMoved = false;
    if (touch && event.cancelable) event.preventDefault();
  }

  function moveInteraction(event, touch) {
    if (!interaction) return;
    const point = pointFromEvent(event, touch);
    if (!point) return;
    const deltaX = point.x - interaction.startX;
    const now = interactionTime(event);
    interaction.samples.push({ x: point.x, time: now });
    while (interaction.samples.length > 2 && now - interaction.samples[0].time > FLING_SAMPLE_MS) {
      interaction.samples.shift();
    }

    if (Math.abs(deltaX) > CLICK_MAX_MOVE && !dragMoved) {
      dragMoved = true;
      stage.classList.add('panning');
    }
    if (dragMoved) {
      if (touch && event.cancelable) event.preventDefault();
      setPan(interaction.startPan + deltaX);
    }
  }

  function releaseVelocity(samples, x, now) {
    if (!samples || samples.length < 2) return 0;
    const last = samples[samples.length - 1];
    // A finger that rests before lifting should not fling.
    if (now - last.time > FLING_STALE_MS) return 0;
    let endX = x;
    let endTime = now;
    if (now - last.time < 2) { endX = last.x; endTime = last.time; }
    let first = samples[0];
    for (let index = 0; index < samples.length; index++) {
      if (endTime - samples[index].time <= FLING_END_WINDOW_MS) { first = samples[index]; break; }
    }
    const elapsed = endTime - first.time;
    if (elapsed < 8) return 0;
    return (endX - first.x) / elapsed;
  }

  function endInteraction(event, touch) {
    if (!interaction) return;
    const completed = interaction;
    interaction = null;
    stage.classList.remove('panning');
    suppressClickUntil = performance.now() + (touch ? 500 : 220);

    if (!dragMoved) {
      const element = completed.brick
        || (event.target && event.target.closest ? event.target.closest('.brick') : null);
      dragMoved = false;
      if (element) openPhoto(parseInt(element.dataset.i, 10), element);
      return;
    }

    dragMoved = false;
    const point = pointFromEvent(event, touch);
    const now = interactionTime(event);
    const velocity = releaseVelocity(completed.samples,
      point ? point.x : completed.samples[completed.samples.length - 1].x, now);
    startInertia(velocity);
  }

  function startInertia(velocity) {
    stopInertia();
    if (reducedMotion) return;
    let currentVelocity = Math.max(-FLING_MAX_VELOCITY, Math.min(FLING_MAX_VELOCITY, velocity || 0));
    if (Math.abs(currentVelocity) < FLING_MIN_VELOCITY) return;
    let lastTime = performance.now();
    const step = function (now) {
      const deltaTime = Math.min(FLING_FRAME_MAX, Math.max(0, now - lastTime));
      lastTime = now;
      if (deltaTime > 0) setPan(pan + currentVelocity * deltaTime);
      currentVelocity *= Math.exp(-deltaTime / FLING_TIME_CONSTANT);
      if (Math.abs(currentVelocity) > FLING_MIN_VELOCITY) inertiaId = requestAnimationFrame(step);
      else inertiaId = null;
    };
    inertiaId = requestAnimationFrame(step);
  }

  function stopInertia() {
    if (!inertiaId) return;
    cancelAnimationFrame(inertiaId);
    inertiaId = null;
  }

  function wheelDeltaInPixels(event) {
    let delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= vh || window.innerHeight;
    return Math.max(-160, Math.min(160, delta));
  }

  function beginWheelMotion(event) {
    if (scene.mode !== 'wall' || event.ctrlKey) return;
    const delta = wheelDeltaInPixels(event);
    if (!delta) return;
    if (event.cancelable) event.preventDefault();

    stopInertia();
    if (reducedMotion) {
      setPan(pan - delta * 0.8);
      return;
    }

    const impulse = -delta * WHEEL_INPUT_SCALE;
    if (wheelTargetVelocity * impulse < 0) wheelTargetVelocity *= 0.28;
    wheelTargetVelocity = Math.max(
      -WHEEL_SPEED_LIMIT,
      Math.min(WHEEL_SPEED_LIMIT, wheelTargetVelocity + impulse)
    );
    wheelLastInput = performance.now();

    if (!wheelInertiaId) {
      wheelLastFrame = wheelLastInput;
      wheelInertiaId = requestAnimationFrame(stepWheelMotion);
    }
  }

  function beginLightboxWheelNavigation(event) {
    if (viewerOpen) {
      const info = event.target.closest && event.target.closest('#lbInfo');
      if (info || event.ctrlKey) return;
      const delta = wheelDeltaInPixels(event);
      if (!delta) return;
      if (event.cancelable) event.preventDefault();
      clearViewerTapTimer();
      viewerLastTap = null;
      zoomViewerAt(event.clientX, event.clientY,
        viewerZoom * Math.exp(-delta * 0.0016));
      return;
    }
    const info = event.target.closest && event.target.closest('#lbInfo');
    if (info && info.scrollHeight > info.clientHeight) return;
    if ((scene.mode !== 'focused' && scene.mode !== 'switching') || event.ctrlKey) return;
    const delta = wheelDeltaInPixels(event);
    if (!delta) return;
    if (event.cancelable) event.preventDefault();

    const now = performance.now();
    const direction = delta > 0 ? 1 : -1;
    if (now - lightboxWheelLastInput > LIGHTBOX_WHEEL_GAP_MS
      || direction !== lightboxWheelDirection) {
      lightboxWheelDelta = 0;
    }
    lightboxWheelLastInput = now;
    lightboxWheelDirection = direction;
    lightboxWheelDelta += Math.abs(delta);

    if (lightboxWheelDelta < LIGHTBOX_WHEEL_STEP) return;
    lightboxWheelDelta %= LIGHTBOX_WHEEL_STEP;
    requestNavigation(direction);
  }

  function stepWheelMotion(now) {
    if (scene.mode !== 'wall') {
      stopWheelInertia();
      return;
    }

    const deltaTime = Math.min(34, Math.max(1, now - wheelLastFrame));
    wheelLastFrame = now;
    const accelerationBlend = 1 - Math.exp(-deltaTime / 68);
    wheelVelocity += (wheelTargetVelocity - wheelVelocity) * accelerationBlend;

    if (now - wheelLastInput > 52) {
      wheelTargetVelocity *= Math.exp(-deltaTime / 145);
    }
    wheelVelocity *= Math.exp(-deltaTime / 560);
    setPan(pan + wheelVelocity * deltaTime);

    if (Math.abs(wheelVelocity) > 0.012 || Math.abs(wheelTargetVelocity) > 0.012) {
      wheelInertiaId = requestAnimationFrame(stepWheelMotion);
    } else {
      wheelInertiaId = null;
      wheelVelocity = 0;
      wheelTargetVelocity = 0;
    }
  }

  function stopWheelInertia() {
    if (wheelInertiaId) cancelAnimationFrame(wheelInertiaId);
    wheelInertiaId = null;
    wheelVelocity = 0;
    wheelTargetVelocity = 0;
  }

  function brickAtPoint(target, x, y) {
    const direct = target && target.closest ? target.closest('.brick') : null;
    if (direct) return direct;
    const hit = document.elementFromPoint(x, y);
    return hit && hit.closest ? hit.closest('.brick') : null;
  }

  stage.addEventListener('pointerdown', event => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    beginInteraction(event, false);
    if (interaction) {
      interaction.pointerId = event.pointerId;
      try { stage.setPointerCapture(event.pointerId); } catch (_) {}
    }
  });
  stage.addEventListener('pointermove', event => {
    if (interaction && event.pointerId === interaction.pointerId) moveInteraction(event, false);
  });
  stage.addEventListener('pointerup', event => {
    if (!interaction || event.pointerId !== interaction.pointerId) return;
    endInteraction(event, false);
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
  });
  function cancelPointer() {
    interaction = null; dragMoved = false;
    stage.classList.remove('panning');
  }
  stage.addEventListener('pointercancel', cancelPointer);
  stage.addEventListener('lostpointercapture', cancelPointer);
  stage.addEventListener('wheel', beginWheelMotion, { passive: false });
  stage.addEventListener('click', event => {
    if (scene.mode !== 'wall' || performance.now() < suppressClickUntil) return;
    const element = event.target.closest('.brick');
    if (element) openPhoto(Number(element.dataset.i), element);
  });

  /* ---------- Image loading ---------- */
  function wallSourceForItem(item, size) {
    return GalleryImages.source(item, (size || rowH * itemAspect(item)) * (window.devicePixelRatio || 1), false, avifSupported);
  }

  function mountBrick(spec) {
    if (mounted.has(spec.key)) return mounted.get(spec.key);
    const brick = { ...spec, itemIdx: displayOrder[spec.orderPos] };
    const recycled = brickPool.pop();
    const element = recycled ? recycled.el : document.createElement('div');
    const image = recycled ? recycled.img : document.createElement('img');
    brick.el = element; brick.img = image;
    element.className = 'brick ready' + (brick.decorative ? ' decorative' : '');
    Object.assign(element.dataset, { i: brick.itemIdx, orderPos: brick.orderPos, row: brick.row, cycle: brick.cycle });
    Object.assign(element.style, { width: brick.w + 'px', height: brick.h + 'px',
      left: brick.x + 'px', top: brick.y + 'px', background: tone(brick.itemIdx) });
    if (!recycled) {
      element.setAttribute('role', 'button');
      image.alt = ''; image.draggable = false; image.decoding = 'async';
      element.appendChild(image);
    }
    element.setAttribute('aria-label', items[brick.itemIdx].title || 'Untitled');
    element.tabIndex = -1;
    element.setAttribute('aria-hidden', 'true');
    wall.appendChild(element);
    mounted.set(brick.key, brick); brickByElement.set(element, brick);
    if (!coordinating) coordinationDirty = true;
    const src = wallSourceForItem(items[brick.itemIdx], Math.max(brick.w, brick.h));
    brick.src = src;
    imageLoader.load(src, 1).catch(error => {
      if (error.name === 'AbortError' || brickByElement.get(element) !== brick) throw error;
      brick.src = items[brick.itemIdx].file;
      return imageLoader.load(brick.src, 1);
    }).then(loaded => {
      if (brickByElement.get(element) !== brick) return;
      image.src = loaded.currentSrc || loaded.src;
      image.classList.add('in');
    }).catch(error => {
      if (brickByElement.get(element) === brick && error.name !== 'AbortError') element.classList.add('image-unavailable');
    });
    return brick;
  }

  function recycleBrick(brick) {
    brickByElement.delete(brick.el);
    brick.el.remove();
    brick.img.removeAttribute('src');
    brick.img.className = '';
    // Bound detached nodes as well as mounted nodes. Async callbacks check ownership.
    if (brickPool.length < 32) brickPool.push(brick);
  }

  // Camera poses are immutable. Pinned endpoints share their row ranges
  // across all frames of a flight; a resize or new layout invalidates them.
  function collectVisibleRanges(camera) {
    const cached = rangesByCamera.get(camera);
    if (cached) return cached;
    const scale = Math.max(0.01, camera.scale);
    const margin = vw * PREFETCH / scale;
    const left = -camera.tx / scale - margin;
    const right = (vw - camera.tx) / scale + margin;
    const top = -camera.ty / scale - rowH;
    const bottom = (vh - camera.ty) / scale + rowH;
    const ranges = { rows: [], signature: '' };
    geometry.visitRanges(left, right, top, bottom, function (row, first, last) {
      ranges.rows.push({ row, first, last });
      ranges.signature += row + ':' + first + '-' + last + ',';
    });
    rangesByCamera.set(camera, ranges);
    return ranges;
  }

  function coordinationBaseKey(ranges) {
    const parts = [coordinationLayoutGeneration, coordinationHiddenRevision,
      coordinationForegroundRevision, Math.round(vw) + 'x' + Math.round(vh),
      keyboardIndex, activeIndex,
      activePlacement ? activePlacement.brick.key : ''];
    ranges.forEach(range => parts.push(range.signature));
    const focused = brickByElement.get(document.activeElement);
    parts.push(focused ? focused.key : '');
    const returning = brickByElement.get(returnFocus);
    parts.push(returning ? returning.key : '');
    const interacting = interaction && interaction.brick ? brickByElement.get(interaction.brick) : null;
    parts.push(interacting ? interacting.key : '');
    return parts.join('|');
  }

  function updateSemanticSelection() {
    semantic.clear();
    mounted.forEach(brick => {
      if (brick.decorative) return;
      const previous = semantic.get(brick.itemIdx);
      if (!previous || Math.abs(brick.x + pan + brick.w / 2 - vw / 2)
        < Math.abs(previous.x + pan + previous.w / 2 - vw / 2)) semantic.set(brick.itemIdx, brick);
    });
    const keyboardBrick = semantic.get(keyboardIndex) || semantic.values().next().value;
    mounted.forEach(brick => {
      const hidden = semantic.get(brick.itemIdx) !== brick;
      if (hidden !== brick.el.hasAttribute('aria-hidden')) {
        if (hidden) brick.el.setAttribute('aria-hidden', 'true');
        else brick.el.removeAttribute('aria-hidden');
      }
      const tabIndex = brick === keyboardBrick ? 0 : -1;
      if (brick.el.tabIndex !== tabIndex) brick.el.tabIndex = tabIndex;
    });
  }

  function ensureVisibleForCameras(cameras) {
    if (!geometry || !cameras.length) return;
    const ranges = cameras.map(collectVisibleRanges);
    const base = coordinationBaseKey(ranges);
    if (!coordinationDirty && base === coordinationBase) {
      if (pan === coordinationPan) return;
      // Only the pan moved inside the same set of cells: refresh which copy is
      // exposed to keyboard and assistive technology, but skip the rebuild.
      updateSemanticSelection();
      coordinationPan = pan;
      return;
    }
    coordinationBase = base;
    coordinationPan = pan;
    coordinationDirty = false;
    coordinating = true;
    try {
      wanted.clear();
      for (const range of ranges) {
        for (const { row, first, last } of range.rows) {
          for (let ordinal = first; ordinal <= last; ordinal++) {
            const key = row + ':' + ordinal;
            if (!wanted.has(key)) wanted.set(key, mounted.get(key) || geometry.at(row, ordinal));
          }
        }
      }
      hiddenBricks.forEach(brick => wanted.set(brick.key, brick));
      if (activePlacement) wanted.set(activePlacement.brick.key, activePlacement.brick);
      if (interaction && interaction.brick) {
        const brick = brickByElement.get(interaction.brick);
        if (brick) wanted.set(brick.key, brick);
      }
      const focused = brickByElement.get(document.activeElement);
      if (focused) wanted.set(focused.key, focused);
      const returning = brickByElement.get(returnFocus);
      if (returning) wanted.set(returning.key, returning);
      mounted.forEach((brick, key) => {
        if (!wanted.has(key)) { recycleBrick(brick); mounted.delete(key); }
      });
      wanted.forEach(mountBrick);
      updateSemanticSelection();
      pruneImages();
    } finally {
      coordinating = false;
    }
  }

  function pruneImages() {
    // Computing the active detail size reads the caption's layout. Ready
    // images are evicted by the LRU, so an idle loader needs no keep list.
    if (!imageLoader.hasPending()) return;
    keepSources.clear();
    mounted.forEach(brick => keepSources.add(brick.src));
    foregroundSources.forEach((count, src) => keepSources.add(src));
    if (activeIndex >= 0) keepSources.add(detailSource(activeIndex));
    imageLoader.prune(keepSources);
  }

  function prepareWallForCameras(cameras) {
    ensureVisibleForCameras(cameras);
    // Background fetches never block an input or a camera transition.
    return Promise.resolve();
  }

  function scheduleVisibilityCheck() {
    if (visibilityCheckId) return;
    const now = performance.now();
    const wait = Math.max(0, 64 - (now - lastVisibilityCheck));
    const run = function () {
      visibilityCheckId = requestAnimationFrame(function () {
        visibilityCheckId = null;
        lastVisibilityCheck = performance.now();
        if (scene.mode === 'wall') ensureVisibleForCameras([normalCamera()]);
      });
    };
    if (wait) visibilityCheckId = setTimeout(run, wait);
    else run();
  }

  function detailSource(index) {
    const metrics = focusMetrics();
    const aspect = itemAspect(items[index]);
    const height = Math.min(metrics.maxHeight, metrics.maxWidth / aspect);
    return GalleryImages.source(items[index], Math.max(height, height * aspect) * (window.devicePixelRatio || 1), true, avifSupported);
  }

  // Detail view only: the wall keeps an SDR image, and the focused overlay
  // upgrades to the AVIF with an HDR gain map when the build produced one.
  function hdrSource(index) {
    const item = items[index];
    return item && typeof item.hdr === 'string' && item.hdr ? item.hdr : null;
  }

  // Start the HDR fetch as soon as a photograph is chosen, so the SDR→HDR
  // reveal can happen while the camera is already flying instead of after it.
  const hdrPreloads = new Map();
  function clearHdrPreload(src, image) {
    hdrPreloads.delete(src);
    if (!image) return;
    image.onload = image.onerror = null;
    image.removeAttribute('src');
  }
  function clearHdrPreloads() {
    for (const [src, image] of hdrPreloads) clearHdrPreload(src, image);
    hdrPreloads.clear();
  }
  function preloadHdr(index) {
    const src = hdrSource(index);
    if (!src || hdrPreloads.has(src)) return;
    // Keep only the most recent pending preloads: rapid navigation must not
    // leave a queue of full-resolution HDR decodes behind.
    while (hdrPreloads.size >= 2) {
      const [oldSrc, oldImage] = hdrPreloads.entries().next().value;
      clearHdrPreload(oldSrc, oldImage);
    }
    const image = new Image();
    image.decoding = 'async';
    const release = function () { clearHdrPreload(src, image); };
    image.onload = release;
    image.onerror = release;
    hdrPreloads.set(src, image);
    image.src = src;
  }

  function cancelledImageError() {
    return Object.assign(new Error('Scene cancelled'), { name: 'AbortError' });
  }

  function loadForeground(src, signal) {
    if (signal && signal.aborted) return Promise.reject(cancelledImageError());
    foregroundSources.set(src, (foregroundSources.get(src) || 0) + 1);
    coordinationForegroundRevision++;
    let released = false;
    // Releases the loader's last consumer as soon as the scene is cancelled, so
    // the loader may drop the request instead of waiting for it to finish.
    const release = () => {
      if (released) return;
      released = true;
      const remaining = foregroundSources.get(src) - 1;
      if (remaining) foregroundSources.set(src, remaining);
      else foregroundSources.delete(src);
      coordinationForegroundRevision++;
    };
    const onAbort = () => release();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    return imageLoader.load(src, 0).finally(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      release();
    });
  }

  function sceneStart(mode) { swipe.reset(); return scene.begin(mode); }

  function previewPhoto(index, sourceBrick) {
    if (sourceBrick && sourceBrick.img.complete && sourceBrick.img.naturalWidth) return Promise.resolve(sourceBrick.img);
    const signal = scene.signal;
    return new Promise((resolve, reject) => {
      const abort = () => reject(new Error('Scene cancelled'));
      signal.addEventListener('abort', abort, { once: true });
      loadForeground(wallSourceForItem(items[index]), signal)
        .catch(error => {
          if (signal.aborted || error.name === 'AbortError') throw error;
          return loadForeground(detailSource(index), signal);
        }).then(resolve, reject)
        .finally(() => signal.removeEventListener('abort', abort));
    });
  }

  function upgradeOverlay(overlay, index) {
    const hdr = hdrSource(index);
    if (hdr) {
      if (overlay.hdrFailed) { upgradeOverlaySdr(overlay, index); return; }
      if (overlay.querySelector('img.focus-hdr')) return;
      // Put the HDR bitmap underneath the SDR image and fade the SDR layer
      // away. Keeping the HDR image at full opacity lets Safari render its
      // extended range for the whole transition instead of only at the end.
      const layer = document.createElement('img');
      layer.className = 'focus-hdr';
      layer.alt = '';
      layer.draggable = false;
      layer.decoding = 'async';
      layer.addEventListener('error', function () {
        overlay.hdrFailed = true;
        layer.removeAttribute('src');
        layer.remove();
        if (overlay.isConnected && !overlay.classList.contains('is-hdr-closing')) {
          upgradeOverlaySdr(overlay, index);
        }
      }, { once: true });
      layer.addEventListener('load', function () {
        if (!overlay.isConnected) return;
        if (overlay.classList.contains('is-hdr-closing')) return;
        // Fade the SDR layer away as soon as the HDR bitmap is ready, so the
        // reveal runs during the opening/switch flight instead of after it.
        requestAnimationFrame(function () {
          if (overlay.isConnected && !overlay.classList.contains('is-hdr-closing')) {
            overlay.classList.add('is-hdr-applied');
          }
        });
      }, { once: true });
      overlay.appendChild(layer);
      layer.src = hdr;
      return;
    }
    upgradeOverlaySdr(overlay, index);
  }

  function upgradeOverlaySdr(overlay, index) {
    const src = detailSource(index);
    const signal = scene.signal;
    const previous = overlay.sdrRequest;
    if (previous && previous.src === src && (previous.applied || previous.signal === signal)) return;
    // Resizing often selects the same variant. Share its pending decode and
    // let only the most recently selected variant replace the preview.
    const request = { src, signal, applied: false };
    overlay.sdrRequest = request;
    const current = () => overlay.isConnected && overlay.sdrRequest === request;
    loadDetailImage(src, signal).then(function (url) {
      if (!current()) { URL.revokeObjectURL(url); return; }
      if (!overlay.detailUrls) overlay.detailUrls = new Set();
      overlay.detailUrls.add(url);
      revealDetailLayer(overlay, request, url, true);
    }).catch(function (error) {
      if (!current()) return;
      if (error && error.name === 'AbortError') { overlay.sdrRequest = null; return; }
      // file:// pages and servers that refuse the fetch keep working through
      // the loader; that path holds a decoded image, but only as a fallback.
      loadForeground(src, signal).then(function (image) {
        if (!current()) return;
        revealDetailLayer(overlay, request, image.currentSrc || image.src, false);
      }).catch(function (fallback) {
        if (!current()) return;
        overlay.sdrRequest = null;
        if (fallback && fallback.name === 'AbortError') return;
        $('#lbStatus').textContent = 'Full resolution unavailable; showing preview.';
      });
    });
  }

  function revealDetailLayer(overlay, request, src, revoke) {
    const image = overlay.querySelector('img');
    if (!image || !overlay.isConnected || overlay.sdrRequest !== request) {
      if (revoke) {
        URL.revokeObjectURL(src);
        if (overlay.detailUrls) overlay.detailUrls.delete(src);
      }
      return;
    }
    const layer = document.createElement('img');
    layer.className = 'focus-detail';
    layer.alt = '';
    layer.setAttribute('aria-hidden', 'true');
    layer.draggable = false;
    layer.decoding = 'async';
    layer.src = src;
    overlay.appendChild(layer);
    let timer = 0;
    let finished = false;
    const finish = function () {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (!overlay.isConnected || overlay.sdrRequest !== request) {
        layer.remove();
        if (revoke) {
          URL.revokeObjectURL(src);
          if (overlay.detailUrls) overlay.detailUrls.delete(src);
        }
        return;
      }
      image.src = src;
      overlay.querySelectorAll('img.focus-detail').forEach(function (element) {
        if (element !== layer) element.remove();
      });
      if (overlay.detailUrls) {
        overlay.detailUrls.forEach(function (oldUrl) {
          if (oldUrl === src) return;
          retireObjectUrl(oldUrl, image);
          overlay.detailUrls.delete(oldUrl);
        });
      }
      layer.remove();
      request.applied = true;
    };
    const wait = duration(DETAIL_FADE_MS);
    if (!wait) {
      layer.style.opacity = '1';
      finish();
      return;
    }
    requestAnimationFrame(function () {
      if (!overlay.isConnected || overlay.sdrRequest !== request) {
        finish();
        return;
      }
      layer.classList.add('is-visible');
      timer = setTimeout(finish, DETAIL_FADE_MS + 30);
    });
  }

  // The detail bitmap of a photograph is transient: it is fetched as a blob,
  // used by the floating overlay, and released with the overlay instead of
  // staying in the browser's URL-keyed image cache for the rest of the session.
  function loadDetailImage(src, signal) {
    if (signal && signal.aborted) return Promise.reject(cancelledImageError());
    return fetch(src, { credentials: 'same-origin', signal: signal, priority: 'high' }).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.blob();
    }).then(function (blob) {
      const url = URL.createObjectURL(blob);
      const image = new Image();
      image.decoding = 'async';
      return new Promise(function (resolve, reject) {
        let settled = false;
        const cleanup = function () {
          image.onload = image.onerror = null;
          if (signal) signal.removeEventListener('abort', onAbort);
        };
        const onAbort = function () {
          if (settled) return;
          settled = true;
          cleanup();
          URL.revokeObjectURL(url);
          reject(cancelledImageError());
        };
        if (signal && signal.aborted) { onAbort(); return; }
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        image.onload = function () {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(url);
        };
        image.onerror = function () {
          if (settled) return;
          settled = true;
          cleanup();
          URL.revokeObjectURL(url);
          reject(new Error('Image decode failed'));
        };
        image.src = url;
      });
    });
  }

  function releaseOverlayDetail(overlay) {
    if (!overlay || !overlay.detailUrls) return;
    overlay.detailUrls.forEach(function (url) { URL.revokeObjectURL(url); });
    overlay.detailUrls.clear();
  }

  function retireObjectUrl(url, image) {
    if (!url) return;
    const revoke = function () { URL.revokeObjectURL(url); };
    if (image && image.decode) image.decode().then(revoke, revoke);
    else requestAnimationFrame(revoke);
  }

  function disposeOverlay(overlay) {
    if (!overlay) return;
    detachOverlayLoading(overlay);
    // Detach the decoded surfaces before dropping the nodes; Safari otherwise
    // keeps full-resolution HDR/detail tiles alive after long sessions.
    overlay.querySelectorAll('img').forEach(function (image) {
      image.removeAttribute('src');
      image.removeAttribute('srcset');
    });
    releaseOverlayDetail(overlay);
    overlay.remove();
  }

  /* ---------- Camera geometry ---------- */
  function cameraTransform(camera) {
    return 'translate3d(' + camera.tx + 'px,' + camera.ty + 'px,0) scale(' + camera.scale + ')';
  }

  function focusMetrics() {
    const compact = vw <= 720;
    const topInset = compact ? 24 : 44;
    // Measure the actual title+EXIF content, not the anchored .lb-info box:
    // that box stretches down to the lightbox bottom and would feed the photo's
    // own height back into the measurement.
    const titleRow = lbTitle.parentElement;
    const contentTop = titleRow ? titleRow.getBoundingClientRect().top : 0;
    const contentBottom = lbChips ? lbChips.getBoundingClientRect().bottom : 0;
    const infoContent = contentBottom > contentTop ? contentBottom - contentTop : 0;
    const bottomInset = Math.max(compact ? 104 : 138, infoContent + 12);
    const viewHeight = uiVh || vh;
    const centerY = viewHeight / 2;
    const topRoom = centerY - topInset;
    const bottomRoom = viewHeight - centerY - bottomInset;
    const maxHeight = Math.max(180, Math.min(topRoom, bottomRoom) * 2);
    return {
      centerX: vw / 2,
      centerY: centerY,
      maxWidth: Math.min(vw * (compact ? 0.88 : 0.9), 1520),
      maxHeight: maxHeight,
    };
  }

  // Park the information block in the space below the settled photograph and
  // let its content sit in the vertical centre of that space.
  function anchorLightboxInfo(rect) {
    if (!lbInfo || !rect) return;
    lbInfo.style.top = viewerOpen
      ? 'auto'
      : Math.max(0, Math.round(rect.top + rect.height + 12)) + 'px';
    if (lbRating) {
      const compact = vw <= 720;
      if (viewerOpen) {
        lbRating.style.top = (compact ? 50 : 58) + 'px';
        return;
      }
      const topbarBottom = (compact ? 12 : 22) + 44;
      const photoTop = Math.max(topbarBottom + 8, rect.top);
      const center = Math.max(topbarBottom + 20, Math.min(photoTop - 20, (topbarBottom + photoTop) / 2));
      lbRating.style.top = Math.round(center) + 'px';
    }
  }

  function viewerFitRectFor(index) {
    const aspect = Math.max(0.0001, itemAspect(items[index]));
    const width = vw || window.innerWidth;
    const height = uiVh || vh || window.innerHeight;
    let fitWidth = width;
    let fitHeight = width / aspect;
    if (fitHeight > height) {
      fitHeight = height;
      fitWidth = height * aspect;
    }
    return {
      left: (width - fitWidth) / 2,
      top: (height - fitHeight) / 2,
      width: fitWidth,
      height: fitHeight,
    };
  }

  function viewerFitRect() {
    return viewerFitRectFor(activeIndex);
  }

  function clampViewerAxis(offset, fitSize, scale, viewport, origin) {
    const scaled = fitSize * scale;
    if (scaled <= viewport) return (viewport - scaled) / 2 - origin;
    const min = viewport - scaled - origin;
    return Math.max(min, Math.min(-origin, offset));
  }

  function clampViewerPan() {
    if (!viewerFit) return;
    viewerPanX = clampViewerAxis(viewerPanX, viewerFit.width, viewerZoom, vw, viewerFit.left);
    viewerPanY = clampViewerAxis(viewerPanY, viewerFit.height, viewerZoom, uiVh || vh, viewerFit.top);
  }

  function applyViewerTransform(overlay) {
    if (!overlay || !viewerFit) return;
    overlay.style.transform = 'translate3d(' + (viewerFit.left + viewerPanX) + 'px,'
      + (viewerFit.top + viewerPanY) + 'px,0)';
  }

  function applyViewerOverlay(overlay) {
    if (!overlay || !viewerFit) return;
    // Resize the image instead of scaling it through the compositor. A
    // fractional transform scale can expose raster tile seams on the photo.
    overlay.style.width = (viewerFit.width * viewerZoom) + 'px';
    overlay.style.height = (viewerFit.height * viewerZoom) + 'px';
    overlay.dataset.viewerZoom = String(viewerZoom);
    applyViewerTransform(overlay);
  }

  function zoomViewerAt(clientX, clientY, nextZoom) {
    if (!viewerOpen || !viewerFit || !activeOverlay) return;
    if (viewerTransition) return;
    const zoom = Math.max(1, Math.min(VIEWER_MAX_ZOOM, nextZoom));
    if (Math.abs(zoom - viewerZoom) < 0.000001) {
      clampViewerPan();
      applyViewerOverlay(activeOverlay);
      updateViewerZoomClass();
      return;
    }
    const pointX = (clientX - viewerFit.left - viewerPanX) / viewerZoom;
    const pointY = (clientY - viewerFit.top - viewerPanY) / viewerZoom;
    viewerZoom = zoom;
    viewerPanX = clientX - viewerFit.left - pointX * zoom;
    viewerPanY = clientY - viewerFit.top - pointY * zoom;
    clampViewerPan();
    applyViewerOverlay(activeOverlay);
    updateViewerZoomClass();
  }

  function resetViewerZoom() {
    if (!viewerOpen || !activeOverlay) return;
    const resetHadFocus = document.activeElement === $('#lbReset');
    clearViewerTapTimer();
    viewerLastTap = null;
    viewerZoom = 1;
    viewerPanX = 0;
    viewerPanY = 0;
    applyViewerOverlay(activeOverlay);
    updateViewerZoomClass();
    $('#lbStatus').textContent = 'Fit to screen.';
    if (resetHadFocus) activeOverlay.focus({ preventScroll: true });
  }

  function toggleViewerZoomAt(clientX, clientY) {
    if (viewerZoom > 1.01) {
      resetViewerZoom();
      return;
    }
    zoomViewerAt(clientX, clientY, Math.min(VIEWER_MAX_ZOOM, 2));
    $('#lbStatus').textContent = 'Zoom ' + Math.round(viewerZoom * 100) + ' percent.';
  }

  function updateViewerZoomClass() {
    const zoomed = viewerOpen && viewerZoom > 1;
    lightbox.classList.toggle('is-viewer-zoomed', zoomed);
    if (!zoomed && document.activeElement === $('#lbReset') && activeOverlay) {
      activeOverlay.focus({ preventScroll: true });
    }
    if (!zoomed || !activeOverlay) return;
    const focused = document.activeElement;
    if (focused && ((lbRating && lbRating.contains(focused))
      || (lbChips && lbChips.contains(focused)))) {
      activeOverlay.focus({ preventScroll: true });
    }
  }

  function clearViewerTapTimer() {
    if (!viewerTapTimer) return;
    clearTimeout(viewerTapTimer);
    viewerTapTimer = 0;
  }

  function clearViewerState() {
    clearViewerTapTimer();
    viewerOpen = false;
    document.documentElement.classList.remove('viewer-open');
    viewerZoom = 1;
    viewerPanX = 0;
    viewerPanY = 0;
    viewerFit = null;
    viewerPointers.clear();
    viewerPinch = null;
    viewerBackground = null;
    viewerLastTap = null;
    detailPointer = null;
    swipePhoto = false;
    cancelPhotoLongPress();
    lightbox.classList.remove('is-viewer', 'is-viewer-zoomed');
    if (activeOverlay) activeOverlay.setAttribute('aria-label', 'Open full-screen image viewer');
  }

  function viewerMetadataElements() {
    return [lbTitle, lbCat, lbHdr, lbPermalink, lbDescription, lbChips, lbRating].filter(Boolean);
  }

  function captureViewerMetadata() {
    return viewerMetadataElements().map(function (element) {
      const rect = element.getBoundingClientRect();
      return {
        element: element,
        rect: rect,
        opacity: parseFloat(getComputedStyle(element).opacity) || 0,
      };
    }).filter(function (entry) {
      return !entry.element.hidden && (entry.rect.width > 0 || entry.rect.height > 0);
    });
  }

  function animateViewerMetadata(oldMetadata) {
    const animations = [];
    const elements = [];
    oldMetadata.forEach(function (entry) {
      const element = entry.element;
      if (!element.isConnected || element.hidden) return;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) return;
      const dx = entry.rect.left - rect.left;
      const dy = entry.rect.top - rect.top;
      const opacity = entry.opacity;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(opacity - 1) < 0.01) return;
      element.style.translate = dx + 'px ' + dy + 'px';
      element.style.opacity = String(opacity);
      elements.push(element);
      animations.push(element.animate([
        { translate: dx + 'px ' + dy + 'px', opacity: opacity },
        { translate: '0px 0px', opacity: 1 },
      ], animationOptions(VIEWER_MOTION_MS)));
    });
    return { animations: animations, elements: elements };
  }

  function settleViewerTransition(transition) {
    if (!transition || viewerTransition !== transition) return;
    viewerTransition = null;
    if (transition.open) {
      if (activeOverlay && transition.toRect) {
        applyViewerOverlay(activeOverlay);
      }
      viewerBackdrop.style.opacity = '1';
    } else {
      if (activeOverlay && transition.toRect) {
        setOverlayRect(activeOverlay, transition.toRect);
        setOverlayDepth(activeOverlay, 'float');
      }
      viewerBackdrop.style.opacity = '0';
    }
    if (transition.metadataElements) {
      transition.metadataElements.forEach(function (element) {
        element.style.translate = '';
        element.style.opacity = '';
      });
      lbInfo.style.overflow = '';
    }
    transition.animations.forEach(function (animation) {
      try { animation.cancel(); } catch (_) {}
    });
    scheduleDetailNavSync();
  }

  function finishViewerTransition() {
    if (viewerTransition) settleViewerTransition(viewerTransition);
  }

  function startViewerTransition(open, fromRect, toRect, oldMetadata) {
    if (!activeOverlay || !fromRect || !toRect) return;
    finishViewerTransition();
    const fromOpacity = parseFloat(getComputedStyle(viewerBackdrop).opacity) || 0;
    const toOpacity = open ? 1 : 0;
    if (reducedMotion) {
      if (open) {
        applyViewerOverlay(activeOverlay);
      } else {
        setOverlayRect(activeOverlay, toRect);
        setOverlayDepth(activeOverlay, 'float');
      }
      viewerBackdrop.style.opacity = String(toOpacity);
      scheduleDetailNavSync();
      return;
    }
    const animations = animateOverlay(activeOverlay, fromRect, toRect, 'float', 'float', VIEWER_MOTION_MS);
    const metadataMotion = oldMetadata ? animateViewerMetadata(oldMetadata) : null;
    if (metadataMotion && metadataMotion.animations.length) {
      lbInfo.style.overflow = 'visible';
      animations.push(...metadataMotion.animations);
    }
    animations.push(viewerBackdrop.animate(
      [{ opacity: fromOpacity }, { opacity: toOpacity }],
      animationOptions(VIEWER_MOTION_MS)
    ));
    const transition = { open: open, animations: animations, toRect: toRect,
      metadataElements: metadataMotion ? metadataMotion.elements : null };
    viewerTransition = transition;
    Promise.all(animations.map(function (animation) {
      return animation.finished.catch(function () {});
    })).then(function () {
      settleViewerTransition(transition);
    });
  }

  function enterViewer(clientX, clientY) {
    if (viewerOpen || viewerTransition || scene.mode !== 'focused'
      || !activeOverlay || activeIndex < 0) return;
    cancelPhotoLongPress();
    clearViewerTapTimer();
    const fromRect = activeOverlay.getBoundingClientRect();
    const oldMetadata = captureViewerMetadata();
    viewerOpen = true;
    document.documentElement.classList.add('viewer-open');
    viewerZoom = 1;
    viewerPanX = 0;
    viewerPanY = 0;
    viewerFit = viewerFitRect();
    lightbox.classList.add('is-viewer');
    lightbox.classList.remove('is-viewer-zoomed');
    activeOverlay.dataset.viewerZoom = '1';
    activeOverlay.setAttribute('aria-label', 'Exit full-screen image viewer');
    activeOverlayRect = viewerFit;
    setOverlayDepth(activeOverlay, 'float');
    anchorLightboxInfo(viewerFit);
    scheduleDetailNavSync();
    viewerLastTap = Number.isFinite(clientX) && Number.isFinite(clientY)
      ? { time: performance.now(), x: clientX, y: clientY }
      : null;
    if (document.activeElement !== activeOverlay) activeOverlay.focus({ preventScroll: true });
    $('#lbStatus').textContent = 'Full-screen image viewer. Click the image again to exit; double click to zoom.';
    startViewerTransition(true, fromRect, viewerFit, oldMetadata);
  }

  function exitViewer() {
    if (!viewerOpen) return;
    finishViewerTransition();
    clearViewerTapTimer();
    const fromRect = activeOverlay ? activeOverlay.getBoundingClientRect() : activeOverlayRect;
    const oldMetadata = captureViewerMetadata();
    const rect = activePlacement && activeCamera
      ? floatingRect(activePlacement, activeCamera)
      : activeOverlayRect;
    clearViewerState();
    setBackdrop(true);
    if (rect) {
      activeOverlayRect = rect;
      anchorLightboxInfo(rect);
    }
    scheduleDetailNavSync();
    $('#lbStatus').textContent = 'Photograph details.';
    startViewerTransition(false, fromRect, rect, oldMetadata);
  }

  function handleViewerTap(clientX, clientY) {
    if (!viewerOpen || viewerTransition) return;
    const now = performance.now();
    if (viewerLastTap && now - viewerLastTap.time <= VIEWER_TAP_DELAY
      && Math.hypot(clientX - viewerLastTap.x, clientY - viewerLastTap.y) <= 24) {
      viewerLastTap = null;
      clearViewerTapTimer();
      toggleViewerZoomAt(clientX, clientY);
      return;
    }
    viewerLastTap = { time: now, x: clientX, y: clientY };
    clearViewerTapTimer();
    viewerTapTimer = setTimeout(function () {
      viewerTapTimer = 0;
      if (viewerOpen && scene.mode === 'focused') exitViewer();
    }, VIEWER_TAP_DELAY);
  }

  function cameraForPlacement(placement) {    const metrics = focusMetrics();
    const scaleByWidth = metrics.maxWidth / (placement.brick.w * FLOAT_SCALE);
    const scaleByHeight = metrics.maxHeight / (placement.brick.h * FLOAT_SCALE);
    const scale = Math.max(0.01, Math.min(7, Math.min(scaleByWidth, scaleByHeight)));
    const centerX = placement.x + placement.brick.w / 2;
    const centerY = placement.brick.y + placement.brick.h / 2;
    return {
      tx: metrics.centerX - scale * centerX,
      ty: metrics.centerY - scale * centerY,
      scale: scale,
    };
  }

  function wallCameraForPlacement(placement) {
    const homeX = homeAnchorRatio * vw;
    return {
      tx: homeX - (placement.x + placement.brick.w / 2),
      ty: 0,
      scale: 1,
    };
  }

  function rectForPlacement(placement, camera) {
    return {
      left: camera.tx + placement.x * camera.scale,
      top: camera.ty + placement.brick.y * camera.scale,
      width: placement.brick.w * camera.scale,
      height: placement.brick.h * camera.scale,
    };
  }

  function floatingRect(placement, camera) {
    const base = rectForPlacement(placement, camera);
    const width = base.width * FLOAT_SCALE;
    const height = base.height * FLOAT_SCALE;
    return {
      left: base.left - (width - base.width) / 2,
      top: base.top - (height - base.height) / 2,
      width: width,
      height: height,
    };
  }

  function findBrickByElement(element) {
    return brickByElement.get(element) || null;
  }

  function findBrickCopy(row, orderPos, cycle) {
    return mountBrick(geometry.copy(row, orderPos, cycle));
  }

  function rebaseActiveToMiddleCycle() {
    if (!activePlacement || !activeCamera || !cycleW) return;
    const cycles = MIDDLE_CYCLE - Math.floor(activePlacement.brick.ordinal / items.length);
    if (!cycles) return;
    shiftWallCycles(cycles);
    activeCamera = {
      tx: activeCamera.tx - activeCamera.scale * cycles * cycleW,
      ty: activeCamera.ty,
      scale: activeCamera.scale,
    };
    setWallState(activeCamera);
  }

  /* ---------- Shared animation primitives ---------- */
  function duration(value) {
    return reducedMotion ? 0 : value;
  }

  function animationOptions(milliseconds) {
    return {
      duration: duration(milliseconds),
      easing: MOTION_EASE,
      fill: 'both',
    };
  }

  function setWallState(camera) {
    wall.style.transform = cameraTransform(camera);
  }

  function animateWall(fromCamera, toCamera, milliseconds, pinnedCameras) {
    setWallState(fromCamera);
    const animation = wall.animate([
      { transform: cameraTransform(fromCamera) },
      { transform: cameraTransform(toCamera) },
    ], animationOptions(milliseconds));
    cameraFlight = { animation, fromCamera, toCamera };
    if (cameraFrame) cancelAnimationFrame(cameraFrame);
    // Pre-mounted regions stay mounted for the whole flight: recycling them at
    // the start of a zoom-out forces a second mount later, and each rebuild
    // paints the placeholder colour for a frame.
    const pinned = pinnedCameras || [fromCamera, toCamera];
    const frame = () => {
      if (!cameraFlight || cameraFlight.animation !== animation) return;
      ensureVisibleForCameras([currentCamera()].concat(pinned));
      if (animation.playState === 'running' || animation.pending) cameraFrame = requestAnimationFrame(frame);
    };
    cameraFrame = requestAnimationFrame(frame);
    return animation;
  }

  function setBackdrop(focused) {
    focusBackdrop.style.backgroundColor = SHADE_FOCUS;
    focusBackdrop.style.backdropFilter = focused ? BACKDROP_FOCUS_FILTER : 'none';
    focusBackdrop.style.webkitBackdropFilter = focused ? BACKDROP_FOCUS_FILTER : 'none';
    focusBackdrop.style.opacity = focused ? '1' : '0';
  }

  function animateBackdrop(fromFocused, toFocused, milliseconds) {
    focusBackdrop.style.backgroundColor = SHADE_FOCUS;
    focusBackdrop.style.backdropFilter = BACKDROP_FOCUS_FILTER;
    focusBackdrop.style.webkitBackdropFilter = BACKDROP_FOCUS_FILTER;
    focusBackdrop.style.opacity = fromFocused ? '1' : '0';
    return focusBackdrop.animate([
      { opacity: fromFocused ? 1 : 0 },
      { opacity: toFocused ? 1 : 0 },
    ], animationOptions(milliseconds));
  }

  function depthStyle(depth) {
    // `none` renders identically to `blur(0px) brightness(1) contrast(1)
    // saturate(1)` but does not create a filtered layer for the floating
    // photograph, which is one less surface to raster at the flight boundaries.
    if (depth === 'float') return { shadowOpacity: 1, filter: 'none' };
    if (depth === 'background') return { shadowOpacity: 0, filter: PHOTO_BACKGROUND_FILTER };
    return { shadowOpacity: 0, filter: 'none' };
  }

  function setOverlayRect(overlay, rect) {
    overlay.style.width = rect.width + 'px';
    overlay.style.height = rect.height + 'px';
    overlay.style.transform = 'translate3d(' + rect.left + 'px,' + rect.top + 'px,0)';
  }

  function syncDetailNavZones() {
    if (!activeOverlay || !activeOverlay.isConnected || lightbox.hidden) return;
    if (vw > 720 && !touchUi) return;
    if (scene.mode !== 'opening' && scene.mode !== 'switching' && scene.mode !== 'focused') return;
    const rect = activeOverlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const overhang = 12;
    const top = Math.max(0, Math.round(rect.top - overhang));
    const bottom = Math.min(uiVh || vh, Math.round(rect.bottom + overhang));
    if (bottom - top < 40) return;
    lightbox.style.setProperty('--detail-nav-top', top + 'px');
    lightbox.style.setProperty('--detail-nav-height', (bottom - top) + 'px');
  }

  function scheduleDetailNavSync() {
    if (detailNavFrame) cancelAnimationFrame(detailNavFrame);
    const tick = function () {
      detailNavFrame = 0;
      syncDetailNavZones();
      if (scene.mode === 'opening' || scene.mode === 'switching') {
        detailNavFrame = requestAnimationFrame(tick);
      }
    };
    detailNavFrame = requestAnimationFrame(tick);
  }

  function setOverlayDepth(overlay, depth) {
    const style = depthStyle(depth);
    overlay.style.filter = style.filter;
    if (overlay.focusShadow) overlay.focusShadow.style.opacity = String(style.shadowOpacity);
  }

  function overlayTransform(rect, baseRect) {
    const scaleX = rect.width / Math.max(1, baseRect.width);
    const scaleY = rect.height / Math.max(1, baseRect.height);
    return 'translate3d(' + rect.left + 'px,' + rect.top + 'px,0) scale('
      + scaleX + ',' + scaleY + ')';
  }

  function animateOverlay(overlay, fromRect, toRect, fromDepth, toDepth, milliseconds) {
    const fromStyle = depthStyle(fromDepth);
    const toStyle = depthStyle(toDepth);
    overlay.style.width = fromRect.width + 'px';
    overlay.style.height = fromRect.height + 'px';
    overlay.style.transformOrigin = '0 0';
    overlay.style.transform = overlayTransform(fromRect, fromRect);
    overlay.style.filter = fromStyle.filter;
    if (overlay.focusShadow) {
      overlay.focusShadow.style.opacity = String(fromStyle.shadowOpacity);
    }

    const fromFrame = { transform: overlayTransform(fromRect, fromRect) };
    const toFrame = { transform: overlayTransform(toRect, fromRect) };
    if (fromStyle.filter !== toStyle.filter) {
      fromFrame.filter = fromStyle.filter;
      toFrame.filter = toStyle.filter;
    }

    const animations = [overlay.animate([fromFrame, toFrame], animationOptions(milliseconds))];
    if (overlay.focusShadow && fromStyle.shadowOpacity !== toStyle.shadowOpacity) {
      animations.push(overlay.focusShadow.animate([
        { opacity: fromStyle.shadowOpacity },
        { opacity: toStyle.shadowOpacity },
      ], animationOptions(milliseconds)));
    }
    return animations;
  }

  function animateOverlayHandoff(overlay, milliseconds) {
    overlay.style.opacity = '1';
    return overlay.animate([
      { opacity: 1, offset: 0 },
      { opacity: 1, offset: 0.52 },
      { opacity: 0, offset: 1 },
    ], animationOptions(milliseconds));
  }

  function animateOverlayReveal(overlay, milliseconds) {
    overlay.style.opacity = '0';
    return overlay.animate([
      { opacity: 0, offset: 0 },
      { opacity: 0, offset: 0.18 },
      { opacity: 1, offset: 1 },
    ], animationOptions(milliseconds));
  }

  function currentCamera() {
    if (!cameraFlight) return activeCamera || normalCamera();
    const { animation, fromCamera, toCamera } = cameraFlight;
    const p = animation.effect.getComputedTiming().progress ?? 0;
    return { tx: fromCamera.tx + (toCamera.tx - fromCamera.tx) * p,
      ty: fromCamera.ty + (toCamera.ty - fromCamera.ty) * p,
      scale: fromCamera.scale + (toCamera.scale - fromCamera.scale) * p };
  }

  async function playTogether(animations) {
    animations.forEach(animation => scene.animations.add(animation));
    const startTime = document.timeline.currentTime;
    if (startTime !== null) {
      animations.forEach(function (animation) {
        try { animation.startTime = startTime; } catch (_) {}
      });
    }
    await Promise.all(animations.map(function (animation) {
      return animation.finished.catch(function () {});
    }));
  }

  function cancelAnimations(animations) {
    animations.forEach(function (animation) { animation.cancel(); scene.animations.delete(animation); });
    if (cameraFrame) cancelAnimationFrame(cameraFrame);
    cameraFrame = null; cameraFlight = null;
  }

  function createOverlay(itemIndex, loadedImage, rect) {
    const overlay = document.createElement('div');
    overlay.className = 'focus-photo';
    overlay.dataset.i = String(itemIndex);
    overlay.tabIndex = 0;
    overlay.setAttribute('role', 'button');
    overlay.setAttribute('aria-label', 'Open full-screen image viewer');
    const shadow = document.createElement('span');
    shadow.className = 'focus-shadow';
    shadow.style.boxShadow = SHADOW_FLOAT;
    overlay.focusShadow = shadow;
    const image = document.createElement('img');
    image.alt = items[itemIndex].title || '';
    image.draggable = false;
    image.decoding = 'async';
    if (loadedImage) image.src = loadedImage.currentSrc || loadedImage.src || items[itemIndex].file;
    overlay.appendChild(shadow);
    overlay.appendChild(image);
    if (!loadedImage) {
      overlay.classList.add('is-loading');
      overlay.style.backgroundColor = tone(itemIndex);
    }
    focusLayer.appendChild(overlay);
    setOverlayRect(overlay, rect);
    if (loadedImage) upgradeOverlay(overlay, itemIndex);
    else attachOverlayLoading(overlay);
    return overlay;
  }

  function positionOverlayLoading(overlay) {
    const indicator = overlay && overlay.loadingIndicator;
    if (!overlay || !indicator || !overlay.isConnected || !indicator.isConnected) return false;
    const rect = overlay.getBoundingClientRect();
    const layer = focusLayer.getBoundingClientRect();
    indicator.style.left = (rect.left + rect.width / 2 - layer.left) + 'px';
    indicator.style.top = (rect.top + rect.height / 2 - layer.top) + 'px';
    return true;
  }

  function followOverlayLoading(overlay) {
    if (!positionOverlayLoading(overlay)) return;
    overlay.loadingFrame = requestAnimationFrame(function () {
      overlay.loadingFrame = 0;
      if (!overlay.isConnected || !overlay.loadingIndicator) return;
      followOverlayLoading(overlay);
    });
  }

  function attachOverlayLoading(overlay) {
    if (!overlay || !overlay.classList.contains('is-loading') || overlay.loadingIndicator) return;
    const indicator = document.createElement('span');
    indicator.className = 'focus-loading';
    indicator.textContent = 'Loading...';
    indicator.setAttribute('aria-hidden', 'true');
    focusLayer.appendChild(indicator);
    overlay.loadingIndicator = indicator;
    overlay.loadingFrame = 0;
    followOverlayLoading(overlay);
  }

  function detachOverlayLoading(overlay) {
    if (!overlay) return;
    if (overlay.loadingFrame) cancelAnimationFrame(overlay.loadingFrame);
    overlay.loadingFrame = 0;
    if (overlay.loadingIndicator) {
      overlay.loadingIndicator.remove();
      overlay.loadingIndicator = null;
    }
  }

  function loadOverlayImage(overlay, itemIndex) {
    if (!overlay || !overlay.isConnected) return Promise.reject(cancelledImageError());
    return loadForeground(wallSourceForItem(items[itemIndex]), null).catch(function (error) {
      if (error && error.name === 'AbortError') throw error;
      return loadForeground(detailSource(itemIndex), null);
    });
  }

  function finishOverlayLoading(overlay, itemIndex, loadedImage) {
    if (!overlay || !overlay.isConnected || !overlay.classList.contains('is-loading')) return;
    const image = overlay.querySelector('img');
    if (!image) return;
    image.src = loadedImage.currentSrc || loadedImage.src || items[itemIndex].file;
    overlay.classList.remove('is-loading');
    detachOverlayLoading(overlay);
    upgradeOverlay(overlay, itemIndex);
  }

  function hideBrick(brick) {
    if (!brick || hiddenBricks.has(brick)) return;
    hiddenBricks.add(brick);
    coordinationHiddenRevision++;
    brick.el.classList.add('is-focus-source');
  }

  function showBrick(brick) {
    if (!brick) return;
    if (hiddenBricks.delete(brick)) coordinationHiddenRevision++;
    brick.el.classList.remove('is-focus-source');
  }

  function clearHiddenBricks() {
    if (hiddenBricks.size) coordinationHiddenRevision++;
    hiddenBricks.forEach(function (brick) {
      brick.el.classList.remove('is-focus-source');
    });
    hiddenBricks.clear();
  }

  function primeCloseView() {
    if (scene.mode !== 'focused' || !activePlacement || !activeCamera) return;
    const placement = activePlacement;
    const camera = activeCamera;
    closePreparation = prepareWallForCameras([
      camera,
      wallCameraForPlacement(placement),
    ]).catch(function () {});
  }

  /* ---------- Closing raster cover ---------- */

  // The close animation ends with the live wall back at 1x. When the compositor
  // has to raster that final frame under texture-memory pressure, it can present
  // the page background for one frame. This bitmap is drawn from the settled
  // wall view, so it can be shown just before the animation ends and removed
  // once the live wall has been committed; the visible frame stays identical.
  let closeCover = null;
  let closeCoverTimer = 0;
  let closeCoverShown = false;

  function drawWallView(context, width, height, viewPan, ratio) {
    const styles = getComputedStyle(document.documentElement);
    const background = styles.getPropertyValue('--bg').trim() || '#0e100f';
    const accents = [
      { color: styles.getPropertyValue('--page-accent-one').trim(), x: 0.72, y: 0.18, radius: 30 },
      { color: styles.getPropertyValue('--page-accent-two').trim(), x: 0.08, y: 0.84, radius: 28 },
    ];
    const rem = parseFloat(styles.fontSize) || 16;
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    accents.forEach(function (accent) {
      if (!accent.color) return;
      const gradient = context.createRadialGradient(
        width * accent.x, height * accent.y, 0,
        width * accent.x, height * accent.y, accent.radius * rem);
      gradient.addColorStop(0, accent.color);
      gradient.addColorStop(1, 'transparent');
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
    });
    // Canvas shadow distances are in bitmap pixels, independent of scale().
    const shadowY = parseFloat(styles.getPropertyValue('--brick-shadow-y'));
    const shadowBlur = parseFloat(styles.getPropertyValue('--brick-shadow-blur'));
    const shadowColor = styles.getPropertyValue('--brick-shadow-color').trim();
    const reach = shadowBlur * 2 + Math.abs(shadowY);
    mounted.forEach(function (brick) {
      const x = brick.x + viewPan;
      // A tile just outside the capture can still cast a shadow into a gutter.
      if (x >= width + reach || x + brick.w <= -reach
        || brick.y >= height + reach || brick.y + brick.h <= -reach) return;
      context.save();
      context.shadowColor = shadowColor;
      context.shadowOffsetY = shadowY * ratio;
      context.shadowBlur = shadowBlur * ratio;
      context.fillStyle = tone(brick.itemIdx);
      context.fillRect(x, brick.y, brick.w, brick.h);
      context.restore();
      const image = brick.img;
      if (!image || !image.complete || !image.naturalWidth || !image.classList.contains('in')) return;
      const naturalWidth = image.naturalWidth;
      const naturalHeight = image.naturalHeight;
      const scale = Math.max(brick.w / naturalWidth, brick.h / naturalHeight);
      const sourceWidth = brick.w / scale;
      const sourceHeight = brick.h / scale;
      context.drawImage(image,
        (naturalWidth - sourceWidth) / 2, (naturalHeight - sourceHeight) / 2,
        sourceWidth, sourceHeight, x, brick.y, brick.w, brick.h);
    });
  }

  function captureCloseCover() {
    // The cover's final raster is not stable in the mobile viewport (the
    // decorative row sits under the safe area), so keep the live wall there.
    if (touchUi || scene.mode !== 'focused' || !activePlacement || !vw || !vh) return;
    const viewHeight = uiVh || vh;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vw * ratio));
    canvas.height = Math.max(1, Math.round(viewHeight * ratio));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.scale(ratio, ratio);
    // The close animation settles on the wall view centred on the photograph's
    // home anchor, not on the pan that was current before the camera flew in.
    const camera = wallCameraForPlacement(activePlacement);
    drawWallView(context, vw, viewHeight, camera.tx, ratio);
    closeCover = { canvas: canvas, vw: vw, vh: viewHeight, pan: camera.tx };
  }

  function scheduleCloseCoverCapture(token) {
    // Two frames after the settle, when the camera flight is already static:
    // drawing the bitmap here is cheap and a dropped frame is not visible.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        if (token !== scene.token || scene.mode !== 'focused') return;
        captureCloseCover();
      });
    });
  }

  function scheduleCloseCover() {
    if (!closeCover || !activePlacement
      || closeCover.vw !== vw || closeCover.vh !== (uiVh || vh)) return;
    if (closeCover.pan !== wallCameraForPlacement(activePlacement).tx) return;
    clearTimeout(closeCoverTimer);
    const lead = Math.min(32, Math.round(CAMERA_MOTION_MS * 0.04));
    closeCoverTimer = setTimeout(showCloseCover, Math.max(0, CAMERA_MOTION_MS - lead));
  }

  function showCloseCover() {
    closeCoverTimer = 0;
    if (!closeCover || closeCoverShown || scene.mode !== 'closing') return;
    closeCover.canvas.className = 'close-cover';
    if (behindChrome) {
      // The fixed close cover spans the layout viewport; size it to the visible
      // viewport so the wall bitmap is not stretched over the toolbar area.
      closeCover.canvas.style.width = vw + 'px';
      closeCover.canvas.style.height = (uiVh || vh) + 'px';
    }
    stage.appendChild(closeCover.canvas);
    closeCoverShown = true;
  }

  function hideCloseCover() {
    clearTimeout(closeCoverTimer);
    closeCoverTimer = 0;
    if (closeCover && closeCover.canvas.parentNode) closeCover.canvas.parentNode.removeChild(closeCover.canvas);
    closeCoverShown = false;
  }

  function invalidateCloseCover() {
    hideCloseCover();
    if (closeCover && closeCover.canvas) {
      closeCover.canvas.width = 0;
      closeCover.canvas.height = 0;
    }
    closeCover = null;
  }

  function closeWallImagesReady() {
    const viewHeight = uiVh || vh;
    for (const brick of mounted.values()) {
      const left = brick.x + pan;
      if (left >= vw || left + brick.w <= 0 || brick.y >= viewHeight || brick.y + brick.h <= 0) continue;
      const image = brick.img;
      if (!image || !image.complete || !image.naturalWidth || !image.classList.contains('in')) return false;
    }
    return true;
  }

  // The cover was captured while the photograph was focused. At the end of the
  // close the live wall may have remounted the decorative row under the cover,
  // so redraw the last cover frame from that settled wall before revealing it.
  function refreshCloseCover() {
    if (!closeCover || !closeCover.canvas) return;
    const canvas = closeCover.canvas;
    const ratio = canvas.width / Math.max(1, vw);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.scale(ratio, ratio);
    drawWallView(context, vw, closeCover.vh, pan, ratio);
  }

  /* ---------- Open, switch, close ---------- */
  let metaSwapToken = 0;
  let metaSwapTimer = null;

  function cancelMetaSwap() {
    metaSwapToken++;
    if (metaSwapTimer !== null) { clearTimeout(metaSwapTimer); metaSwapTimer = null; }
    lightbox.classList.remove('is-meta-swapping');
  }

  // Fade the title/EXIF/rating out, swap them while invisible, then fade the
  // new photograph's information back in instead of snapping it in one frame.
  function beginMetaSwap(item, rect) {
    const token = ++metaSwapToken;
    if (metaSwapTimer !== null) clearTimeout(metaSwapTimer);
    lightbox.classList.add('is-meta-swapping');
    metaSwapTimer = setTimeout(() => {
      metaSwapTimer = null;
      if (token !== metaSwapToken) return;
      updateLightboxMeta(item);
      anchorLightboxInfo(rect);
      requestAnimationFrame(() => {
        if (token !== metaSwapToken) return;
        lightbox.classList.remove('is-meta-swapping');
      });
    }, 200);
  }

  function setPageInert(value) {
    stage.inert = value;
    if (topbar) topbar.inert = value;
  }

  async function openPhoto(itemIndex, sourceElement) {
    if (scene.mode !== 'wall' || itemIndex < 0 || itemIndex >= items.length) return;
    const sourceBrick = findBrickByElement(sourceElement);
    if (!sourceBrick) return;

    preloadHdr(itemIndex);
    stopInertia();
    stopWheelInertia();
    closePreparation = null;
    invalidateCloseCover();
    clearNavigationInput();
    cancelMetaSwap();
    const token = sceneStart('opening');
    returnFocus = sourceElement;
    updateLightboxMeta(items[itemIndex]);
    $('#lbStatus').textContent = 'Loading photograph…';
    lightbox.setAttribute('aria-busy', 'true');
    lightbox.hidden = false;
    lightbox.classList.add('is-active');
    setPageInert(true);
    $('#lbClose').focus({ preventScroll: true });

    const cachedImage = sourceBrick.img.complete && sourceBrick.img.naturalWidth
      ? sourceBrick.img : null;
    if (cachedImage) {
      lightbox.removeAttribute('aria-busy');
      $('#lbStatus').textContent = '';
    }

    updateViewport();
    const placement = { brick: sourceBrick, x: sourceBrick.x };
    const sourceCamera = normalCamera();
    const sourceRect = rectForPlacement(placement, sourceCamera);
    const targetCamera = cameraForPlacement(placement);
    const targetRect = floatingRect(placement, targetCamera);

    activeIndex = itemIndex;
    activeOrderPos = Number.isFinite(parseInt(sourceElement.dataset.orderPos, 10))
      ? parseInt(sourceElement.dataset.orderPos, 10)
      : orderPosByItem[itemIndex];
    activePlacement = placement;
    activeCamera = targetCamera;
    activeOverlayRect = targetRect;
    anchorLightboxInfo(targetRect);
    homeAnchorRatio = Math.max(0, Math.min(1,
      (sourceRect.left + sourceRect.width / 2) / Math.max(1, vw)));

    updateLightboxMeta(items[itemIndex]);
    ensureVisibleForCameras([sourceCamera, targetCamera]);
    lightbox.hidden = false;
    setPageInert(true);
    $('#lbClose').focus({ preventScroll: true });
    lightbox.classList.add('is-active');
    lightbox.classList.remove('is-ready');
    setBackdrop(false);

    activeOverlay = createOverlay(itemIndex, cachedImage, sourceRect);
    setOverlayDepth(activeOverlay, 'clear');
    hideBrick(sourceBrick);
    if (!cachedImage) {
      const loadingOverlay = activeOverlay;
      loadOverlayImage(loadingOverlay, itemIndex).then(function (loadedImage) {
        finishOverlayLoading(loadingOverlay, itemIndex, loadedImage);
        if (token === scene.token) {
          lightbox.removeAttribute('aria-busy');
          if (scene.mode === 'focused' && activeIndex === itemIndex) announceCurrentPhoto();
          else $('#lbStatus').textContent = '';
        }
      }).catch(function () {
        if (token !== scene.token || !loadingOverlay.isConnected) return;
        $('#wallStatus').textContent = 'Photograph unavailable. Try another image.';
        closePhoto();
      });
    }

    const animations = [
      animateWall(sourceCamera, targetCamera, CAMERA_MOTION_MS),
      animateBackdrop(false, true, CAMERA_MOTION_MS),
      ...animateOverlay(activeOverlay, sourceRect, targetRect, 'clear', 'float', CAMERA_MOTION_MS),
    ];
    await playTogether(animations);
    if (token !== scene.token) return;

    setWallState(targetCamera);
    setBackdrop(true);
    setOverlayRect(activeOverlay, targetRect);
    setOverlayDepth(activeOverlay, 'float');
    cancelAnimations(animations);
    rebaseActiveToMiddleCycle();
    ensureVisibleForCameras([activeCamera, wallCameraForPlacement(activePlacement)]);
    lightbox.classList.add('is-ready');
    scene.set('focused');
    scheduleCloseCoverCapture(token);
    pruneImages();
    stage.dataset.mode = scene.mode;
    syncPhotoURL(itemIndex);
    primeCloseView();
    if (activeOverlay && !activeOverlay.classList.contains('is-loading')) announceCurrentPhoto();
  }

  function clearNavigationInput() {
    if (navigationBurstTimer !== null) clearTimeout(navigationBurstTimer);
    navigationBurstTimer = null;
    pendingNavigationSteps = 0;
    if (navRaf) cancelAnimationFrame(navRaf);
    navRaf = 0;
    navLastFrame = 0;
    navTargetSteps = 0;
    navVelocity = 0;
    navBuild = null;
    navSegment = null;
    activeSwitchSteps = 0;
    lightboxWheelDelta = 0;
    lightboxWheelDirection = 0;
    lightboxWheelLastInput = 0;
  }

  function wrappedOrderPos(orderPos) {
    return ((orderPos % items.length) + items.length) % items.length;
  }

  function announceCurrentPhoto() {
    if (activeIndex < 0 || !items[activeIndex]) return;
    const title = items[activeIndex].title || 'Untitled';
    const position = wrappedOrderPos(activeOrderPos) + 1;
    $('#lbStatus').textContent = title + '. Photograph ' + position + ' of ' + items.length + '.';
  }

  function placementAfterSteps(placement, steps) {
    if (!placement) return null;
    const logical = geometry.at(placement.brick.row, placement.brick.ordinal + steps);
    const brick = mountBrick(logical);
    return { brick, x: logical.x };
  }

  function directSwitchDuration(steps) {
    const distance = Math.max(1, Math.abs(steps));
    if (distance === 1) return SWITCH_MOTION_MS;
    return Math.min(DIRECT_SWITCH_MAX_MS,
      SWITCH_MOTION_MS + Math.log2(distance) * 120);
  }

  function stopNavigationFrame() {
    if (navRaf) cancelAnimationFrame(navRaf);
    navRaf = 0;
  }

  function finishNavigationMotion() {
    stopNavigationFrame();
    navSegment = null;
    navBuild = null;
    navTargetSteps = 0;
    navVelocity = 0;
    navLastFrame = 0;
    activeSwitchSteps = 0;
    lightbox.removeAttribute('aria-busy');
    if (scene.mode !== 'switching') return;
    scene.set('focused');
    stage.dataset.mode = scene.mode;
    scheduleCloseCoverCapture(scene.token);
    pruneImages();
    cancelMetaSwap();
    if (activeIndex >= 0) updateLightboxMeta(items[activeIndex]);
    if (activeOverlayRect) anchorLightboxInfo(activeOverlayRect);
    lightbox.classList.remove('is-meta-swapping');
    announceCurrentPhoto();
    primeCloseView();
  }

  function startNavigationMotion() {
    if (viewerOpen || reducedMotion || navSegment || navBuild) return;
    if (!navTargetSteps) {
      if (scene.mode === 'switching') finishNavigationMotion();
      return;
    }
    if (scene.mode !== 'focused' && scene.mode !== 'switching') return;
    const build = { dir: Math.sign(navTargetSteps) };
    navBuild = build;
    void buildNavigationSegment(build);
  }

  function restoreNavigationSegment(segment) {
    if (!segment || navSegment !== segment) return;
    cancelAnimations(segment.animations);
    navSegment = null;
    setWallState(segment.previousCamera);
    setOverlayRect(segment.previousOverlay, segment.previousFloatRect);
    setOverlayDepth(segment.previousOverlay, 'float');
    segment.previousOverlay.style.opacity = '1';
    segment.previousOverlay.tabIndex = 0;
    segment.previousOverlay.classList.remove('outgoing');
    showBrick(segment.nextPlacement.brick);
    disposeOverlay(segment.incomingOverlay);
    if (activeIndex >= 0) beginMetaSwap(items[activeIndex], segment.previousFloatRect);
  }

  function seekNavigationSegment(segment, progress) {
    segment.progress = progress;
    const time = Math.max(0, Math.min(1, progress)) * SWITCH_MOTION_MS;
    segment.animations.forEach(function (animation) {
      try { animation.currentTime = time; } catch (_) {}
    });
    ensureVisibleForCameras([currentCamera()].concat(segment.pinned));
  }

  function commitNavigationSegment(segment) {
    if (!segment || navSegment !== segment) return;
    const previousOverlay = segment.previousOverlay;
    const incomingOverlay = segment.incomingOverlay;
    const hadFocus = segment.previousHadFocus || previousOverlay.contains(document.activeElement);
    cancelAnimations(segment.animations);
    navSegment = null;
    setWallState(segment.nextCamera);
    setOverlayRect(incomingOverlay, segment.nextFloatRect);
    setOverlayDepth(incomingOverlay, 'float');
    incomingOverlay.style.opacity = '1';
    previousOverlay.style.opacity = '0';
    hideBrick(segment.nextPlacement.brick);
    disposeOverlay(previousOverlay);
    incomingOverlay.classList.remove('incoming');

    activeIndex = segment.nextIndex;
    activeOrderPos = segment.nextOrderPos;
    activePlacement = segment.nextPlacement;
    activeCamera = segment.nextCamera;
    activeOverlay = incomingOverlay;
    activeOverlayRect = segment.nextFloatRect;
    lightbox.removeAttribute('aria-busy');
    $('#lbStatus').textContent = '';
    rebaseActiveToMiddleCycle();
    ensureVisibleForCameras([activeCamera, wallCameraForPlacement(activePlacement)]);
    navTargetSteps -= segment.dir;
    activeSwitchSteps = 0;
    stage.dataset.mode = scene.mode;
    scheduleCloseCoverCapture(scene.token);
    pruneImages();
    syncPhotoURL(activeIndex);
    if (hadFocus) incomingOverlay.focus({ preventScroll: true });
    if (navTargetSteps) startNavigationMotion();
    else finishNavigationMotion();
  }

  function stepNavigationMotion(now) {
    navRaf = 0;
    const segment = navSegment;
    if (!segment) return;
    const elapsed = Math.max(0.001, Math.min(0.032, (now - navLastFrame) / 1000));
    navLastFrame = now;
    let localVelocity = navVelocity * segment.dir;
    const goal = Math.max(0, navTargetSteps * segment.dir);
    const half = elapsed / 2;
    for (let i = 0; i < 2; i++) {
      const acceleration = NAV_SPRING_STIFFNESS * (goal - segment.progress)
        - NAV_SPRING_DAMPING * localVelocity;
      localVelocity += acceleration * half;
      segment.progress += localVelocity * half;
    }
    navVelocity = localVelocity * segment.dir;

    if (segment.progress >= 1) {
      seekNavigationSegment(segment, 1);
      commitNavigationSegment(segment);
      return;
    }
    if (segment.progress <= 0
      || (goal === 0 && segment.progress <= 0.001 && Math.abs(localVelocity) < 0.25)) {
      if (navTargetSteps * segment.dir < 0) {
        seekNavigationSegment(segment, 0);
        restoreNavigationSegment(segment);
        if (navTargetSteps) startNavigationMotion();
        else finishNavigationMotion();
        return;
      }
      if (navTargetSteps === 0) {
        seekNavigationSegment(segment, 0);
        restoreNavigationSegment(segment);
        navVelocity = 0;
        finishNavigationMotion();
        return;
      }
      segment.progress = 0;
    }
    if (goal === 1 && segment.progress >= 0.999 && Math.abs(localVelocity) < 0.25) {
      seekNavigationSegment(segment, 1);
      commitNavigationSegment(segment);
      return;
    }
    seekNavigationSegment(segment, segment.progress);
    navRaf = requestAnimationFrame(stepNavigationMotion);
  }

  async function buildNavigationSegment(build) {
    if (viewerOpen || reducedMotion) {
      if (navBuild === build) navBuild = null;
      return;
    }
    if (scene.mode !== 'focused' && scene.mode !== 'switching') {
      if (navBuild === build) navBuild = null;
      return;
    }
    const dir = build.dir;
    const nextPlacement = placementAfterSteps(activePlacement, dir);
    if (!nextPlacement || activeIndex < 0) {
      navBuild = null;
      finishNavigationMotion();
      return;
    }
    const nextOrderPos = wrappedOrderPos(activeOrderPos + dir * rowStride);
    const nextIndex = displayOrder[nextOrderPos];
    preloadHdr(nextIndex);
    const token = sceneStart('switching');
    let loadedImage;
    try {
      loadedImage = await previewPhoto(nextIndex, nextPlacement.brick);
    } catch (_) {
      if (navBuild === build) navBuild = null;
      if (token === scene.token && scene.mode === 'switching') finishNavigationMotion();
      return;
    }
    if (token !== scene.token || scene.mode !== 'switching' || navBuild !== build) return;
    if (Math.sign(navTargetSteps) !== dir || !navTargetSteps) {
      navBuild = null;
      if (navTargetSteps) startNavigationMotion();
      else finishNavigationMotion();
      return;
    }

    const previousPlacement = activePlacement;
    const previousCamera = activeCamera;
    const previousOverlay = activeOverlay;
    const previousHadFocus = previousOverlay.contains(document.activeElement);
    const previousFloatRect = activeOverlayRect;
    const nextCamera = cameraForPlacement(nextPlacement);
    const wallBefore = wallCameraForPlacement(previousPlacement);
    const wallAfter = wallCameraForPlacement(nextPlacement);
    const pinned = [previousCamera, nextCamera, wallBefore, wallAfter];
    const previousLandingRect = rectForPlacement(previousPlacement, nextCamera);
    const nextStartingRect = rectForPlacement(nextPlacement, previousCamera);
    const nextFloatRect = floatingRect(nextPlacement, nextCamera);
    beginMetaSwap(items[nextIndex], nextFloatRect);
    await prepareWallForCameras(pinned);
    if (token !== scene.token || scene.mode !== 'switching' || navBuild !== build) return;
    if (Math.sign(navTargetSteps) !== dir || !navTargetSteps) {
      navBuild = null;
      if (navTargetSteps) startNavigationMotion();
      else finishNavigationMotion();
      return;
    }

    const incomingOverlay = createOverlay(nextIndex, loadedImage, nextStartingRect);
    incomingOverlay.style.opacity = '0';
    incomingOverlay.classList.add('incoming');
    previousOverlay.classList.add('outgoing');
    previousOverlay.tabIndex = -1;
    setOverlayDepth(incomingOverlay, 'background');
    showBrick(previousPlacement.brick);

    const animations = [
      animateWall(previousCamera, nextCamera, SWITCH_MOTION_MS, pinned),
      ...animateOverlay(previousOverlay, previousFloatRect, previousLandingRect,
        'float', 'clear', SWITCH_MOTION_MS),
      animateOverlayHandoff(previousOverlay, SWITCH_MOTION_MS),
      ...animateOverlay(incomingOverlay, nextStartingRect, nextFloatRect,
        'background', 'float', SWITCH_MOTION_MS),
      animateOverlayReveal(incomingOverlay, SWITCH_MOTION_MS),
    ];
    animations.forEach(function (animation) {
      animation.effect.updateTiming({
        duration: SWITCH_MOTION_MS,
        easing: 'linear',
        fill: 'both',
      });
      animation.pause();
      animation.currentTime = 0;
      scene.animations.add(animation);
      animation.finished.catch(function () {});
    });
    navBuild = null;
    navSegment = {
      dir: dir,
      token: token,
      progress: 0,
      animations: animations,
      previousOverlay: previousOverlay,
      incomingOverlay: incomingOverlay,
      previousPlacement: previousPlacement,
      previousCamera: previousCamera,
      previousFloatRect: previousFloatRect,
      previousHadFocus: previousHadFocus,
      nextPlacement: nextPlacement,
      nextIndex: nextIndex,
      nextOrderPos: nextOrderPos,
      nextCamera: nextCamera,
      nextFloatRect: nextFloatRect,
      pinned: pinned,
    };
    navLastFrame = performance.now();
    if (!navRaf) navRaf = requestAnimationFrame(stepNavigationMotion);
  }

  function flushNavigationInput() {
    navigationBurstTimer = null;
    if (scene.mode !== 'focused' || !pendingNavigationSteps) return;
    const steps = pendingNavigationSteps;
    pendingNavigationSteps = 0;
    navigate(steps);
  }

  function scheduleNavigationFlight() {
    if (navigationBurstTimer !== null) clearTimeout(navigationBurstTimer);
    navigationBurstTimer = setTimeout(flushNavigationInput, NAVIGATION_BURST_MS);
  }

  function requestNavigation(direction) {
    if (items.length < 2 || (direction !== -1 && direction !== 1)) return;
    if (viewerOpen && viewerZoom > 1) return;
    if (scene.mode !== 'focused' && scene.mode !== 'switching') return;
    if (!viewerOpen && !reducedMotion) {
      navTargetSteps += direction;
      pruneImages();
      startNavigationMotion();
      return;
    }
    pendingNavigationSteps += direction;
    navigationDirection = direction;
    pruneImages();
    if (scene.mode === 'focused') {
      if (reducedMotion) flushNavigationInput();
      else scheduleNavigationFlight();
    }
  }

  async function navigate(steps) {
    if (scene.mode !== 'focused' || items.length < 2 || !steps) return;
    if (viewerOpen) return navigateViewer(steps);
    finishViewerTransition();
    const nextPlacement = placementAfterSteps(activePlacement, steps);
    if (!nextPlacement) return;

    const nextOrderPos = wrappedOrderPos(activeOrderPos + steps * rowStride);
    const nextIndex = displayOrder[nextOrderPos];
    preloadHdr(nextIndex);
    const motionMs = directSwitchDuration(steps);
    const token = sceneStart('switching');
    activeSwitchSteps = steps;

    let loadedImage;
    try {
      loadedImage = await previewPhoto(nextIndex, nextPlacement.brick);
    } catch (_) {
      if (token === scene.token) {
        activeSwitchSteps = 0;
        scene.set('focused');
        flushNavigationInput();
      }
      return;
    }
    if (token !== scene.token || scene.mode !== 'switching') return;

    const previousPlacement = activePlacement;
    const previousCamera = activeCamera;
    const previousOverlay = activeOverlay;
    const previousHadFocus = previousOverlay.contains(document.activeElement);
    const previousFloatRect = activeOverlayRect;
    const nextCamera = cameraForPlacement(nextPlacement);
    // Keep both wall views warm across a switch. They are off-screen behind the
    // photograph, so recycling them would only pay off as a later remount.
    const wallBefore = wallCameraForPlacement(previousPlacement);
    const wallAfter = wallCameraForPlacement(nextPlacement);
    const pinned = [previousCamera, nextCamera, wallBefore, wallAfter];
    const previousLandingRect = rectForPlacement(previousPlacement, nextCamera);
    const nextStartingRect = rectForPlacement(nextPlacement, previousCamera);
    const nextFloatRect = floatingRect(nextPlacement, nextCamera);
    beginMetaSwap(items[nextIndex], nextFloatRect);

    await prepareWallForCameras(pinned);
    if (token !== scene.token || scene.mode !== 'switching') return;
    const incomingOverlay = createOverlay(nextIndex, loadedImage, nextStartingRect);
    incomingOverlay.style.opacity = '0';
    incomingOverlay.classList.add('incoming');
    previousOverlay.classList.add('outgoing');
    previousOverlay.tabIndex = -1;
    setOverlayDepth(incomingOverlay, 'background');
    showBrick(previousPlacement.brick);

    const animations = [
      animateWall(previousCamera, nextCamera, motionMs, pinned),
      ...animateOverlay(
        previousOverlay,
        previousFloatRect,
        previousLandingRect,
        'float',
        'clear',
        motionMs
      ),
      animateOverlayHandoff(previousOverlay, motionMs),
      ...animateOverlay(
        incomingOverlay,
        nextStartingRect,
        nextFloatRect,
        'background',
        'float',
        motionMs
      ),
      animateOverlayReveal(incomingOverlay, motionMs),
    ];
    await playTogether(animations);
    if (token !== scene.token) return;

    setWallState(nextCamera);
    setOverlayRect(incomingOverlay, nextFloatRect);
    setOverlayDepth(incomingOverlay, 'float');
    incomingOverlay.style.opacity = '1';
    previousOverlay.style.opacity = '0';
    hideBrick(nextPlacement.brick);
    cancelAnimations(animations);
    disposeOverlay(previousOverlay);
    incomingOverlay.classList.remove('incoming');

    activeIndex = nextIndex;
    activeOrderPos = nextOrderPos;
    activePlacement = nextPlacement;
    activeCamera = nextCamera;
    activeOverlay = incomingOverlay;
    activeOverlayRect = nextFloatRect;
    rebaseActiveToMiddleCycle();
    ensureVisibleForCameras([activeCamera, wallCameraForPlacement(activePlacement)]);
    activeSwitchSteps = 0;
    scene.set('focused');
    scheduleCloseCoverCapture(token);
    pruneImages();
    stage.dataset.mode = scene.mode;
    syncPhotoURL(nextIndex);
    if (!pendingNavigationSteps) {
      primeCloseView();
      announceCurrentPhoto();
    }
    if (previousHadFocus) incomingOverlay.focus({ preventScroll: true });
    flushNavigationInput();
  }

  async function navigateViewer(steps) {
    if (scene.mode !== 'focused' || items.length < 2 || !steps || !viewerOpen) return;
    finishViewerTransition();
    const nextPlacement = placementAfterSteps(activePlacement, steps);
    if (!nextPlacement) return;
    const nextOrderPos = wrappedOrderPos(activeOrderPos + steps * rowStride);
    const nextIndex = displayOrder[nextOrderPos];
    preloadHdr(nextIndex);
    clearViewerTapTimer();
    viewerLastTap = null;
    viewerPinch = null;
    viewerPointers.clear();
    viewerBackground = null;
    const token = sceneStart('switching');
    activeSwitchSteps = steps;

    let loadedImage;
    try {
      loadedImage = await previewPhoto(nextIndex, nextPlacement.brick);
    } catch (_) {
      if (token === scene.token) {
        activeSwitchSteps = 0;
        scene.set('focused');
        flushNavigationInput();
      }
      return;
    }
    if (token !== scene.token || scene.mode !== 'switching') return;

    const previousPlacement = activePlacement;
    const previousOverlay = activeOverlay;
    const nextCamera = cameraForPlacement(nextPlacement);
    const nextFit = viewerFitRectFor(nextIndex);
    const previousHadFocus = previousOverlay.contains(document.activeElement);
    beginMetaSwap(items[nextIndex], nextFit);
    const incomingOverlay = createOverlay(nextIndex, loadedImage, nextFit);
    incomingOverlay.style.opacity = '0';
    incomingOverlay.classList.add('incoming');
    incomingOverlay.setAttribute('aria-label', 'Exit full-screen image viewer');
    previousOverlay.classList.add('outgoing');
    previousOverlay.tabIndex = -1;
    setOverlayDepth(incomingOverlay, 'float');
    showBrick(previousPlacement.brick);

    const animations = [
      previousOverlay.animate([{ opacity: 1 }, { opacity: 0 }], animationOptions(VIEWER_SWITCH_MS)),
      incomingOverlay.animate([{ opacity: 0 }, { opacity: 1 }], animationOptions(VIEWER_SWITCH_MS)),
    ];
    await playTogether(animations);
    if (token !== scene.token) return;

    incomingOverlay.style.opacity = '1';
    previousOverlay.style.opacity = '0';
    incomingOverlay.classList.remove('incoming');
    hideBrick(nextPlacement.brick);
    disposeOverlay(previousOverlay);
    activeIndex = nextIndex;
    activeOrderPos = nextOrderPos;
    activePlacement = nextPlacement;
    activeCamera = nextCamera;
    activeOverlay = incomingOverlay;
    activeOverlayRect = nextFit;
    viewerFit = nextFit;
    viewerZoom = 1;
    viewerPanX = 0;
    viewerPanY = 0;
    lightbox.classList.remove('is-viewer-zoomed');
    activeSwitchSteps = 0;
    setWallState(nextCamera);
    applyViewerOverlay(incomingOverlay);
    anchorLightboxInfo(nextFit);
    cancelAnimations(animations);
    rebaseActiveToMiddleCycle();
    ensureVisibleForCameras([activeCamera, wallCameraForPlacement(activePlacement)]);
    scene.set('focused');
    stage.dataset.mode = scene.mode;
    scheduleCloseCoverCapture(token);
    pruneImages();
    syncPhotoURL(nextIndex);
    if (!pendingNavigationSteps) {
      primeCloseView();
      announceCurrentPhoto();
    }
    if (previousHadFocus) incomingOverlay.focus({ preventScroll: true });
    flushNavigationInput();
  }

  function closePhoto() {
    if (closingPromise) return closingPromise;
    if (scene.mode === 'wall') return Promise.resolve();
    closingPromise = performClosePhoto().finally(() => { closingPromise = null; });
    return closingPromise;
  }

  async function performClosePhoto() {
    if (scene.mode === 'wall' || scene.mode === 'closing') return;
    const interrupted = scene.mode !== 'focused';
    const displayedCamera = interrupted ? currentCamera() : null;
    const displayedRect = interrupted && activeOverlay ? activeOverlay.getBoundingClientRect() : null;
    finishViewerTransition();
    detachOverlayLoading(activeOverlay);
    const closingFromViewer = viewerOpen;
    if (closingFromViewer && activeOverlay) {
      const viewerRect = activeOverlay.getBoundingClientRect();
      activeOverlayRect = { left: viewerRect.left, top: viewerRect.top,
        width: viewerRect.width, height: viewerRect.height };
    }
    clearViewerState();
    viewerBackdrop.style.opacity = '0';
    const token = sceneStart('closing');
    clearNavigationInput();
    cancelAnimations([...scene.animations]);
    if (!activePlacement || !activeOverlay) {
      invalidateCloseCover();
      finishClose(); return;
    }
    if (interrupted) {
      activeCamera = displayedCamera;
      activeOverlayRect = { left: displayedRect.left, top: displayedRect.top,
        width: displayedRect.width, height: displayedRect.height };
      focusLayer.querySelectorAll('.focus-photo').forEach(el => { if (el !== activeOverlay) disposeOverlay(el); });
      activeOverlay.classList.remove('outgoing', 'incoming');
      activeOverlay.style.opacity = '1';
      setOverlayRect(activeOverlay, activeOverlayRect);
      setOverlayDepth(activeOverlay, 'float');
      hideBrick(activePlacement.brick);
    }
    lightbox.classList.remove('is-ready');

    const fromCamera = activeCamera;
    const toCamera = wallCameraForPlacement(activePlacement);
    const finalPan = toCamera.tx;
    const fromRect = activeOverlayRect;
    const toRect = rectForPlacement(activePlacement, toCamera);
    const preparedCloseView = closePreparation
      || prepareWallForCameras([fromCamera, toCamera]);
    closePreparation = null;
    await preparedCloseView;
    if (token !== scene.token || scene.mode !== 'closing') return;
    scheduleCloseCover();
    // Crossfade the HDR range back to SDR while the photo flies back to the wall.
    if (activeOverlay) activeOverlay.classList.add('is-hdr-closing');

    const backdropAnimation = animateBackdrop(true, false, CLOSE_BACKDROP_MS);
    const animations = [
      animateWall(fromCamera, toCamera, CAMERA_MOTION_MS),
      backdropAnimation,
      ...animateOverlay(activeOverlay, fromRect, toRect, 'float', 'clear', CAMERA_MOTION_MS),
    ];
    backdropAnimation.finished.then(function () {
      if (token !== scene.token || scene.mode !== 'closing') return;
      focusBackdrop.style.opacity = '0';
      focusBackdrop.style.backdropFilter = 'none';
      focusBackdrop.style.webkitBackdropFilter = 'none';
      backdropAnimation.cancel();
    }).catch(function () {});
    await playTogether(animations);
    if (token !== scene.token) return;

    setWallState(toCamera);
    setBackdrop(false);
    setOverlayRect(activeOverlay, toRect);
    setOverlayDepth(activeOverlay, 'clear');
    cancelAnimations(animations);

    // The wall transform is normalised into a bounded window; a cycle-nudged
    // pan must move the mounted nodes with it or the next coordination pass
    // would rebuild every visible brick.
    const normalizedFinalPan = normalizedPan(finalPan);
    if (cycleW) {
      const cycles = Math.round((finalPan - normalizedFinalPan) / cycleW);
      if (cycles) shiftWallCycles(cycles);
    }
    pan = normalizedFinalPan;
    // Publish the settled wall first; the landing brick sits under the overlay
    // at exactly this rect, so tearing the overlay and lightbox surfaces down
    // one frame later is pixel-identical and keeps the final raster clean.
    applyPan();
    const closingOverlay = activeOverlay;
    // Drop the full-resolution decode for this photograph; reopening it costs a
    // decode from the HTTP cache instead of keeping a texture for every visit.
    const releasedDetail = activeIndex >= 0 ? detailSource(activeIndex) : null;
    await new Promise(function (resolve) {
      requestAnimationFrame(function () {
        const closingImage = closingOverlay.querySelector('img');
        if (closingImage) closingImage.removeAttribute('src');
        if (releasedDetail) imageLoader.release(releasedDetail);
        if (token !== scene.token || scene.mode !== 'closing') {
          disposeOverlay(closingOverlay);
          resolve();
          return;
        }
        showBrick(activePlacement.brick);
        disposeOverlay(closingOverlay);
        activeOverlay = null;
        [...focusLayer.querySelectorAll('.focus-photo')].forEach(disposeOverlay);
        lightbox.hidden = true;
        lightbox.classList.remove('is-active', 'is-ready');
        clearHiddenBricks();
        finishClose();
        // Keep the cover for a short wall-clock settle window. Redraw it from
        // the settled wall once the decorative row images are ready, then hand
        // the same pixels over to the live wall.
        setTimeout(function () {
          // A deferred layout (common when Safari's toolbar changes the
          // viewport) must happen under the cover, not after it is removed.
          if (layoutDeferred) {
            layoutDeferred = false;
            if (scene.mode === 'wall') layout(closeCoverShown);
          }
          const started = performance.now();
          const reveal = function () {
            refreshCloseCover();
            requestAnimationFrame(function () {
              invalidateCloseCover();
            });
          };
          const wait = function () {
            if (closeWallImagesReady() || performance.now() - started > 400) reveal();
            else requestAnimationFrame(wait);
          };
          requestAnimationFrame(wait);
        }, 150);
        resolve();
      });
    });
  }

  function finishClose() {
    swipe.reset(); clearHdrPreloads(); finishViewerTransition(); clearViewerState();
    viewerBackdrop.style.opacity = '0';
    activeIndex = -1; activeOrderPos = -1;
    activePlacement = null; activeCamera = null; activeOverlay = null; activeOverlayRect = null;
    closePreparation = null;
    [...focusLayer.querySelectorAll('.focus-photo')].forEach(disposeOverlay);
    clearHiddenBricks();
    clearNavigationInput();
    lightbox.hidden = true; lightbox.classList.remove('is-active', 'is-ready');
    lightbox.removeAttribute('aria-busy');
    setPageInert(false);
    scene.set('wall'); stage.dataset.mode = scene.mode;
    setBackdrop(false); applyPan();
    if (layoutDeferred) {
      if (!closeCoverShown) { layoutDeferred = false; layout(); }
    } else ensureVisibleForCameras([normalCamera()]);
    if (returnFocus && returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
    else stage.focus({ preventScroll: true });
    returnFocus = null;
    syncPhotoURL(null);
    rememberView();
  }

  function syncPhotoURL(index) {
    if (historyUpdating) return;
    const url = new URL(location.href);
    if (index === null) {
      url.hash = '';
      if (historyEntry) { historyEntry = false; history.back(); }
      else history.replaceState(null, '', url);
    } else {
      const hadPhoto = new URLSearchParams(url.hash.slice(1)).has('photo');
      url.hash = new URLSearchParams({ photo: items[index].id }).toString();
      if (hadPhoto) history.replaceState(history.state, '', url);
      else { history.pushState({ gallery: true }, '', url); historyEntry = true; }
      $('#lbPermalink').href = data.build ? new URL('photo/' + encodeURIComponent(items[index].id) + '.html', url).href : url.href;
    }
  }

  async function openFromURL() {
    routePending = true;
    if (routing) return;
    routing = true;
    historyUpdating = true;
    try {
      while (routePending) {
        routePending = false;
        const id = new URLSearchParams(location.hash.slice(1)).get('photo');
        historyEntry = !!(history.state && history.state.gallery);
        if (scene.mode !== 'wall') await closePhoto();
        if (routePending) continue;
        if (id && itemById.has(id)) {
          const index = itemById.get(id);
          const brick = findBrickCopy(0, orderPosByItem[index], 1);
          setPan(vw / 2 - brick.x - brick.w / 2);
          await openPhoto(index, brick.el);
          $('#lbPermalink').href = data.build ? new URL('photo/' + encodeURIComponent(id) + '.html', location.href).href : location.href;
        }
      }
    } finally { historyUpdating = false; routing = false; }
  }
  window.addEventListener('popstate', openFromURL);

  /* ---------- Metadata ---------- */
  function updateLightboxMeta(item) {
    lbTitle.textContent = item.title || 'Untitled';
    $('#lbDescription').textContent = item.description || '';
    $('#lbDescription').hidden = !item.description;
    $('#lbPermalink').hidden = !rawConfig.showShare;
    lbCat.hidden = !item.category;
    if (item.category) lbCat.textContent = '#' + item.category;
    lbChips.textContent = '';
    const exif = item.exif || {};
    const camera = joinParts(exif.make, exif.model);
    if (camera) addChip('Camera', camera);
    if (exif.lens) addChip('Lens', exif.lens);
    if (exif.fnumber) addChip('Aperture', 'f/' + exif.fnumber);
    if (exif.exposure) addChip('Shutter', exif.exposure);
    if (exif.iso) addChip('ISO', exif.iso);
    if (exif.focal) addChip('Focal length', exif.focal);
    if (exif.taken) addChip('Captured at', exif.taken);
    if (item.width > 0 && item.height > 0) {
      addChip('Resolution', item.width + ' x ' + item.height);
    }
    stopChipsFling();
    lbChips.scrollLeft = 0;
    renderRating(item);
    updateHdrBadge(item);
  }

  function addChip(key, value) {
    const chip = document.createElement('span');
    chip.className = 'chip';
    const keyElement = document.createElement('span');
    keyElement.className = 'k';
    keyElement.textContent = key;
    const valueElement = document.createElement('span');
    valueElement.className = 'v';
    valueElement.textContent = value;
    chip.appendChild(keyElement);
    chip.appendChild(valueElement);
    lbChips.appendChild(chip);
  }

  function joinParts() {
    const values = [];
    for (let index = 0; index < arguments.length; index++) {
      if (arguments[index]) values.push(String(arguments[index]).trim());
    }
    return values.join(' ');
  }

  function ratingBaseline(item) {
    if (!item) return 0;
    return Math.max(0, Math.min(5, Math.round(Number(item.rating) || 0)));
  }

  function renderRating(item) {
    const value = item && ratings.has(item.id) ? ratings.get(item.id) : ratingBaseline(item);
    lbRatingStars.forEach((star, index) => {
      const on = index < value;
      star.classList.toggle('is-on', on);
      star.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  // Ratings stay in this tab only: the EXIF rating is the default and any
  // click is kept in memory until the page is closed or reloaded.
  let suppressRatingClickUntil = 0;
  lbRatingStars.forEach((star, index) => {
    const value = index + 1;
    star.addEventListener('pointerenter', () => {
      lbRatingStars.forEach((entry, i) => entry.classList.toggle('is-preview', i < value));
    });
    star.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (performance.now() < suppressRatingClickUntil) {
        suppressRatingClickUntil = 0;
        return;
      }
      const item = items[activeIndex];
      if (!item) return;
      const current = ratings.has(item.id) ? ratings.get(item.id) : ratingBaseline(item);
      ratings.set(item.id, current === value ? 0 : value);
      renderRating(item);
      lbRatingStars.forEach(entry => entry.classList.remove('is-preview'));
    });
  });
  // Clear the hover preview only when leaving the whole control; clearing it
  // between adjacent stars made the gold flicker while moving across them.
  if (lbRating) {
    lbRating.addEventListener('pointerleave', () => {
      lbRatingStars.forEach(entry => entry.classList.remove('is-preview'));
    });
  }

  // Touch screens have no hover. A drag across the stars previews the same
  // values as the mouse; lifting the finger commits the previewed value.
  let ratingTouch = null;
  function previewRating(value) {
    lbRatingStars.forEach((entry, i) => entry.classList.toggle('is-preview', i < value));
  }
  function ratingValueAt(clientX) {
    if (!lbRating || !lbRatingStars.length) return 0;
    const bounds = lbRating.getBoundingClientRect();
    if (clientX < bounds.left - 16 || clientX > bounds.right + 16) return 0;
    let value = 0;
    let best = Infinity;
    lbRatingStars.forEach((star, index) => {
      const rect = star.getBoundingClientRect();
      const distance = Math.abs(clientX - (rect.left + rect.width / 2));
      if (distance < best) { best = distance; value = index + 1; }
    });
    return value;
  }
  function finishRatingTouch(event, commit) {
    if (!ratingTouch || event.pointerId !== ratingTouch.pointerId) return;
    const touch = ratingTouch;
    ratingTouch = null;
    try { lbRating.releasePointerCapture(event.pointerId); } catch (error) {}
    previewRating(0);
    if (!commit || touch.value < 1) return;
    const item = items[activeIndex];
    if (!item) return;
    const current = ratings.has(item.id) ? ratings.get(item.id) : ratingBaseline(item);
    ratings.set(item.id, touch.moved ? touch.value : (current === touch.value ? 0 : touch.value));
    renderRating(item);
    suppressRatingClickUntil = performance.now() + 600;
  }
  if (lbRating) {
    lbRating.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' || !lbRatingStars.length) return;
      if (!items[activeIndex]) return;
      event.preventDefault();
      event.stopPropagation();
      const value = ratingValueAt(event.clientX);
      ratingTouch = { pointerId: event.pointerId, value, startValue: value, moved: false };
      previewRating(value);
      try { lbRating.setPointerCapture(event.pointerId); } catch (error) {}
    });
    lbRating.addEventListener('pointermove', (event) => {
      if (!ratingTouch || event.pointerId !== ratingTouch.pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      const value = ratingValueAt(event.clientX);
      if (value !== ratingTouch.startValue) ratingTouch.moved = true;
      ratingTouch.value = value;
      previewRating(value);
    });
    lbRating.addEventListener('pointerup', (event) => {
      if (event.pointerType === 'mouse') return;
      event.preventDefault();
      event.stopPropagation();
      finishRatingTouch(event, true);
    });
    lbRating.addEventListener('pointercancel', (event) => {
      finishRatingTouch(event, false);
    });
  }

  // The EXIF row is one horizontal scroller. The lightbox's touch-action is
  // reserved for photo paging, so drag it directly and give it momentum.
  // the same momentum/deceleration as the wall.
  let chipsDrag = null;
  let chipsSamples = [];
  let chipsFling = 0;
  let chipsWheelVelocity = 0;
  const CHIPS_FLING_TIME_CONSTANT = 200;
  const CHIPS_FLING_MAX_VELOCITY = 4;
  const CHIPS_FLING_SCALE = 0.8;
  function stopChipsFling() {
    if (chipsFling) cancelAnimationFrame(chipsFling);
    chipsFling = 0;
  }
  function startChipsFling(velocity) {
    stopChipsFling();
    if (reducedMotion) return;
    const scaled = (velocity || 0) * CHIPS_FLING_SCALE;
    let current = Math.max(-CHIPS_FLING_MAX_VELOCITY, Math.min(CHIPS_FLING_MAX_VELOCITY, scaled));
    if (Math.abs(current) < FLING_MIN_VELOCITY) return;
    let last = performance.now();
    const step = now => {
      const deltaTime = Math.min(FLING_FRAME_MAX, Math.max(0, now - last));
      last = now;
      const max = Math.max(0, lbChips.scrollWidth - lbChips.clientWidth);
      lbChips.scrollLeft = Math.max(0, Math.min(max, lbChips.scrollLeft + current * deltaTime));
      current *= Math.exp(-deltaTime / CHIPS_FLING_TIME_CONSTANT);
      if (Math.abs(current) > FLING_MIN_VELOCITY) chipsFling = requestAnimationFrame(step);
      else chipsFling = 0;
    };
    chipsFling = requestAnimationFrame(step);
  }
  lbChips.addEventListener('pointerdown', function (event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    stopChipsFling();
    chipsSamples = [{ x: event.clientX, time: performance.now() }];
    chipsDrag = { id: event.pointerId, x: event.clientX, left: lbChips.scrollLeft, moved: false };
    try { lbChips.setPointerCapture(event.pointerId); } catch (_) {}
  });
  lbChips.addEventListener('pointermove', function (event) {
    if (!chipsDrag || event.pointerId !== chipsDrag.id) return;
    const now = performance.now();
    chipsSamples.push({ x: event.clientX, time: now });
    while (chipsSamples.length > 2 && now - chipsSamples[0].time > FLING_SAMPLE_MS) chipsSamples.shift();
    const dx = event.clientX - chipsDrag.x;
    if (!chipsDrag.moved && Math.abs(dx) < 3) return;
    chipsDrag.moved = true;
    lbChips.scrollLeft = chipsDrag.left - dx;
    if (event.cancelable) event.preventDefault();
  });
  function endChipsDrag(event) {
    if (!chipsDrag || event.pointerId !== chipsDrag.id) return;
    const drag = chipsDrag;
    chipsDrag = null;
    if (!drag.moved || event.type === 'pointercancel') return;
    const velocity = releaseVelocity(chipsSamples, event.clientX, performance.now());
    startChipsFling(-velocity);
  }
  lbChips.addEventListener('pointerup', endChipsDrag);
  lbChips.addEventListener('pointercancel', endChipsDrag);
  lbChips.addEventListener('wheel', function (event) {
    if (lbChips.scrollWidth <= lbChips.clientWidth) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    // Feed the wheel into the same momentum loop as the drag instead of
    // assigning scrollLeft per notch (which jumps between positions).
    const impulse = delta * 0.008;
    if (chipsWheelVelocity * impulse < 0) chipsWheelVelocity *= 0.25;
    chipsWheelVelocity = Math.max(-CHIPS_FLING_MAX_VELOCITY, Math.min(CHIPS_FLING_MAX_VELOCITY, chipsWheelVelocity + impulse));
    startChipsFling(chipsWheelVelocity);
  }, { passive: false });

  // iOS Safari can cancel the pointer stream when an ancestor's touch-action
  // claims the gesture. The scroller sets touch-action:none, and this explicit
  // touch path drives the same drag + momentum as the pointer path.
  let chipsTouchId = null;
  lbChips.addEventListener('touchstart', function (event) {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    chipsTouchId = touch.identifier;
    stopChipsFling();
    chipsSamples = [{ x: touch.clientX, time: performance.now() }];
    chipsDrag = { id: 'touch', x: touch.clientX, left: lbChips.scrollLeft, moved: false };
    if (event.cancelable) event.preventDefault();
  }, { passive: false });
  lbChips.addEventListener('touchmove', function (event) {
    if (chipsTouchId === null || !chipsDrag || chipsDrag.id !== 'touch') return;
    let touch = null;
    for (let index = 0; index < event.touches.length; index++) {
      if (event.touches[index].identifier === chipsTouchId) { touch = event.touches[index]; break; }
    }
    if (!touch) return;
    const now = performance.now();
    chipsSamples.push({ x: touch.clientX, time: now });
    while (chipsSamples.length > 2 && now - chipsSamples[0].time > FLING_SAMPLE_MS) chipsSamples.shift();
    const dx = touch.clientX - chipsDrag.x;
    if (!chipsDrag.moved && Math.abs(dx) < 3) {
      if (event.cancelable) event.preventDefault();
      return;
    }
    chipsDrag.moved = true;
    lbChips.scrollLeft = chipsDrag.left - dx;
    if (event.cancelable) event.preventDefault();
  }, { passive: false });
  function endChipsTouch(event) {
    if (chipsTouchId === null) return;
    let touch = null;
    for (let index = 0; index < event.changedTouches.length; index++) {
      if (event.changedTouches[index].identifier === chipsTouchId) { touch = event.changedTouches[index]; break; }
    }
    const drag = chipsDrag;
    chipsTouchId = null;
    chipsDrag = null;
    if (!drag || !drag.moved || event.type === 'touchcancel' || !touch) return;
    const velocity = releaseVelocity(chipsSamples, touch.clientX, performance.now());
    startChipsFling(-velocity);
  }
  lbChips.addEventListener('touchend', endChipsTouch);
  lbChips.addEventListener('touchcancel', endChipsTouch);

  /* ---------- Full-screen image viewer gestures ---------- */
  function viewerImageTarget(target) {
    return !!(target && target.closest && target.closest('.focus-photo') === activeOverlay);
  }

  function viewerControlTarget(target) {
    return !!(target && target.closest && target.closest('button, a, #lbInfo, #lbRating'));
  }

  function viewerPointerDown(event) {
    if (!viewerOpen || viewerTransition || scene.mode !== 'focused') return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    clearViewerTapTimer();
    if (viewerControlTarget(event.target)) {
      viewerLastTap = null;
      return;
    }
    if (!viewerImageTarget(event.target)) {
      if (event.target === lightbox && !viewerPointers.size && !viewerBackground) {
        viewerBackground = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
        try { lightbox.setPointerCapture(event.pointerId); } catch (_) {}
      }
      return;
    }
    if (viewerBackground) return;
    if (viewerPointers.size >= 2) return;
    viewerPointers.set(event.pointerId, {
      id: event.pointerId,
      type: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      startPanX: viewerPanX,
      startPanY: viewerPanY,
      moved: false,
    });
    try { lightbox.setPointerCapture(event.pointerId); } catch (_) {}
    if (viewerPointers.size === 2) {
      const entries = [...viewerPointers.values()];
      const midX = (entries[0].x + entries[1].x) / 2;
      const midY = (entries[0].y + entries[1].y) / 2;
      viewerPinch = {
        distance: Math.max(1, Math.hypot(entries[0].x - entries[1].x, entries[0].y - entries[1].y)),
        zoom: viewerZoom,
        u: (midX - viewerFit.left - viewerPanX) / viewerZoom,
        v: (midY - viewerFit.top - viewerPanY) / viewerZoom,
      };
      viewerLastTap = null;
      entries.forEach(entry => { entry.moved = true; });
    }
  }

  function viewerPointerMove(event) {
    if (!viewerOpen) return;
    if (viewerBackground && viewerBackground.id === event.pointerId) {
      if (Math.hypot(event.clientX - viewerBackground.x, event.clientY - viewerBackground.y) > 10) {
        viewerBackground.moved = true;
      }
      return;
    }
    const entry = viewerPointers.get(event.pointerId);
    if (!entry) return;
    entry.x = event.clientX;
    entry.y = event.clientY;
    if (!entry.moved && Math.hypot(event.clientX - entry.startX, event.clientY - entry.startY) > 8) {
      entry.moved = true;
    }
    if (viewerPinch && viewerPointers.size >= 2) {
      const entries = [...viewerPointers.values()].slice(0, 2);
      const midX = (entries[0].x + entries[1].x) / 2;
      const midY = (entries[0].y + entries[1].y) / 2;
      const distance = Math.max(1, Math.hypot(entries[0].x - entries[1].x, entries[0].y - entries[1].y));
      viewerZoom = Math.max(1, Math.min(VIEWER_MAX_ZOOM,
        viewerPinch.zoom * distance / viewerPinch.distance));
      viewerPanX = midX - viewerFit.left - viewerPinch.u * viewerZoom;
      viewerPanY = midY - viewerFit.top - viewerPinch.v * viewerZoom;
      clampViewerPan();
      applyViewerOverlay(activeOverlay);
      return;
    }
    if (!entry.moved || viewerZoom <= 1.01) return;
    viewerPanX = entry.startPanX + event.clientX - entry.startX;
    viewerPanY = entry.startPanY + event.clientY - entry.startY;
    clampViewerPan();
    applyViewerTransform(activeOverlay);
  }

  function finishViewerPointer(event, cancelled) {
    if (!viewerOpen) return;
    if (viewerBackground && viewerBackground.id === event.pointerId) {
      const press = viewerBackground;
      viewerBackground = null;
      if (!cancelled && !press.moved) exitViewer();
      return;
    }
    const entry = viewerPointers.get(event.pointerId);
    if (!entry) return;
    entry.x = event.clientX;
    entry.y = event.clientY;
    viewerPointers.delete(event.pointerId);
    if (viewerPinch) {
      viewerPinch = null;
      const remaining = [...viewerPointers.values()][0];
      if (remaining) {
        remaining.startX = remaining.x;
        remaining.startY = remaining.y;
        remaining.startPanX = viewerPanX;
        remaining.startPanY = viewerPanY;
        remaining.moved = true;
      }
      viewerLastTap = null;
      return;
    }
    if (cancelled) {
      viewerLastTap = null;
      return;
    }
    if (entry.moved) {
      if (!viewerPointers.size && entry.type !== 'mouse' && viewerZoom <= 1.01) {
        const dx = entry.x - entry.startX;
        const dy = entry.y - entry.startY;
        const threshold = Math.min(80, Math.max(48, vw * 0.12));
        if (Math.abs(dx) >= threshold && Math.abs(dx) > Math.abs(dy) * 1.3) {
          viewerLastTap = null;
          requestNavigation(dx < 0 ? 1 : -1);
        }
      }
      return;
    }
    if (!viewerPointers.size) handleViewerTap(entry.x, entry.y);
  }

  /* ---------- Lightbox and resize events ---------- */
  $('#lbClose').addEventListener('click', function () {
    closePhoto();
  });
  $('#lbReset').addEventListener('click', function () {
    if (!viewerOpen || viewerZoom <= 1) return;
    resetViewerZoom();
  });
  $('#lbPrev').addEventListener('click', function () {
    if (performance.now() < suppressNavClickUntil) { suppressNavClickUntil = 0; return; }
    requestNavigation(-1);
  });
  $('#lbNext').addEventListener('click', function () {
    if (performance.now() < suppressNavClickUntil) { suppressNavClickUntil = 0; return; }
    requestNavigation(1);
  });
  lightbox.addEventListener('wheel', beginLightboxWheelNavigation, { passive: false });
  lightbox.addEventListener('pointerdown', function (event) {
    suppressNavClickUntil = 0;
    if (viewerOpen) { viewerPointerDown(event); return; }
    if (event.pointerType === 'mouse') {
      if (event.target === lightbox) closePhoto();
      else if (event.button === 0 && viewerImageTarget(event.target) && scene.mode === 'focused') {
        detailPointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
        try { lightbox.setPointerCapture(event.pointerId); } catch (_) {}
      }
      return;
    }
    const navTrigger = !!(event.target.closest && event.target.closest('.lb-nav'));
    const eligible = (navTrigger || !event.target.closest('button, a, #lbInfo, #lbRating'))
      && scene.mode !== 'wall' && scene.mode !== 'closing';
    swipe.down(event.pointerId, event.clientX, event.clientY, event.timeStamp, vw, eligible);
    swipeBackdrop = event.target === lightbox;
    swipePhoto = viewerImageTarget(event.target);
    swipeNav = navTrigger && eligible;
    // Capture only an eligible gesture; native pan/pinch can still cancel it.
    if (eligible && !navTrigger) { try { lightbox.setPointerCapture(event.pointerId); } catch (_) {} }
  });
  lightbox.addEventListener('pointermove', event => {
    if (viewerOpen) { viewerPointerMove(event); return; }
    if (event.pointerType === 'mouse') {
      if (!detailPointer || detailPointer.id !== event.pointerId) return;
      if (Math.abs(event.clientX - detailPointer.x) > CLICK_MAX_MOVE
        || Math.abs(event.clientY - detailPointer.y) > CLICK_MAX_MOVE) {
        detailPointer.moved = true;
      }
      return;
    }
    swipe.move(event.pointerId, event.clientX, event.clientY);
  });
  lightbox.addEventListener('pointerup', event => {
    if (viewerOpen) { finishViewerPointer(event, false); return; }
    if (event.pointerType === 'mouse') {
      const press = detailPointer;
      if (!press || press.id !== event.pointerId) return;
      detailPointer = null;
      if (press.moved || scene.mode !== 'focused') return;
      enterViewer(event.clientX, event.clientY);
      return;
    }
    const result = swipe.up(event.pointerId, event.clientX, event.clientY, event.timeStamp);
    const fromNav = swipeNav;
    swipeNav = false;
    if (result?.direction) {
      if (fromNav) suppressNavClickUntil = performance.now() + 350;
      requestNavigation(result.direction); return;
    }
    if (!result?.tap) return;
    if (swipeBackdrop) { closePhoto(); return; }
    if (!swipePhoto || scene.mode !== 'focused') return;
    const press = photoLongPress;
    if (press && press.pointerId === event.pointerId
      && !press.moved && performance.now() - press.startedAt >= 550) return;
    enterViewer(event.clientX, event.clientY);
  });
  lightbox.addEventListener('pointercancel', event => {
    if (viewerOpen) { finishViewerPointer(event, true); return; }
    detailPointer = null;
    swipeNav = false;
    swipe.cancel(event.pointerId);
  });
  lightbox.addEventListener('lostpointercapture', event => {
    if (viewerOpen) { finishViewerPointer(event, true); return; }
    detailPointer = null;
    swipeNav = false;
    swipe.cancel(event.pointerId);
  });

  /* ---------- Touch long-press: photo-only viewer ---------- */
  // A long-press on the focused photograph opens the detail image URL in the
  // browser, which hands it to the platform's native image viewer: pinch-zoom,
  // save and share, with no gallery chrome around it.
  function cancelPhotoLongPress() {
    photoLongPress = null;
  }

  function openPhotoOnlyView() {
    if (scene.mode !== 'focused' || activeIndex < 0 || !activeOverlay) return;
    const src = hdrSource(activeIndex) || detailSource(activeIndex);
    if (!src) return;
    let url;
    try { url = new URL(src, location.href).href; } catch (_) { return; }
    // Keep the gallery in the original tab when a new one is allowed. If the
    // browser blocks the popup, navigate instead so the native viewer still opens.
    const viewer = window.open(url, '_blank');
    if (viewer) { try { viewer.opener = null; } catch (_) {} }
    else location.assign(url);
  }

  lightbox.addEventListener('pointerdown', function (event) {
    if (event.pointerType === 'mouse') return;
    if (viewerOpen) return;
    if (!event.isPrimary) { cancelPhotoLongPress(); return; }
    const target = event.target.closest ? event.target.closest('.focus-photo') : null;
    if (!target || target !== activeOverlay || scene.mode !== 'focused') return;
    photoLongPress = { pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      startedAt: performance.now(), moved: false };
  });
  lightbox.addEventListener('pointermove', function (event) {
    if (!photoLongPress || event.pointerId !== photoLongPress.pointerId) return;
    if (Math.abs(event.clientX - photoLongPress.x) > 10 ||
        Math.abs(event.clientY - photoLongPress.y) > 10) {
      photoLongPress.moved = true;
    }
  });
  lightbox.addEventListener('pointerup', function (event) {
    if (!photoLongPress || event.pointerId !== photoLongPress.pointerId) return;
    const press = photoLongPress;
    photoLongPress = null;
    if (press.moved || performance.now() - press.startedAt < 550) return;
    openPhotoOnlyView();
  });
  lightbox.addEventListener('pointercancel', cancelPhotoLongPress);
  lightbox.addEventListener('lostpointercapture', cancelPhotoLongPress);
  lightbox.addEventListener('contextmenu', function (event) {
    if (!photoLongPress || !event.target.closest) return;
    if (event.target.closest('.focus-photo')) event.preventDefault();
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && scene.mode !== 'wall') {
      event.preventDefault();
      if (viewerOpen) exitViewer(); else closePhoto();
      return;
    }
    if (scene.mode !== 'wall') {
      const photoFocused = !!activeOverlay
        && (document.activeElement === activeOverlay || activeOverlay.contains(document.activeElement));
      if (photoFocused && (event.key === 'Enter' || event.key === ' ')) {
        if (event.key === ' ') { event.preventDefault(); return; }
        if (event.repeat) return;
        event.preventDefault();
        if (viewerOpen) exitViewer(); else enterViewer();
        return;
      }
      if (viewerOpen && !event.ctrlKey && !event.metaKey && !event.altKey
        && ['+', '=', '-', '_', '0'].includes(event.key)) {
        event.preventDefault();
        clearViewerTapTimer();
        const centerX = vw / 2;
        const centerY = (uiVh || vh) / 2;
        if (event.key === '0') {
          resetViewerZoom();
        } else if (event.key === '+' || event.key === '=') {
          zoomViewerAt(centerX, centerY, viewerZoom * 1.5);
        } else {
          zoomViewerAt(centerX, centerY, viewerZoom / 1.5);
        }
        return;
      }
      if (event.key === 'Tab') {
        const controls = [...lightbox.querySelectorAll('button, a[href], [tabindex="0"]')].filter(function (el) {
          if (el.hidden) return false;
          const style = getComputedStyle(el);
          return style.display !== 'none' && style.visibility !== 'hidden';
        });
        const current = controls.indexOf(document.activeElement);
        event.preventDefault();
        controls[GalleryLayout.mod(current + (event.shiftKey ? -1 : 1), controls.length)].focus();
      } else if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(event.key)) {
        event.preventDefault(); requestNavigation(1);
      } else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key)) {
        event.preventDefault(); requestNavigation(-1);
      }
      return;
    }
    if (!stage.contains(document.activeElement)) return;
    const focused = brickByElement.get(document.activeElement);
    if (event.key === 'Enter' || event.key === ' ') {
      if (focused) { event.preventDefault(); openPhoto(focused.itemIdx, focused.el); }
    } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(event.key)) {
      event.preventDefault();
      const direction = ['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key) ? -1 : 1;
      const base = focused || findBrickCopy(0, orderPosByItem[keyboardIndex], 1);
      const next = mountBrick(geometry.at(base.row, base.ordinal + direction));
      keyboardIndex = next.itemIdx;
      setPan(vw / 2 - next.x - next.w / 2);
      ensureVisibleForCameras([normalCamera()]);
      const target = semantic.get(keyboardIndex);
      if (target) target.el.focus({ preventScroll: true });
    }
  });
  document.addEventListener('keyup', function (event) {
    if (event.key !== ' ' || scene.mode !== 'focused') return;
    if (!activeOverlay || (document.activeElement !== activeOverlay
      && !activeOverlay.contains(document.activeElement))) return;
    event.preventDefault();
    if (viewerOpen) exitViewer(); else enterViewer();
  });

  function resizeViewerLayout() {
    if (!viewerOpen) return;
    viewerFit = viewerFitRect();
    activeOverlayRect = viewerFit;
    if (activeOverlay) {
      clampViewerPan();
      applyViewerOverlay(activeOverlay);
      upgradeOverlay(activeOverlay, activeIndex);
    }
    anchorLightboxInfo(viewerFit);
    scheduleDetailNavSync();
  }

  let resizeTimer = null;
  function handleResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      finishViewerTransition();
      fitBehindChrome();
      if (scene.mode === 'wall') {
        layout();
        return;
      }
      if (scene.mode !== 'focused' || !activePlacement) {
        invalidateCloseCover();
        layoutDeferred = true;
        if (scene.mode !== 'closing') closePhoto();
        return;
      }
      updateViewport();
      invalidateCloseCover();
      activeCamera = cameraForPlacement(activePlacement);
      if (viewerOpen) {
        resizeViewerLayout();
        setWallState(activeCamera);
        ensureVisibleForCameras([activeCamera]);
        layoutDeferred = true;
        closePreparation = null;
        scheduleCloseCoverCapture(scene.token);
        return;
      }
      activeOverlayRect = floatingRect(activePlacement, activeCamera);
      anchorLightboxInfo(activeOverlayRect);
      setWallState(activeCamera);
      setOverlayRect(activeOverlay, activeOverlayRect);
      scheduleDetailNavSync();
      ensureVisibleForCameras([activeCamera]);
      layoutDeferred = true;
      closePreparation = null;
      if (activeOverlay) upgradeOverlay(activeOverlay, activeIndex);
      scheduleCloseCoverCapture(scene.token);
    }, 120);
  }

  // Safari's toolbar changes the visual viewport, not the wall's large-viewport
  // geometry. Rebuilding the wall here while a drag is in progress made every
  // brick flash, so only the fixed UI is remeasured.
  function handleVisualResize() {
    if (!behindChrome) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      finishViewerTransition();
      updateViewport();
      if (scene.mode === 'focused' && activePlacement) {
        invalidateCloseCover();
        activeCamera = cameraForPlacement(activePlacement);
        if (viewerOpen) {
          resizeViewerLayout();
          setWallState(activeCamera);
          ensureVisibleForCameras([activeCamera]);
          closePreparation = null;
          scheduleCloseCoverCapture(scene.token);
          return;
        }
        activeOverlayRect = floatingRect(activePlacement, activeCamera);
        anchorLightboxInfo(activeOverlayRect);
        setWallState(activeCamera);
        if (activeOverlay) setOverlayRect(activeOverlay, activeOverlayRect);
        scheduleDetailNavSync();
        ensureVisibleForCameras([activeCamera]);
        closePreparation = null;
        if (activeOverlay) upgradeOverlay(activeOverlay, activeIndex);
        scheduleCloseCoverCapture(scene.token);
      } else if (scene.mode === 'wall') {
        invalidateCloseCover();
      }
    }, 120);
  }
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', handleResize);
  ['gesturestart', 'gesturechange'].forEach(function (name) {
    document.addEventListener(name, function (event) { event.preventDefault(); }, { passive: false });
  });
  if (behindChrome && window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleVisualResize);
  }

  function tone(index) {
    const color = items[index].averageColor;
    return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : '#d9d9d9';
  }

  setTimeout(function () { hint.classList.add('gone'); }, 7000);
  fitBehindChrome();
  layout();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(updateTopbarFade, function () {});
  }
  stage.dataset.mode = scene.mode;
  if (location.hash) openFromURL();
  window.addEventListener('pagehide', () => { rememberView(); stopInertia(); stopWheelInertia(); clearHdrPreloads(); clearViewerTapTimer(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { rememberView(); stopInertia(); stopWheelInertia(); swipe.reset(); imageLoader.pause(); clearHdrPreloads(); clearViewerTapTimer(); }
    else { imageLoader.resume(); if (scene.mode === 'wall') ensureVisibleForCameras([normalCamera()]); }
  });
})();
