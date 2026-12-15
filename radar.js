/* Radar CO — lógica pura (sem tela), testada em tests/radar.test.js.
 *
 * O conteúdo vem PRONTO do MAPI (radar_app.py): a faixa de cada entidade já foi calculada com as regras do CO (st) e a do banco vai junto
 * (st_banco). Aqui só se abre o formato compacto e se fazem os recortes da tela: card, curva, comparativo regional, produtos, abrangência e
 * mapa (Regional → Cluster → Cidade/AT → OLT). Nenhuma regra de faixa é recalculada aqui.
 *
 * Formato (CONTEUDO_V do MAPI; mudou lá, muda aqui):
 *   {v:1, data, corte, produtos, regionais, regras,
 *    ent:   {c:[e,g,id,r,cl,tl,l,p,n,esp,lim,st,dias,mv,cm,sm,vd,cob,st_banco], l:[[…]]}   último corte, acumulado
 *    serie: {c:[ini,fim,completa,n,esp,lim,st], s:{"<regional ou vazio>|<produto>|<FAIXA|ACUMULADO>": [[…]]}}}
 */
(function (root) {
  'use strict';

  const NIVEIS = ['REGIONAL', 'CLUSTER', 'CIDADE', 'AT', 'OLT'];
  const FAIXA = { N: 'NORMAL', A: 'ATENCAO', D: 'DESVIO', S: 'SEM_BASELINE' };
  const ROTULO = { N: 'Dentro', A: 'Atenção', D: 'Desvio', S: 'Sem baseline' };
  const r1 = x => Math.round(x * 10) / 10;

  function confere(d) {
    if (!d || d.v !== 1 || !d.ent || !Array.isArray(d.ent.c) || !Array.isArray(d.ent.l) || !d.serie || typeof d.serie.s !== 'object'
        || !Array.isArray(d.produtos) || !d.produtos.length) {
      const e = new Error('Dados em formato desconhecido (atualize o app).'); e.code = 'formato'; throw e;
    }
  }

  // abre o formato compacto: lista de entidades (uma por entidade × produto) e índices para os recortes
  function abrir(d) {
    confere(d);
    const c = d.ent.c, ix = Object.fromEntries(c.map((k, i) => [k, i]));
    const ents = d.ent.l.map(l => {
      const o = {};
      for (const k of c) o[k] = l[ix[k]];
      o.desp = o.esp == null ? null : o.n - o.esp;
      o.pesp = o.esp ? r1(100 * (o.n - o.esp) / o.esp) : null;
      o.dlim = o.lim == null ? null : r1(o.n - o.lim);
      o.plim = o.lim ? r1(100 * (o.n - o.lim) / o.lim) : null;
      return o;
    });
    const porProd = {};
    for (const o of ents) (porProd[o.p] = porProd[o.p] || []).push(o);
    return { d, ents, porProd, produtos: d.produtos, regionais: d.regionais || [] };
  }

  const doProduto = (b, p) => b.porProd[p] || [];
  const porDelta = (a, b) => (b.desp == null ? -Infinity : b.desp) - (a.desp == null ? -Infinity : a.desp);

  // card do topo: Brasil ou a regional escolhida
  function card(b, regional, p) {
    return doProduto(b, p).find(o => regional ? (o.g === 'REGIONAL' && o.r === regional) : o.g === 'NACIONAL') || null;
  }

  // curva intra-hora (individual = FAIXA, acumulado = ACUMULADO)
  function serie(b, regional, p, tipo) {
    const s = b.d.serie, ix = Object.fromEntries(s.c.map((k, i) => [k, i]));
    return (s.s[`${regional || ''}|${p}|${tipo}`] || []).map(l => ({ ini: l[ix.ini], fim: l[ix.fim], completa: !!l[ix.completa], n: l[ix.n],
      esp: l[ix.esp], lim: l[ix.lim], st: l[ix.st] }));
  }

  // regionais lado a lado (sempre o Brasil inteiro), com quantas OLTs de cada uma estão em desvio
  function comparativo(b, p) {
    const lista = doProduto(b, p);
    const olts = {};
    for (const o of lista) if (o.g === 'OLT' && o.st === 'D') olts[o.r] = (olts[o.r] || 0) + 1;
    return lista.filter(o => o.g === 'REGIONAL').map(o => Object.assign({}, o, { oltsDesvio: olts[o.r] || 0 })).sort(porDelta);
  }

  // participação de BANDA / TV / VOZ na soma dos três (não no GERAL)
  function produtos(b, regional) {
    const out = ['BANDA', 'TV', 'VOZ'].filter(p => b.produtos.includes(p)).map(p => ({ p, o: card(b, regional, p) })).filter(x => x.o);
    const soma = out.reduce((a, x) => a + x.o.n, 0);
    return { soma, itens: out.map(x => ({ p: x.p, n: x.o.n, st: x.o.st, pct: soma ? r1(100 * x.o.n / soma) : null })).sort((a, c) => c.n - a.n) };
  }

  // abrangência: por nível, quantas entidades em desvio entre as que têm baseline
  function abrangencia(b, p, filtro) {
    const out = {};
    for (const o of doProduto(b, p)) {
      if (!NIVEIS.includes(o.g) || (filtro && !filtro(o))) continue;
      const g = (o.g === 'CIDADE' || o.g === 'AT') ? 'LOCALIDADE' : o.g;
      const a = out[g] || (out[g] = { total: 0, comBaseline: 0, desvio: 0, semBaseline: 0 });
      a.total++;
      if (o.st === 'S') a.semBaseline++; else a.comBaseline++;
      if (o.st === 'D') a.desvio++;
    }
    for (const a of Object.values(out)) a.pct = a.comBaseline ? r1(100 * a.desvio / a.comBaseline) : null;
    return out;
  }

  // mapa: o nível abaixo do último passo do caminho. caminho = lista de entidades escolhidas (o.e)
  function nivelDoMapa(regional, caminho) {
    const ult = caminho[caminho.length - 1];
    if (!ult) return regional ? 'CLUSTER' : 'REGIONAL';
    return ult.g === 'REGIONAL' ? 'CLUSTER' : ult.g === 'CLUSTER' ? 'LOCALIDADE' : 'OLT';
  }

  function filtroDoCaminho(regional, caminho) {
    const ult = caminho[caminho.length - 1];
    const r = (ult && ult.r) || regional, cl = ult && ult.g !== 'REGIONAL' ? ult.cl : null;
    const loc = ult && (ult.g === 'CIDADE' || ult.g === 'AT') ? ult : null;
    return o => (!r || o.r === r) && (!cl || o.cl === cl) && (!loc || (o.tl === loc.tl && o.l === loc.l));
  }

  function mapa(b, { regional = '', caminho = [], p = 'GERAL', busca = '', faixa = '' } = {}) {
    const nivel = nivelDoMapa(regional, caminho), noCaminho = filtroDoCaminho(regional, caminho);
    const q = String(busca || '').trim().toUpperCase();
    const linhas = doProduto(b, p).filter(o => (nivel === 'LOCALIDADE' ? (o.g === 'CIDADE' || o.g === 'AT') : o.g === nivel) && noCaminho(o)
      && (!faixa || o.st === faixa) && (!q || String(o.id).toUpperCase().includes(q))).sort(porDelta);
    return { nivel, linhas, abrangencia: abrangencia(b, p, noCaminho) };
  }

  // a entidade (no produto escolhido) pelo número `e`: para descer no mapa e montar a trilha
  function entidade(b, e, p) {
    return doProduto(b, p).find(o => o.e === e) || b.ents.find(o => o.e === e) || null;
  }

  // corte atrasado: compara o corte (hora de Brasília) com a hora do aparelho, também em Brasília
  function minutosDesdeCorte(corte, agora) {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(agora || new Date());
    const v = Object.fromEntries(f.map(x => [x.type, x.value]));
    const agoraSP = Date.UTC(+v.year, +v.month - 1, +v.day, +v.hour, +v.minute);
    const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)/.exec(corte || '');
    if (!m) return null;
    return Math.round((agoraSP - Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])) / 60000);
  }

  function atrasado(d, agora) {
    const min = minutosDesdeCorte(d.corte, agora), lim = (d.regras && d.regras.atraso_alerta_min) || 60;
    return min != null && min > lim ? min : null;
  }

  function csv(colunas, linhas, sep = ';') {
    const enc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    return [colunas.map(c => enc(c[1])).join(sep), ...linhas.map(o => colunas.map(c => enc(o[c[0]])).join(sep))].join('\r\n');
  }

  const api = { NIVEIS, FAIXA, ROTULO, confere, abrir, card, serie, comparativo, produtos, abrangencia, mapa, nivelDoMapa, entidade,
    minutosDesdeCorte, atrasado, csv };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RDLogica = api;
})(typeof self !== 'undefined' ? self : globalThis);
