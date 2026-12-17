/* Page-level settings. Edit this file; no rebuild is required. */
window.GALLERY_CONFIG = {
  title: 'MY GALLERY',
  subtitle: 'Photography portfolio · drag to explore, click to open',
  showSubtitle: false,

  /* Available themes: 'dark' or 'light'. */
  theme: 'light',

  /* Optional features. Defaults preserve the original uncluttered wall. */
  showShare: false,
  showCollections: false,
  order: 'shuffle', /* 'curated' uses catalog.json order values */

  /* Optional runtime gallery source: URL string, function, or { load() }.
     Leave null to use the generated gallery.js. */
  gallerySource: null,
};

document.documentElement.dataset.theme =
  window.GALLERY_CONFIG.theme === 'light' ? 'light' : 'dark';
