// Lógica do Radar (radar.js) sobre o conteúdo que o MAPI montou (tests/fixtures/pacote.json, campo `esperado`, dados inventados).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const L = require('../radar.js');
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'pacote.json'), 'utf8'));
const d = fx.esperado, b = L.abrir(d);

test('abre o formato compacto: entidades × produto e métricas derivadas', () => {
  assert.deepStrictEqual(b.produtos, ['GERAL', 'BANDA', 'TV', 'VOZ']);
  assert.deepStrictEqual(b.regionais, ['LESTE', 'SP', 'SUL']);
  assert.strictEqual(b.ents.length, d.ent.l.length);
  const o = b.ents.find(x => x.g === 'NACIONAL' && x.p === 'GERAL');
  assert.strictEqual(o.desp, o.n - o.esp);
  assert.strictEqual(o.pesp, Math.round(1000 * (o.n - o.esp) / o.esp) / 10);
});

test('formato desconhecido é recusado', () => {
  assert.throws(() => L.abrir({ v: 2 }), e => e.code === 'formato');
  assert.throws(() => L.abrir(Object.assign({}, d, { ent: null })), e => e.code === 'formato');
});

test('card do Brasil e da regional', () => {
  assert.strictEqual(L.card(b, '', 'GERAL').g, 'NACIONAL');
  const sul = L.card(b, 'SUL', 'BANDA');
  assert.strictEqual(sul.g, 'REGIONAL'); assert.strictEqual(sul.r, 'SUL'); assert.strictEqual(sul.p, 'BANDA');
  assert.strictEqual(L.card(b, 'NAO-EXISTE', 'GERAL'), null);
});

test('curva: faixas em ordem, a última termina no corte', () => {
  const s = L.serie(b, 'SUL', 'GERAL', 'FAIXA');
  assert.ok(s.length > 20);
  assert.strictEqual(s[s.length - 1].fim, d.corte.slice(11, 16));
  assert.strictEqual(s[s.length - 1].completa, false);                  // 14:00–14:10: faixa parcial
  for (let i = 1; i < s.length; i++) assert.ok(s[i].ini > s[i - 1].ini);
  const ac = L.serie(b, '', 'GERAL', 'ACUMULADO');
  assert.ok(ac[ac.length - 1].n >= ac[0].n);
  assert.deepStrictEqual(L.serie(b, 'SUL', 'X', 'FAIXA'), []);
});

test('comparativo regional: as 3 regionais, mais acima do esperado primeiro, e a OLT em desvio contada na regional dela', () => {
  const c = L.comparativo(b, 'GERAL');
  assert.deepStrictEqual(c.map(x => x.r).sort(), ['LESTE', 'SP', 'SUL']);
  for (let i = 1; i < c.length; i++) assert.ok((c[i - 1].desp ?? -Infinity) >= (c[i].desp ?? -Infinity));
  assert.ok(c.find(x => x.r === 'SUL').oltsDesvio >= 1);                // OLT-SU103 foi inventada em desvio
});

test('produtos: participação na soma de BANDA, TV e VOZ', () => {
  const m = L.produtos(b, '');
  assert.deepStrictEqual(m.itens.map(x => x.p).sort(), ['BANDA', 'TV', 'VOZ']);
  assert.strictEqual(m.soma, m.itens.reduce((a, x) => a + x.n, 0));
  assert.ok(Math.abs(m.itens.reduce((a, x) => a + x.pct, 0) - 100) < 0.5);
});

test('abrangência: sem baseline fora do denominador', () => {
  const a = L.abrangencia(b, 'GERAL');
  assert.strictEqual(a.OLT.total, 30);
  assert.strictEqual(a.OLT.semBaseline, 1);                              // OLT-LE205 foi inventada sem histórico
  assert.strictEqual(a.OLT.comBaseline, 29);
  assert.ok(a.OLT.desvio >= 1);
  assert.strictEqual(a.LOCALIDADE.total, 6);                             // 4 cidades + 2 ATs
});

test('mapa: Brasil → regional → cluster → cidade/AT → OLT', () => {
  let m = L.mapa(b, { p: 'GERAL' });
  assert.strictEqual(m.nivel, 'REGIONAL'); assert.strictEqual(m.linhas.length, 3);
  m = L.mapa(b, { regional: 'SUL', p: 'GERAL' });
  assert.strictEqual(m.nivel, 'CLUSTER'); assert.deepStrictEqual(m.linhas.map(o => o.id).sort(), ['SUL-CL1', 'SUL-CL2']);
  const cl = m.linhas.find(o => o.id === 'SUL-CL1');
  m = L.mapa(b, { regional: 'SUL', caminho: [cl], p: 'GERAL' });
  assert.strictEqual(m.nivel, 'LOCALIDADE'); assert.deepStrictEqual(m.linhas.map(o => o.id), ['CURITIBA']);
  m = L.mapa(b, { regional: 'SUL', caminho: [cl, m.linhas[0]], p: 'GERAL' });
  assert.strictEqual(m.nivel, 'OLT'); assert.strictEqual(m.linhas.length, 5);
  assert.ok(m.linhas.every(o => o.r === 'SUL' && o.cl === 'SUL-CL1' && o.l === 'CURITIBA'));
  assert.strictEqual(m.linhas[0].id, 'OLT-SU103');                       // a mais acima do esperado primeiro
  assert.strictEqual(m.abrangencia.OLT.total, 5);
});

test('mapa: busca e filtro de faixa', () => {
  const m = L.mapa(b, { regional: 'SUL', caminho: [], p: 'GERAL' });
  assert.strictEqual(L.mapa(b, { regional: 'SUL', p: 'GERAL', busca: 'cl2' }).linhas.length, 1);
  assert.ok(L.mapa(b, { p: 'GERAL', regional: 'SUL', caminho: [m.linhas[0]], faixa: 'D' }).linhas.every(o => o.st === 'D'));
});

test('a entidade é a mesma nos produtos (para manter o caminho ao trocar de produto)', () => {
  const olt = b.ents.find(o => o.id === 'OLT-SU103' && o.p === 'GERAL');
  const tv = L.entidade(b, olt.e, 'TV');
  assert.strictEqual(tv.id, 'OLT-SU103'); assert.strictEqual(tv.p, 'TV');
});

test('corte atrasado pela hora de Brasília', () => {
  const corte = { corte: '2026-12-08 14:10:00', regras: { atraso_alerta_min: 60 } };
  assert.strictEqual(L.minutosDesdeCorte(corte.corte, new Date('2026-12-08T17:40:00Z')), 30);     // 14:40 em Brasília
  assert.strictEqual(L.atrasado(corte, new Date('2026-12-08T17:40:00Z')), null);
  assert.strictEqual(L.atrasado(corte, new Date('2026-12-08T19:10:00Z')), 120);
  assert.strictEqual(L.minutosDesdeCorte('lixo'), null);
});

test('CSV com aspas, separador e acento', () => {
  const s = L.csv([['a', 'Nome'], ['b', 'Valor']], [{ a: 'x;"y"', b: 1.5 }, { a: 'São Paulo', b: null }]);
  assert.strictEqual(s, '"Nome";"Valor"\r\n"x;""y""";"1.5"\r\n"São Paulo";""');
});
