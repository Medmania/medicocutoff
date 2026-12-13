/** @type {import('tailwindcss').Config} */
const path = require('path');
module.exports = {
  // Every file that carries class names. Paths are absolute so the build works
  // whatever directory it is run from. A file left out here silently loses its
  // styling, which is what happened when 404.html was added.
  content: [
    path.join(__dirname, 'index.html'),
    path.join(__dirname, '404.html'),
  ],
  theme: { extend: {} },
  plugins: [],
};
