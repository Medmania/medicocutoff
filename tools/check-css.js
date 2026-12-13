#!/usr/bin/env node
/**
 * Fails if styles.css is missing classes the page actually uses.
 *
 * Tailwind only emits the classes it finds in the files listed in
 * tailwind.config.js. When a file is left off that list its styling silently
 * disappears, so this checks a few classes from each section of the page.
 */
const fs = require('fs');
const css = fs.readFileSync('styles.css', 'utf8');
const required = [
  ['bg-gradient-to-r', 'header gradients and buttons'],
  ['max-w-7xl', 'page container width'],
  ['grid', 'filter grid'],
  ['rounded-2xl', 'cards and paywall'],
  ['bg-slate-50', 'page background'],
  ['text-white', 'header text'],
  ['text-6xl', '404 page'],
];
const missing = required.filter(([cls]) => !css.includes('.' + cls.replace(/^\./, '')));
if (missing.length) {
  console.error('styles.css is missing classes:');
  for (const [cls, why] of missing) console.error(`  .${cls}  (${why})`);
  console.error('\nRun: npm run build:css');
  process.exit(1);
}
console.log(`styles.css looks complete (${(css.length / 1024).toFixed(1)} KB)`);
