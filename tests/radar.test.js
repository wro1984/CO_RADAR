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
  assert.deepStrictEqual(b.regionais, ['CENTRO-OESTE', 'LESTE', 'MINAS', 'NORDESTE', 'NORTE', 'SP CAPITAL', 'SP INTERIOR', 'SUL']);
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

test('comparativo regional: as 8 regionais, mais acima do esperado primeiro, e a OLT em desvio contada na regional dela', () => {
  const c = L.comparativo(b, 'GERAL');
  assert.deepStrictEqual(c.map(x => x.r).sort(), ['CENTRO-OESTE', 'LESTE', 'MINAS', 'NORDESTE', 'NORTE', 'SP CAPITAL', 'SP INTERIOR', 'SUL']);
  for (let i = 1; i < c.length; i++) assert.ok((c[i - 1].desp ?? -Infinity) >= (c[i].desp ?? -Infinity));
  assert.ok(c.find(x => x.r === 'SUL').oltsDesvio >= 1);                // OLT-SU1103 foi inventada em desvio
});

test('produtos: participação na soma de BANDA, TV e VOZ, com esperado e limite de cada um', () => {
  const m = L.produtos(b, '');
  for (const x of m.itens) { assert.ok(x.esp != null && x.lim != null && x.st); assert.strictEqual(x.n, L.card(b, '', x.p).n); }
  assert.deepStrictEqual(m.itens.map(x => x.p).sort(), ['BANDA', 'TV', 'VOZ']);
  assert.strictEqual(m.soma, m.itens.reduce((a, x) => a + x.n, 0));
  assert.ok(Math.abs(m.itens.reduce((a, x) => a + x.pct, 0) - 100) < 0.5);
});

test('abrangência: sem baseline fora do denominador', () => {
  const a = L.abrangencia(b, 'GERAL');
  assert.strictEqual(a.OLT.total, 72);
  assert.strictEqual(a.OLT.semBaseline, 1);                              // OLT-LE2102 foi inventada sem histórico
  assert.strictEqual(a.OLT.comBaseline, 71);
  assert.ok(a.OLT.desvio >= 3);
  assert.strictEqual(a.LOCALIDADE.total, 24);                            // 22 cidades + 2 ATs
});

test('mapa: Brasil → regional → cluster → cidade/AT → OLT', () => {
  let m = L.mapa(b, { p: 'GERAL' });
  assert.strictEqual(m.nivel, 'REGIONAL'); assert.strictEqual(m.linhas.length, 8);
  m = L.mapa(b, { regional: 'SUL', p: 'GERAL' });
  assert.strictEqual(m.nivel, 'CLUSTER'); assert.deepStrictEqual(m.linhas.map(o => o.id).sort(), ['SU-CL1', 'SU-CL2']);
  const cl = m.linhas.find(o => o.id === 'SU-CL1');
  m = L.mapa(b, { regional: 'SUL', caminho: [cl], p: 'GERAL' });
  assert.strictEqual(m.nivel, 'LOCALIDADE'); assert.deepStrictEqual(m.linhas.map(o => o.id), ['CURITIBA', 'LONDRINA']);
  m = L.mapa(b, { regional: 'SUL', caminho: [cl, m.linhas[0]], p: 'GERAL' });
  assert.strictEqual(m.nivel, 'OLT'); assert.strictEqual(m.linhas.length, 3);
  assert.ok(m.linhas.every(o => o.r === 'SUL' && o.cl === 'SU-CL1' && o.l === 'CURITIBA'));
  assert.strictEqual(m.linhas[0].id, 'OLT-SU1103');                      // a mais acima do esperado primeiro
  assert.strictEqual(m.abrangencia.OLT.total, 3);
});

test('mapa: busca e filtro de faixa', () => {
  const m = L.mapa(b, { regional: 'SUL', caminho: [], p: 'GERAL' });
  assert.strictEqual(L.mapa(b, { regional: 'SUL', p: 'GERAL', busca: 'cl2' }).linhas.length, 1);
  assert.ok(L.mapa(b, { p: 'GERAL', regional: 'SUL', caminho: [m.linhas[0]], faixa: 'D' }).linhas.every(o => o.st === 'D'));
});

