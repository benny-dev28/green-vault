// Runs before anything is drawn, so the page never flashes in the wrong colours or language.
(function () {
  var known = ['en', 'es', 'fr', 'pt', 'de', 'ar', 'hi', 'zh', 'ru', 'ja'], prefs = {}, page = document.documentElement;
  try { prefs = JSON.parse(localStorage.getItem('prefs')) || {}; } catch (e) { /* storage is off */ }
  // Clients see their own browser's language until they choose one. The vault's owner starts in English.
  var client = /^#s-/.test(location.hash) || /^\/s\//.test(location.pathname), own = (navigator.language || 'en').slice(0, 2).toLowerCase();
  var lang = known.indexOf(prefs.lang) >= 0 ? prefs.lang : client && known.indexOf(own) >= 0 ? own : 'en';
  page.dataset.theme = prefs.theme === 'light' ? 'light' : 'dark';
  page.lang = lang; page.dir = lang === 'ar' ? 'rtl' : 'ltr';
  var bar = document.querySelector('meta[name=theme-color]'); if (bar) bar.content = prefs.theme === 'light' ? '#e6ece8' : '#040605';
})();
