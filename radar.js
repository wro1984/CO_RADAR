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

  // participação de BANDA / TV / VOZ na soma dos três (não no GERAL); cada item leva a entidade inteira (esperado, limite, faixa)
  function produtos(b, regional) {
    const out = ['BANDA', 'TV', 'VOZ'].filter(p => b.produtos.includes(p)).map(p => ({ p, o: card(b, regional, p) })).filter(x => x.o);
    const soma = out.reduce((a, x) => a + x.o.n, 0);
    return { soma, itens: out.map(x => Object.assign({}, x.o, { p: x.p, pct: soma ? r1(100 * x.o.n / soma) : null })).sort((a, c) => c.n - a.n) };
  }

  // quantas OLTs em desvio cada entidade tem embaixo dela (regional, cluster ou cidade/AT), no produto
  function oltsEmDesvio(b, p) {
    const k = '_olts' + p;
    if (b[k]) return b[k];
    const m = new Map(), soma = c => m.set(c, (m.get(c) || 0) + 1);
    for (const o of doProduto(b, p)) if (o.g === 'OLT' && o.st === 'D') { soma('R|' + o.r); soma('C|' + o.r + '|' + o.cl); soma('L|' + chaveLocal(o)); }
    return (b[k] = m);
  }
  function oltsDe(b, p, o) {
    const m = oltsEmDesvio(b, p);
    if (o.g === 'NACIONAL') return [...m].filter(([c]) => c.startsWith('R|')).reduce((a, x) => a + x[1], 0);
    if (o.g === 'REGIONAL') return m.get('R|' + o.r) || 0;
    if (o.g === 'CLUSTER') return m.get('C|' + o.r + '|' + o.cl) || 0;
    if (o.g === 'CIDADE' || o.g === 'AT') return m.get('L|' + chaveLocal(o)) || 0;
    return o.st === 'D' ? 1 : 0;
  }

  // quantas entidades de um nível abaixo estão em desvio: clusters de uma regional (`CLUSTER`) ou cidades/ATs de um cluster (`LOCALIDADE`)
  function desvioAbaixo(b, p, o, nivel) {
    const k = '_desv' + p;
    if (!b[k]) {
      const m = new Map(), soma = c => m.set(c, (m.get(c) || 0) + 1);
      for (const x of doProduto(b, p)) {
        if (x.st !== 'D') continue;
        if (x.g === 'CLUSTER') { soma('C|R|' + x.r); soma('C|N'); }
        if (x.g === 'CIDADE' || x.g === 'AT') { soma('L|C|' + x.r + '|' + x.cl); soma('L|R|' + x.r); soma('L|N'); }
      }
      b[k] = m;
    }
    const m = b[k], pre = nivel === 'CLUSTER' ? 'C|' : 'L|';
    if (o.g === 'NACIONAL') return m.get(pre + 'N') || 0;
    if (o.g === 'REGIONAL') return m.get(pre + 'R|' + o.r) || 0;
    if (o.g === 'CLUSTER' && nivel === 'LOCALIDADE') return m.get('L|C|' + o.r + '|' + o.cl) || 0;
    return 0;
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


  // ---------- posição no mapa ----------
  // O snapshot não traz coordenada: a cidade é achada pelo nome na tabela do IBGE (municipios.js, por UF e nome sem acento).
  // Nome que existe em mais de um estado: vale o estado das outras cidades do mesmo cluster (depois, da regional); sem como decidir,
  // fica sem posição (aparece só na lista). Cluster = centro das suas cidades; regional = centro das suas cidades (sem nenhuma, uma
  // posição aproximada pelo nome da regional). A OLT não tem posição: o mapa mostra a cidade dela.
  const chaveLocal = o => [o.r, o.cl, o.tl, o.l].join('|');
  const normNome = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’`´]/g, '')
    .replace(/[-\s]+/g, ' ').trim();
  const REGIAO_APROX = {
    sul: [-27.6, -51.2], sp: [-23.2, -47.4], 'sp capital': [-23.55, -46.63], spc: [-23.55, -46.63], 'sao paulo capital': [-23.55, -46.63],
    'sp interior': [-22.3, -48.6], spi: [-22.3, -48.6], 'sao paulo interior': [-22.3, -48.6], leste: [-21.4, -42.4], lst: [-21.4, -42.4],
    minas: [-18.6, -44.6], mg: [-18.6, -44.6], 'minas gerais': [-18.6, -44.6], nordeste: [-8.8, -38.6], ne: [-8.8, -38.6],
    norte: [-3.5, -57.5], no: [-3.5, -57.5], 'centro oeste': [-15.2, -51.8], co: [-15.2, -51.8]
  };
  const media = pts => pts.length ? [r6(pts.reduce((a, x) => a + x[0], 0) / pts.length), r6(pts.reduce((a, x) => a + x[1], 0) / pts.length)] : null;
  const r6 = x => Math.round(x * 1e6) / 1e6;
  const distKm = (a, b, c, d) => { const t = Math.PI / 180, x = Math.sin((c - a) * t / 2) ** 2 + Math.cos(a * t) * Math.cos(c * t) * Math.sin((d - b) * t / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(x)); };

  function posicoes(b, ibge) {
    if (b._geo && b._geo.ibge === ibge) return b._geo;
    const idx = new Map();                                       // nome sem acento -> [[uf, lat, lon], ...]
    for (const [uf, cids] of Object.entries(ibge || {})) for (const [nome, ll] of Object.entries(cids)) {
      const k = normNome(nome); if (!idx.has(k)) idx.set(k, []); idx.get(k).push([uf, ll[0], ll[1]]);
    }
    const locais = new Map();
    for (const o of b.ents) if ((o.g === 'CIDADE' || o.g === 'AT') && !locais.has(chaveLocal(o))) locais.set(chaveLocal(o), o);
    const G = (b.d && b.d.geo && b.d.geo.p) || {}, doGeo = o => { const x = o && G[String(o.e)]; return x && typeof x[0] === 'number' && typeof x[1] === 'number' ? x : null; };
    const cand = new Map(), loc = new Map(), ufDe = new Map(), peloCadastro = new Set();
    for (const [k, o] of locais) {
      const x = doGeo(o);
      if (x) { loc.set(k, [x[0], x[1]]); peloCadastro.add(k); if (x[2]) ufDe.set(k, x[2]); cand.set(k, []); continue; }
      let nome = String(o.l || o.id || ''), uf = null;
      const m = /^(.*?)\s*[-/(]\s*([A-Za-z]{2})\)?$/.exec(nome.trim());
      if (m && ibge && ibge[m[2].toUpperCase()]) { nome = m[1]; uf = m[2].toUpperCase(); }
      let c = idx.get(normNome(nome)) || idx.get(normNome(nome.replace(/^AT\s+/i, ''))) || [];
      if (uf) c = c.filter(x => x[0] === uf);
      cand.set(k, c);
      if (c.length === 1) { loc.set(k, [c[0][1], c[0][2]]); ufDe.set(k, c[0][0]); }
    }
    // nome repetido em mais de um estado: o estado que mais aparece no cluster; depois, na regional
    const votos = (filtro) => { const v = {}; for (const [k, uf] of ufDe) if (filtro(locais.get(k))) v[uf] = (v[uf] || 0) + 1; return v; };
    const certos = new Map(loc), ufLoc = new Map(ufDe);
    for (const [k, c] of cand) {
      if (c.length < 2) continue;
      const o = locais.get(k);
      for (const v of [votos(x => x.r === o.r && x.cl === o.cl), votos(x => x.r === o.r)]) {
        const ord = c.map(x => [x, v[x[0]] || 0]).sort((a, z) => z[1] - a[1]);
        if (ord[0][1] > 0 && ord[0][1] > (ord[1] ? ord[1][1] : 0)) { loc.set(k, [ord[0][0][1], ord[0][0][2]]); ufLoc.set(k, ord[0][0][0]); break; }
      }
      if (loc.has(k)) continue;
      // nenhum estado em comum: o candidato mais perto das outras cidades do cluster (senão, da regional), se o segundo estiver bem mais longe
      for (const f of [x => x.r === o.r && x.cl === o.cl, x => x.r === o.r]) {
        const centro = media([...certos].filter(([kk]) => f(locais.get(kk))).map(([, ll]) => ll));
        if (!centro) continue;
        const ord = c.map(x => [x, distKm(centro[0], centro[1], x[1], x[2])]).sort((a, z) => a[1] - z[1]);
        if (ord[0][1] <= 2500 && (!ord[1] || ord[1][1] >= 1.5 * ord[0][1] + 50)) { loc.set(k, [ord[0][0][1], ord[0][0][2]]); ufLoc.set(k, ord[0][0][0]); break; }
      }
    }
    const clu = new Map(), reg = new Map(), semPos = [];
    const pontos = f => [...loc].filter(([k]) => f(locais.get(k))).map(([, ll]) => ll);
    for (const o of b.ents) {
      const gx = doGeo(o);
      if (o.g === 'CLUSTER' && !clu.has(o.r + '|' + o.cl)) clu.set(o.r + '|' + o.cl, gx ? [gx[0], gx[1]] : media(pontos(x => x.r === o.r && x.cl === o.cl)));
      if (o.g === 'REGIONAL' && !reg.has(o.r)) reg.set(o.r, (gx ? [gx[0], gx[1]] : null) || media(pontos(x => x.r === o.r)) || REGIAO_APROX[normNome(o.r)] || null);
    }
    for (const [k, o] of locais) if (!loc.has(k)) semPos.push(o.l);
    return (b._geo = { ibge, loc, clu, reg, semPos, ufLoc, locais, peloCadastro });
  }

  // posição de uma entidade (null = sem posição): OLT fica na cidade dela. Com o bloco `geo` do MAPI (cadastro corporativo da Dependência de
  // Campo), a coordenada dele vale primeiro; o nome no IBGE fica para o que o cadastro não achou.
  function posicao(b, ibge, o) {
    const g = posicoes(b, ibge);
    if (o.g === 'REGIONAL') return g.reg.get(o.r) || null;
    if (o.g === 'CLUSTER') return g.clu.get(o.r + '|' + o.cl) || null;
    if (o.g === 'CIDADE' || o.g === 'AT' || o.g === 'OLT') return g.loc.get(chaveLocal(o)) || null;
    return null;
  }

  // estados (UF) onde a entidade tem cidades com posição: para destacar no mapa
  function ufsDe(b, ibge, o) {
    const g = posicoes(b, ibge), out = new Set();
    for (const [k, uf] of g.ufLoc) {
      const x = g.locais.get(k);
      if (o.g === 'NACIONAL' || (x.r === o.r && (o.g === 'REGIONAL' || (x.cl === o.cl && (o.g === 'CLUSTER' || x.l === o.l))))) out.add(uf);
    }
    return [...out].sort();
  }

  function csv(colunas, linhas, sep = ';') {
    const enc = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    return [colunas.map(c => enc(c[1])).join(sep), ...linhas.map(o => colunas.map(c => enc(o[c[0]])).join(sep))].join('\r\n');
  }

  const api = { NIVEIS, FAIXA, ROTULO, confere, abrir, card, serie, comparativo, produtos, oltsDe, desvioAbaixo, abrangencia, mapa, nivelDoMapa, entidade,
    minutosDesdeCorte, atrasado, normNome, posicoes, posicao, ufsDe, csv };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RDLogica = api;
})(typeof self !== 'undefined' ? self : globalThis);