test('a entidade é a mesma nos produtos (para manter o caminho ao trocar de produto)', () => {
  const olt = b.ents.find(o => o.id === 'OLT-SU1103' && o.p === 'GERAL');
  const tv = L.entidade(b, olt.e, 'TV');
  assert.strictEqual(tv.id, 'OLT-SU1103'); assert.strictEqual(tv.p, 'TV');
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

test('OLTs em desvio embaixo de cada entidade (regional, cluster, cidade e Brasil)', () => {
  const ent = id => b.ents.find(o => o.id === id && o.p === 'GERAL');
  assert.strictEqual(L.oltsDe(b, 'GERAL', ent('SUL')), 1);
  assert.strictEqual(L.oltsDe(b, 'GERAL', ent('SU-CL1')), 1);
  assert.strictEqual(L.oltsDe(b, 'GERAL', ent('CURITIBA')), 1);
  assert.strictEqual(L.oltsDe(b, 'GERAL', ent('LONDRINA')), 0);
  assert.strictEqual(L.oltsDe(b, 'GERAL', ent('NACIONAL')), L.abrangencia(b, 'GERAL').OLT.desvio);
  assert.strictEqual(L.comparativo(b, 'GERAL').find(o => o.r === 'NORTE').oltsDesvio, L.oltsDe(b, 'GERAL', ent('NORTE')));
});

// posição no mapa pela tabela do IBGE (municipios.js, a mesma do app Dependência de Campo)
const IBGE = (() => { const w = {}; new Function('window', fs.readFileSync(path.join(__dirname, '..', 'municipios.js'), 'utf8'))(w); return w.MUNICIPIOS_IBGE; })();

test('mapa: cidade pelo nome (sem acento), cluster e regional no centro das suas cidades', () => {
  const ent = id => b.ents.find(o => o.id === id && o.p === 'GERAL');
  assert.deepStrictEqual(L.posicao(b, IBGE, ent('CURITIBA')), IBGE.PR.curitiba);
  assert.deepStrictEqual(L.posicao(b, IBGE, ent('OLT-SU1103')), IBGE.PR.curitiba);          // a OLT fica na cidade dela
  const cl = L.posicao(b, IBGE, ent('SU-CL1'));
  assert.ok(Math.abs(cl[0] - (IBGE.PR.curitiba[0] + IBGE.PR.londrina[0]) / 2) < 1e-5);
  assert.ok(L.posicao(b, IBGE, ent('SUL')));
  assert.strictEqual(L.posicao(b, IBGE, ent('NACIONAL')), null);
});

test('mapa: nome em vários estados decide pelo cluster (BOM JESUS com CAXIAS DO SUL = RS) ou pela distância (BELEM = PA)', () => {
  const ent = id => b.ents.find(o => o.id === id && o.p === 'GERAL');
  assert.ok(Object.keys(IBGE).filter(u => IBGE[u]['bom jesus']).length > 1);
  assert.deepStrictEqual(L.posicao(b, IBGE, ent('BOM JESUS')), IBGE.RS['bom jesus']);
  assert.ok(Object.keys(IBGE).filter(u => IBGE[u].belem).length > 1);
  assert.deepStrictEqual(L.posicao(b, IBGE, ent('BELEM')), IBGE.PA.belem);
  assert.deepStrictEqual(L.ufsDe(b, IBGE, ent('SU-CL2')), ['RS']);
  assert.deepStrictEqual(L.ufsDe(b, IBGE, ent('SUL')), ['PR', 'RS']);
});

test('mapa: sem como achar, fica sem posição (só na lista); cluster só de ATs também', () => {
  const ent = id => b.ents.find(o => o.id === id && o.p === 'GERAL');
  assert.strictEqual(L.posicao(b, IBGE, ent('SP-AT1')), null);
  assert.strictEqual(L.posicao(b, IBGE, ent('SC-CL1')), null);
  assert.deepStrictEqual(L.posicoes(b, IBGE).semPos.sort(), ['SP-AT1', 'SP-AT2']);
  assert.ok(L.posicao(b, IBGE, ent('SP CAPITAL')));                                          // a regional tem SAO PAULO
});

test('mapa: "CIDADE - UF" usa o estado do nome; regional sem cidade nenhuma usa a posição aproximada pelo nome', () => {
  const linha = (e, g, id, r, cl, tl, l) => [e, g, id, r, cl, tl, l, 'GERAL', 10, 8, 12, 'N', 8, null, null, null, null, null, 'N'];
  const mini = L.abrir(Object.assign({}, d, { ent: { c: d.ent.c, l: [linha(1, 'REGIONAL', 'NORDESTE', 'NORDESTE'), linha(2, 'CIDADE', 'BOM JESUS - PI', 'NORDESTE', 'X', 'CIDADE', 'BOM JESUS - PI'),
    linha(3, 'REGIONAL', 'CENTRO OESTE', 'CENTRO OESTE'), linha(4, 'AT', 'AT-9', 'CENTRO OESTE', 'Y', 'AT', 'AT-9')] } }));
  assert.deepStrictEqual(L.posicao(mini, IBGE, mini.ents[1]), IBGE.PI['bom jesus']);
  assert.deepStrictEqual(L.posicao(mini, IBGE, mini.ents[0]), IBGE.PI['bom jesus']);
  assert.ok(L.posicao(mini, IBGE, mini.ents[2]));                                            // "CENTRO OESTE": aproximada
  assert.strictEqual(L.normNome("São João d'Aliança"), 'sao joao daalianca'.replace('daa', 'da'));
});

test('clusters em desvio por regional e cidades/ATs em desvio por cluster', () => {
  const ent = id => b.ents.find(o => o.id === id && o.p === 'GERAL');
  const conta = (g, f) => b.ents.filter(o => o.p === 'GERAL' && o.st === 'D' && g.includes(o.g) && f(o)).length;
  assert.strictEqual(L.desvioAbaixo(b, 'GERAL', ent('SUL'), 'CLUSTER'), conta(['CLUSTER'], o => o.r === 'SUL'));
  assert.strictEqual(L.desvioAbaixo(b, 'GERAL', ent('SUL'), 'CLUSTER'), 1);                       // SU-CL1 foi inventado em desvio
  assert.strictEqual(L.desvioAbaixo(b, 'GERAL', ent('SU-CL1'), 'LOCALIDADE'), 1);                 // CURITIBA
  assert.strictEqual(L.desvioAbaixo(b, 'GERAL', ent('SU-CL2'), 'LOCALIDADE'), 0);
  assert.strictEqual(L.desvioAbaixo(b, 'GERAL', ent('NACIONAL'), 'CLUSTER'), conta(['CLUSTER'], () => true));
  assert.strictEqual(L.desvioAbaixo(b, 'GERAL', ent('NACIONAL'), 'LOCALIDADE'), conta(['CIDADE', 'AT'], () => true));
});

test('mapa: a coordenada do cadastro (bloco geo do MAPI) vale antes do nome no IBGE', () => {
  const d2 = JSON.parse(JSON.stringify(d));
  const b0 = L.abrir(d2), ent0 = id => b0.ents.find(o => o.id === id && o.p === 'GERAL');
  d2.geo = { v: 1, ref: '2026-12-20', p: { [ent0('SP-AT1').e]: [-23.6, -46.5, 'SP'], [ent0('SC-CL1').e]: [-23.61, -46.51, null], [ent0('SUL').e]: [-25, -50, null] } };
  const b2 = L.abrir(d2), ent = id => b2.ents.find(o => o.id === id && o.p === 'GERAL');
  assert.deepStrictEqual(L.posicao(b2, IBGE, ent('SP-AT1')), [-23.6, -46.5]);              // antes sem posição (bairro)
  assert.deepStrictEqual(L.posicao(b2, IBGE, ent('SC-CL1')), [-23.61, -46.51]);
  assert.deepStrictEqual(L.posicao(b2, IBGE, ent('SUL')), [-25, -50]);
  assert.deepStrictEqual(L.posicao(b2, IBGE, ent('CURITIBA')), IBGE.PR.curitiba);            // o que o cadastro não trouxe: IBGE, como antes
  assert.deepStrictEqual(L.posicoes(b2, IBGE).semPos, ['SP-AT2']);
  assert.ok(L.ufsDe(b2, IBGE, ent('SP CAPITAL')).includes('SP'));
  const d3 = JSON.parse(JSON.stringify(d)); d3.geo = { v: 1, p: { [ent0('SP-AT1').e]: ['x', null] } };   // valor estranho: ignorado
  assert.strictEqual(L.posicao(L.abrir(d3), IBGE, ent0('SP-AT1')), null);
});
