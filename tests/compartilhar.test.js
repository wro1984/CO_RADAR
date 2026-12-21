// Botão "📲 Enviar": imagem da tela (canvas próprio, sem biblioteca de fora) + resumo, pela folha de compartilhar do celular (WhatsApp);
// sem ela, salva a imagem e abre o WhatsApp com o resumo. Confere o código; a imagem em si é conferida no navegador (README).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const f = app.slice(app.indexOf('async function compartilhar()'), app.indexOf('// ---------- desenho ----------'));

test('compartilha a imagem pelo sistema quando o aparelho aceita arquivo', () => {
  assert.match(f, /navigator\.canShare && navigator\.canShare\(\{ files: \[arquivo\] \}\)/);
  assert.match(f, /navigator\.share\(\{ files: \[arquivo\], title: 'Radar CO', text: texto \}\)/);
  assert.match(f, /e\.name === 'AbortError'\) return/);                 // cancelar não abre o WhatsApp
});

test('sem compartilhar arquivo: salva a imagem e abre o WhatsApp só com o resumo em texto', () => {
  assert.match(f, /window\.open\('https:\/\/wa\.me\/\?text=' \+ encodeURIComponent\(texto\), '_blank', 'noopener'\)/);
  assert.ok(!/wa\.me[^\n]*(cred|matricula|chave)/.test(f));
});

test('imagem e texto levam a marca de uso interno e a data/corte', () => {
  assert.match(app, /Uso interno · Radar CO v\$\{APP_VERSION\}/);
  assert.match(app, /linhas\.push\('Uso interno\.'\)/);
  assert.match(app, /corte \$\{corteHM\(\)\}/);
});

test('botão no lugar e nada carregado de fora (CSP)', () => {
  assert.match(html, /id="btCompartilhar"[^>]*aria-label="Enviar esta tela \(WhatsApp\)"/);
  assert.match(app, /\$\('btCompartilhar'\)\.addEventListener\('click'/);
  assert.ok(!/html2canvas|cdn\.|<script src="http/.test(app + html));
});

test('a imagem segue o modo da tabela na tela (Essencial ou Completa)', () => {
  const mapa = app.slice(app.indexOf('function canvasMapa()'), app.indexOf('function canvasGeral()'));
  const geral = app.slice(app.indexOf('function canvasGeral()'), app.indexOf('const canvasDaTela'));
  assert.match(mapa, /tela\.detalhe === 'completa'/);
  assert.match(geral, /tela\.compDetalhe === 'completa'/);
  for (const t of [mapa, geral]) { assert.match(t, /COLS_COMPLETA/); assert.match(t, /valoresCompleta\(o\)/); assert.match(t, /modoTxt\(/); }
  assert.match(app, /COLS_COMPLETA = \['Esperado', 'Limite', 'Δ esperado', 'Δ limite'\]/);
});

test('o resumo segue o recorte da tela e fica copiado (o WhatsApp pode descartar o texto da imagem)', () => {
  const r = app.slice(app.indexOf('function resumoTexto()'), app.indexOf('async function compartilhar()'));
  assert.match(r, /mapa \? atual\(\)/);                         // no Mapa: o nível aberto (cluster, cidade/AT)
  assert.match(r, /mapa \? recorteTxt\(\)/);
  assert.match(r, /L\.mapa\(base, \{ regional: tela\.regional, caminho: tela\.caminho, p \}\)/);
  assert.match(r, /Clusters da/);                               // regional filtrada na visão geral
  assert.match(f, /copiou = copiarResumo\(texto\)/);
  assert.match(r, /navigator\.clipboard\.writeText\(texto\)/);
});
