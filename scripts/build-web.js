// Builds the installable web app (for iPad and other browsers) into web-dist/. Run: npm run build:web
// The desktop app is not affected: it loads src/ directly.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'src');
const out = path.join(root, 'web-dist');
const { version } = require('../package.json');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'icons'), { recursive: true });

const appFiles = fs.readdirSync(src).filter((f) => !f.endsWith('.test.js'));
for (const f of appFiles) {
  let text = fs.readFileSync(path.join(src, f), 'utf8');
  if (f === 'web.js') text = text.replace('__VERSION__', version);
  if (f === 'index.html') {
    text = text.replace('<meta charset="UTF-8">', `<meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#2f6f62">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="Kanban">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <link rel="manifest" href="manifest.webmanifest">
  <link rel="apple-touch-icon" href="icons/apple-touch-icon.png">`);
  }
  if (f !== 'sw.js') fs.writeFileSync(path.join(out, f), text);
}

for (const [from, to] of [['icon-192.png', 'icon-192.png'], ['icon.png', 'icon-512.png'], ['apple-touch-icon.png', 'apple-touch-icon.png']]) {
  fs.copyFileSync(path.join(root, 'build', from), path.join(out, 'icons', to));
}

fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify({
  name: 'Kanban Project Manager',
  short_name: 'Kanban',
  start_url: './',
  scope: './',
  display: 'standalone',
  background_color: '#f7f6f3',
  theme_color: '#2f6f62',
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
  ],
}, null, 2));
fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify({ version }));

// Everything the app needs offline; version.json stays network-only so update checks see the truth.
const cached = ['./', ...fs.readdirSync(out).filter((f) => !['icons', 'version.json'].includes(f)), ...fs.readdirSync(path.join(out, 'icons')).map((f) => `icons/${f}`)];
const sw = fs.readFileSync(path.join(src, 'sw.js'), 'utf8')
  .replace('__VERSION__', version)
  .replace('__FILES__', JSON.stringify(cached));
fs.writeFileSync(path.join(out, 'sw.js'), sw);
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`web-dist/ built for v${version}: ${cached.length} files cached offline`);
