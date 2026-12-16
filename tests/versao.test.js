// O mesmo número de versão em app.js, cripto.js, sw.js e nos ?v= do index.html (senão o celular fica com arquivos
// de versões diferentes no cache); CSP só com o Worker dos dados; o service worker só mexe nos próprios caches.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ler = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('versões iguais', () => {
  const app = ler('app.js').match(/APP_VERSION = '([^']+)'/)[1];
  assert.strictEqual(ler('cripto.js').match(/VERSAO = '([^']+)'/)[1], app);
  assert.strictEqual(ler('sw.js').match(/VERSION = '([^']+)'/)[1], app);
  const vs = [...ler('index.html').matchAll(/\?v=([0-9.]+)/g)].map(m => m[1]);
  assert.ok(vs.length >= 4);
  vs.forEach(v => assert.strictEqual(v, app));
});

test('todo arquivo do app está no CORE do service worker e no index.html', () => {
  const core = ler('sw.js');
  for (const f of ['index.html', 'app.js', 'cripto.js', 'radar.js', 'config.js', 'estilo.css', 'leaflet.js', 'leaflet.css', 'mapa-base.js', 'municipios.js',
    'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'])
    assert.ok(core.includes(`'${f}'`), f);
  for (const f of ['leaflet.js', 'municipios.js', 'mapa-base.js', 'config.js', 'cripto.js', 'radar.js', 'app.js']) assert.ok(ler('index.html').includes(`src="${f}?v=`), f);
  for (const f of ['leaflet.css', 'estilo.css']) assert.ok(ler('index.html').includes(`href="${f}?v=`), f);
  for (const f of ['icons/icon-192.png', 'icons/icon-512.png']) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f);
});

test('nada carregado de fora e o endereço dos dados bate com a CSP', () => {
  const html = ler('index.html');
  assert.ok(!/(src|href)="https?:/.test(html));
  const csp = html.match(/connect-src ([^;]+);/)[1];
  const fora = csp.match(/https:\/\/[^ ]+/g) || [];
  const cfg = ler('config.js').match(/dados: '(https:\/\/[^/']+)\/[^']*'/);
  assert.ok(cfg, 'config.js sem o endereço dos dados');
  assert.deepStrictEqual(fora, [cfg[1]]);                     // só o Worker dos dados
  assert.match(ler('config.js'), /\/radar\/'/);              // pasta deste app no Worker
  assert.match(html, /default-src 'self'/);
  assert.match(html, /img-src 'self' data: blob: https:\/\/server\.arcgisonline\.com;/);   // só os nomes das cidades do mapa (Esri)
  assert.match(html, /script-src 'self';/);                   // sem script inline
  assert.ok(!/<script>/.test(html));
});

test('o service worker só mexe nos próprios caches', () => {
  const sw = ler('sw.js');
  assert.ok(sw.includes("k.startsWith('co-radar-v')"));
  assert.ok(!/caches\.delete\(k\)/.test(sw.replace("keys.filter(k => k.startsWith('co-radar-v') && k !== CACHE).map(k => caches.delete(k))", '')));
});

test('sem a inspeção técnica do POC (SQL, demo, importar JSON): fica só no MAPI', () => {
  const todo = ler('index.html') + ler('app.js') + ler('radar.js') + ler('estilo.css');
  for (const t of ['SELECT', 'Importar JSON', 'demo(', 'queryPicker', 'tb_radar_mobile']) assert.ok(!todo.includes(t), t);
});
