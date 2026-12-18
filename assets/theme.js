'use strict';
// Loaded synchronously in <head> so a saved theme applies before first paint.
try {
  const theme = localStorage.getItem('paperaudit.theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch { /* Without storage the dashboard follows the system theme. */ }
