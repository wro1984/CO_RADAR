/* Radar CO — telas (desenho do modelo "Radar CO Mobile V15 · Consolidação"; mapa no estilo do app Dependência de Campo).
 *
 * Fluxo: credencial do HUB neste aparelho -> baixa o dados.json (sempre da rede; cópia CIFRADA no cache para abrir sem rede) -> abre com
 * cripto.js -> desenha. Confere de novo no intervalo que a pessoa escolher (padrão 5 min) e ao voltar para o app. Nada aberto é guardado
 * no aparelho: só o dados.json cifrado e as escolhas da tela (regional, produto, tema, intervalo).
 *
 * A faixa de cada entidade vem PRONTA do MAPI (regras do CO, radar_app.py): este app só apresenta (recortes em radar.js).
 * Áreas: Visão geral (volume acumulado, evolução do dia, comparativo regional, produtos, abrangência) e Mapa (Leaflet: Regional → Cluster →
 * Cidade/AT → OLT; cidades posicionadas pela tabela do IBGE, municipios.js), com tabelas exportáveis (PNG, cópia, CSV) e o botão Enviar.
 */
(function () {
  'use strict';

  const APP_VERSION = '2.5.1';
  const PREF = 'co-radar-';                      // escolhas da tela neste aparelho (nada de dado)
  const HUB_URL = new URL('/', location.href).href;
  // aberto dentro do "HUB de Apps" do MAPI (?mapi): sem login do HUB, sem baixar o dados.json, sem service worker; os dados vêm do MAPI por mensagem
  const MODO_MAPI = window.parent !== window && new URLSearchParams(location.search).has('mapi');
  const CACHE_DADOS = 'co-radar-dados';          // última cópia (CIFRADA) do dados.json, para abrir sem rede
  const POR_PAGINA = 25;

  const K = window.RDCripto, L = window.RDLogica, IBGE = window.MUNICIPIOS_IBGE || null;
  const BASE = (function () {
    const b = String((window.RADAR_CONFIG && window.RADAR_CONFIG.dados) || '').trim();
    if (!b) return '';
    if (!/^https:\/\/[^/?#]+\/[^?#]*$/.test(b)) throw new Error('config.js: endereço dos dados inválido');
    return b.endsWith('/') ? b : b + '/';
  })();

  const $ = id => document.getElementById(id);
  const esc = v => v == null ? '' : String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = v => v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  const pct = v => v == null ? '—' : `${v > 0 ? '+' : ''}${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
  const guardar = (k, v) => { try { localStorage.setItem(PREF + k, v); } catch (e) { /* sem armazenamento: vale só nesta abertura */ } };
  const ler = k => { try { return localStorage.getItem(PREF + k); } catch (e) { return null; } };

  let bruto = null, base = null, cred = null, gerado = null, ultimoCarregar = 0;
  const tela = { regional: ler('regional') || '', produto: ler('produto') || 'GERAL', area: 'geral', tipo: 'FAIXA', foco: null,
    caminho: [], busca: '', faixa: '', pg: 0, ordem: 'volume', detalhe: 'essencial', compDetalhe: 'essencial',
    cartao: ler('cartao') === 'cards' ? 'cards' : 'faixa', abrangencia: ler('abrangencia') === 'cards' ? 'cards' : 'consolidado' };

  // ---------- dados ----------
  async function baixar() {
    const url = BASE + 'dados.json';
    let c = null;
    try { c = 'caches' in window ? await caches.open(CACHE_DADOS) : null; } catch (e) { c = null; }
    let r;
    try { r = await fetch(url, { cache: 'no-store' }); }
    catch (e) {
      r = c ? await c.match(url).catch(() => null) : null;                 // sem rede: a última cópia (cifrada)
      if (!r) { const x = new Error('Sem conexão com o servidor de dados.'); x.code = 'rede'; throw x; }
      const j = await r.json();
      j.__cache = true;
      return j;
    }
    if (r.status === 404) { const e = new Error('Ainda não há dados publicados.'); e.code = 'sem_dados'; throw e; }
    if (!r.ok) throw new Error('Não consegui baixar os dados (HTTP ' + r.status + ').');
    if (c) { try { await c.put(url, r.clone()); } catch (e) { /* sem espaço: segue sem guardar */ } }
    return r.json();
  }

  // acesso perdido: tira do aparelho a cópia (cifrada) dos dados
  async function apagarCopia() {
    if (!('caches' in window)) return;
    try { await caches.delete(CACHE_DADOS); } catch (e) { /* nada a apagar */ }
  }

  function usar(d) {
    bruto = d;
    base = L.abrir(d);
    if (!base.produtos.includes(tela.produto)) tela.produto = base.produtos[0];
    if (tela.regional && !base.regionais.includes(tela.regional)) tela.regional = '';
    // o caminho do mapa guarda só os números das entidades: refaz com os dados novos (some o que não existe mais)
    tela.caminho = tela.caminho.map(o => L.entidade(base, o.e, tela.produto)).filter(Boolean);
  }

  // ---------- modo MAPI ----------
  // O app avisa `co-radar:pronto` (só o aviso, sem dado algum) e o MAPI responde `co-radar:dados` com o conteúdo já aberto, a quem tem o app
  // liberado para a matrícula. Cada atualização repete o pedido. Só vale a mensagem da janela pai.
  let esperaMapi = null;
  function pedirAoMapi() {
    clearTimeout(esperaMapi);
    window.parent.postMessage({ tipo: 'co-radar:pronto', versao: APP_VERSION }, '*');
    if (!bruto) esperaMapi = setTimeout(() => { if (!bruto) telaAviso('🔌', 'O MAPI não respondeu', 'Volte e abra o app de novo pelo HUB de Apps do MAPI.', false); }, 30000);
  }
  function receberDoMapi(e) {
    if (e.source !== window.parent || !e.data || e.data.tipo !== 'co-radar:dados') return;
    clearTimeout(esperaMapi);
    const d = e.data.dados;
    if (e.data.erro || !d || d.v !== 1) {
      if (!bruto) telaAviso('⚠️', 'Não deu para abrir', e.data.erro ? String(e.data.erro) : 'O MAPI mandou dados em formato desconhecido.', false);
      return;
    }
    try { usar(d); } catch (err) { if (!bruto) telaAviso('⚠️', 'Não deu para abrir', err.message, false); return; }
    gerado = null; cred = null;
    marcarOffline(false); reiniciarContagem(); desenhar();
  }

  async function carregar() {
    if (MODO_MAPI) return pedirAoMapi();
    cred = await K.lerCredHub();
    if (!cred) {
      bruto = base = null; await apagarCopia();
      return telaAviso('🔐', 'Entre pelo HUB', 'Este app abre com o login do HUB dos apps. Entre no HUB com sua matrícula e chave e toque no atalho do Radar CO.', true);
    }
    let pacote;
    try { pacote = await baixar(); }
    catch (e) {
      if (bruto) return marcarOffline(true);
      return telaAviso('📡', e.code === 'sem_dados' ? 'Sem dados ainda' : 'Sem conexão', e.message, false);
    }
    reiniciarContagem();
    const doCache = !!pacote.__cache;
    if (pacote.gerado_em && pacote.gerado_em === gerado && bruto) { marcarOffline(doCache); return desenhar(); }
    try {
      usar(await K.abrir(pacote, cred));
      gerado = pacote.gerado_em || null;
    } catch (e) {
      if (e.code === 'sem_acesso') { bruto = base = null; await apagarCopia(); return telaAviso('🚫', 'Sem acesso', e.message, true); }
      return telaAviso('⚠️', 'Não deu para abrir', e.message, false);
    }
    marcarOffline(doCache);
    desenhar();
  }

  function marcarOffline(sim) { offline = !!sim; }

  function telaAviso(icone, titulo, texto, comHub) {
    $('nav').hidden = true; $('btCompartilhar').hidden = true;
    $('content').innerHTML = `<div class="aviso-tela"><div class="ico" aria-hidden="true">${icone}</div><h2>${esc(titulo)}</h2><p>${esc(texto)}</p>
      ${comHub && !MODO_MAPI ? `<a class="bt" href="${esc(HUB_URL)}">Abrir o HUB</a>` : '<button type="button" class="bt" id="btTentar">Tentar de novo</button>'}</div>`;
    const t = $('btTentar'); if (t) t.onclick = () => { ultimoCarregar = Date.now(); carregar(); };
  }

  // ---------- peças (desenho do modelo V15 "Consolidação": topo roxo, filtros no cartão, seções, navegação embaixo) ----------
  const COR_ST = { N: 'green', A: 'amber', D: 'red', S: 'gray' };
  const TXT_ST = { N: 'Dentro do esperado', A: 'Acima do esperado', D: 'Acima do limite', S: 'Sem baseline' };
  const cls = o => COR_ST[o && o.st] || 'gray';
  const I = n => `<svg class="ico" aria-hidden="true"><use href="#${n}"/></svg>`;
  const fmtDelta = v => v == null ? '—' : (v > 0 ? '+' : '') + fmt(v);
  const fmtp = v => v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%';
  const nomeProduto = p => p === 'TV' ? 'TV' : String(p).charAt(0) + String(p).slice(1).toLowerCase();
  // nome para a tela: "SAO PAULO" -> "Sao Paulo"; siglas de até 2 letras e códigos com número ficam como vieram
  const MINUSC = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  const bonito = s => /\d/.test(String(s || '')) ? String(s) : String(s || '').toLowerCase().replace(/[^\s-]+/g, (w, i) => w.length <= 2 && !MINUSC.has(w) ? w.toUpperCase()
    : (i && MINUSC.has(w)) ? w : w.charAt(0).toUpperCase() + w.slice(1));
  const nomeDe = o => o.g === 'NACIONAL' ? 'Brasil' : o.g === 'OLT' ? String(o.id) : bonito(o.id);
  const nomeNivel = { REGIONAL: 'Regionais', CLUSTER: 'Clusters', LOCALIDADE: 'Cidades / ATs', OLT: 'OLTs' };
  const nomeTipo = { NACIONAL: 'Brasil', REGIONAL: 'Regional', CLUSTER: 'Cluster', CIDADE: 'Cidade', AT: 'AT', OLT: 'OLT' };
  const pill = o => `<span class="pill ${cls(o)}"><i class="dot"></i>${esc(TXT_ST[o.st] || '—')}</span>`;
  const band = o => `<span class="band ${cls(o)}"><i class="dot"></i>${esc(L.ROTULO[o.st] || o.st)}</span>`;
  const vazio = (t = 'Nenhum registro neste recorte.') => `<p class="note">${esc(t)}</p>`;
  const massiva = o => o.mv == null ? '—' : o.mv ? 'Sim' : 'Não';
  const cobertura = o => o.cm != null && o.n != null ? `${fmt(o.cm)}/${fmt(o.n)}` : '—';
  const seg = (k, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-set="${k}" data-val="${v}" class="${tela[k] === v ? 'on' : ''}" aria-pressed="${tela[k] === v}">${l}</button>`).join('')}</div>`;
  const heading = (t, extra = '') => `<div class="section-top"><h3>${t}</h3>${extra}</div>`;
  const metric = (l, v, n = '') => `<div class="metric"><small>${l}</small><strong>${v}</strong>${n ? `<div class="micro">${n}</div>` : ''}</div>`;
  const corteHM = () => (bruto.corte || '').slice(11, 16);
  const dataBr = () => (bruto.data || '').split('-').reverse().join('/');
  const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const filtroReg = () => tela.regional ? (o => o.r === tela.regional) : null;
  let offline = false;

  // topo da página (faixa roxa) + filtros
  function intro() {
    const home = tela.area === 'geral', atr = L.atrasado(bruto);
    const quando = bruto.data === hojeSP() ? 'Hoje' : dataBr();
    const ubd = /^\d{4}-\d\d-\d\d[ T](\d\d:\d\d)/.exec(bruto.ultimo_bd || '');
    const ultimoBd = ubd ? ` · último BD <b>${esc(String(bruto.ultimo_bd).slice(0, 10) === String(bruto.data) ? ubd[1] : String(bruto.ultimo_bd).slice(8, 10) + '/' + String(bruto.ultimo_bd).slice(5, 7) + ' ' + ubd[1])}</b>` : '';
    const corte = atr == null ? `<i></i> ${esc(quando)} · último corte <b>${esc(corteHM())}</b>${ultimoBd}`
      : `<i class="atr"></i> Dados atrasados · último corte <b>${esc(quando === 'Hoje' ? corteHM() : dataBr() + ' ' + corteHM())}</b>${atr < 1440 ? ` (há ${atr >= 60 ? Math.floor(atr / 60) + ' h ' : ''}${atr % 60} min)` : ''}${ultimoBd}`;
    return `<div class="page-intro mock-intro hybrid-exec-intro"><div class="mock-mast"><div class="ref-eyebrow">${home ? 'VISÃO EXECUTIVA' : 'MONITORAMENTO'}</div>
      <h2>${home ? 'Radar de operações' : 'Mapa de entrantes'}</h2><p>${home ? 'O que precisa da sua atenção agora?' : 'Explore os desvios por regional e nível.'}</p>
      <div class="mast-cut">${corte}</div>${offline ? '<div class="mast-alerta" role="status">Sem conexão: mostrando os últimos dados abertos.</div>' : ''}
      ${bruto.regras && bruto.regras.classificacao === 'banco' ? '<div class="mast-tag">faixa do banco</div>' : ''}</div>${filtros()}</div>`;
  }
  function filtros() {
    const regs = [['', 'Brasil'], ...base.regionais.map(r => [r, bonito(r)])];
    return `<div class="filters mock-filters"><label class="native-field"><span>Regional</span><select id="regional" data-native-region aria-label="Regional">${regs.map(([k, l]) => `<option value="${esc(k)}" ${tela.regional === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <div class="native-field native-product"><span>Produto</span><div class="chips product" role="group" aria-label="Produto">${base.produtos.map(p => `<button type="button" data-produto="${esc(p)}" class="${tela.produto === p ? 'on' : ''}" aria-pressed="${tela.produto === p}">${esc(nomeProduto(p))}</button>`).join('')}</div></div></div>`;
  }

  // régua: verde até o esperado, âmbar até o limite, vermelho depois; a marca branca é o entrante
  function gauge(o) {
    if (o.lim == null || o.esp == null) return '';
    const max = Math.max(o.n, o.lim, o.esp, 1) * 1.15, ref = 100 * o.esp / max, lim = 100 * o.lim / max, obs = 100 * o.n / max;
    return `<div class="gauge" role="img" aria-label="Entrantes ${fmt(o.n)}, esperado ${fmt(o.esp)}, limite ${fmt(o.lim)}"><div class="rail" style="--r:${ref}%;--l:${lim}%;--o:${obs}%"><span style="width:${ref}%"></span><span style="width:${lim - ref}%"></span><span style="width:${100 - lim}%"></span><div class="filled-rail"></div><i class="mark amber" style="left:${ref}%" title="Esperado"></i><i class="mark red" style="left:${lim}%" title="Limite"></i><i class="mark obs" style="left:${obs}%" title="Entrantes"></i></div><div class="gscale"><span>0</span><span>${fmt(max)}</span></div></div>`;
  }
  function deltaPair(o) {
    return `<div class="delta-pair">${[['esperado', o.esp, o.pesp, o.desp, 'amber'], ['limite superior', o.lim, o.plim, o.dlim, 'red']].map(([rot, ref, p, d, cor]) =>
      `<div class="delta-box"><small>Vs. ${rot}</small><strong class="${ref == null ? '' : o.n > ref ? cor : 'green'}">${pct(p)}</strong><span>${fmtDelta(d)} BDs</span></div>`).join('')}</div>`;
  }

  // ---------- Visão geral ----------
  function hero(c) {
    const t = seg('cartao', [['faixa', 'Faixa'], ['cards', 'Cards']]), k = bruto.regras && bruto.regras.fator_sigma;
    if (!c) return `<section class="section hero block bds-volume v10-volume wide">${heading('Volume acumulado')}${vazio()}</section>`;
    return `<section class="section hero block bds-volume v10-volume wide"><div class="hero-title"><h3>Volume acumulado</h3>${t}</div>
      ${tela.cartao === 'cards' ? `<div class="bds-kpis"><div class="bds-kpi main"><small>ENTRANTES</small><strong>${fmt(c.n)}</strong>${pill(c)}</div>
        <div class="bds-kpi ref"><small>ESPERADO</small><strong>${fmt(c.esp)}</strong><div class="micro">Média histórica</div></div>
        <div class="bds-kpi limit"><small>LIMITE SUPERIOR</small><strong>${fmt(c.lim)}</strong><div class="micro">${k ? `Média + ${String(k).replace('.', ',')}σ` : 'Limite'}</div></div></div>`
      : `<div class="hero-number"><div><div class="big">${fmt(c.n)}</div><div class="muted">BDs entrantes · acumulado</div></div><div class="right">${pill(c)}</div></div>
        ${gauge(c)}<div class="three v10-thresholds">${metric('Esperado', fmt(c.esp))}${metric('Limite superior', fmt(c.lim))}</div>`}
      ${deltaPair(c)}</section>`;
  }

  const minutos = hm => { const m = /^(\d\d):(\d\d)/.exec(hm || ''); return m ? +m[1] * 60 + +m[2] : 0; };
  function plot(pts, foco, acc) {
    const sc = $('content'), cs = getComputedStyle(sc);
    const W = Math.max(280, Math.floor(sc.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 34)), H = W >= 560 ? 220 : 176;
    const Lm = 36, R = 10, T = 16, B = 25, fim = Math.max(30, minutos(pts[pts.length - 1].fim) || 30);
    const mx = Math.max(1, ...pts.flatMap(a => [a.n, a.lim || 0, a.esp || 0]));
    const b10 = 10 ** Math.floor(Math.log10(mx / 4)), passo = [1, 2, 5, 10].map(x => x * b10).find(x => x >= mx / 4) || b10 * 10, max = passo * 4;
    const X = a => Lm + (W - Lm - R) * minutos(a.fim) / fim, Y = v => H - B - (H - B - T) * v / max;
    const caminho = k => { let d = '', ok = false; pts.forEach(a => { if (a[k] == null) { ok = false; return; } d += `${ok ? 'L' : 'M'}${X(a).toFixed(1)},${Y(a[k]).toFixed(1)} `; ok = true; }); return d; };
    const linhas = Array.from({ length: 5 }, (_, i) => `<line x1="${Lm}" x2="${W - R}" y1="${Y(i * passo)}" y2="${Y(i * passo)}" class="gridline"/><text x="${Lm - 5}" y="${Y(i * passo) + 3}" text-anchor="end" class="axis">${i * passo >= 1000 ? fmtp(i * passo / 1000).replace('%', 'k') : fmt(i * passo)}</text>`).join('');
    const ph = [1, 2, 3, 4, 6].find(h => fim / 60 / h <= 4) || 6;
    const ticks = [];
    for (let h = 0; h * 60 <= fim; h += ph) ticks.push(h);
    const marcas = ticks.map(h => `<text x="${Lm + (W - Lm - R) * h * 60 / fim}" y="${H - 6}" text-anchor="${h === 0 ? 'start' : 'middle'}" class="axis">${String(h).padStart(2, '0')}h</text>`).join('')
      + (fim - ticks[ticks.length - 1] * 60 >= 45 ? `<text x="${W - R}" y="${H - 6}" text-anchor="end" class="axis">${esc(pts[pts.length - 1].fim)}</text>` : '');
    const area = caminho('n') + ` L${X(pts[pts.length - 1]).toFixed(1)},${H - B} L${X(pts[0]).toFixed(1)},${H - B}Z`;
    const f = pts[foco], xx = X(f), yy = Y(f.n);
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${acc ? 'Evolução acumulada' : 'Evolução a cada 30 minutos'} até ${esc(corteHM())}"><defs><linearGradient id="fill-chart" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--accent)" stop-opacity=".2"/><stop offset="1" stop-color="var(--accent)" stop-opacity=".015"/></linearGradient></defs>
      ${linhas}${marcas}<path d="${caminho('esp')}" fill="none" stroke="var(--ref)" stroke-width="1.4" stroke-dasharray="4 3"/><path d="${caminho('lim')}" fill="none" stroke="var(--red)" stroke-width="1.2" stroke-dasharray="5 4" opacity=".8"/>
      <path d="${area}" fill="url(#fill-chart)"/><path d="${caminho('n')}" fill="none" stroke="var(--accent)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
      ${pts.map(a => a.st === 'D' ? `<circle cx="${X(a).toFixed(1)}" cy="${Y(a.n).toFixed(1)}" r="2.6" fill="var(--red)"/>` : '').join('')}
      <line x1="${xx}" x2="${xx}" y1="${T}" y2="${H - B}" stroke="var(--accent)" opacity=".6"/><circle cx="${xx}" cy="${yy}" r="4" fill="var(--accent)" stroke="var(--surface)" stroke-width="1.5"/></svg>`;
  }
  function evolucao() {
    const acc = tela.tipo === 'ACUMULADO', pts = L.serie(base, tela.regional, tela.produto, tela.tipo);
    const t = seg('tipo', [['ACUMULADO', 'Acumulado'], ['FAIXA', '30 min']]);
    if (!pts.length) return `<section class="section block chart-section wide">${heading('Evolução do dia', t)}${vazio()}</section>`;
    const foco = tela.foco == null || tela.foco >= pts.length ? pts.length - 1 : Math.max(0, tela.foco), m = pts[foco], ult = pts[pts.length - 1];
    return `<section class="section block chart-section wide">${heading('Evolução do dia', t)}
      <div class="chart-focus"><div><div class="muted">${esc(acc ? pts[0].ini : m.ini)}–${esc(m.fim)}${m.completa ? '' : ' (parcial)'}</div><b>${fmt(m.n)}</b> <span class="micro">entrantes</span> ${m.st ? band(m) : ''}</div></div>
      ${plot(pts, foco, acc)}<div class="legend"><span><i></i>Entrantes</span><span><i class="ref"></i>Esperado</span><span><i class="lim"></i>Limite superior</span></div>
      <input class="chart-scrub" aria-label="Explorar horário do gráfico" type="range" min="0" max="${pts.length - 1}" value="${foco}" id="scrub">
      <div class="row micro"><span>${esc(pts[0].fim)}</span><span>Explore os cortes</span><span>${esc(ult.fim)}</span></div>
      <div class="three" style="margin-top:12px">${metric('Entrantes', fmt(m.n))}${metric('Esperado', fmt(m.esp))}${metric('Limite', fmt(m.lim))}</div>
      <p class="note">${acc ? 'Acumulado do dia' : 'Faixas de 30 minutos'} até o corte das ${esc(corteHM())}${ult.completa ? '' : ` (a última faixa, ${esc(ult.ini)}–${esc(ult.fim)}, é parcial)`}. Esperado e limite vêm do histórico; não são projeção.</p></section>`;
  }

  const ordenar = (lista, p) => [...lista].sort((a, b) => tela.ordem === 'delta' ? (b.pesp ?? -Infinity) - (a.pesp ?? -Infinity)
    : tela.ordem === 'olt' ? L.oltsDe(base, p, b) - L.oltsDe(base, p, a) || b.n - a.n : b.n - a.n);

  // coluna "um nível abaixo em desvio" (com asterisco): na lista de regionais, quantos clusters; na de clusters, quantas cidades/ATs
  const ABAIXO = { REGIONAL: ['CLUSTER', 'Cluster*'], CLUSTER: ['LOCALIDADE', 'Cidade/AT*'] };

  // tabela de entidades. Essencial: Recorte, BDs, Δ esperado (no comparativo, o Esperado), OLTs*, a coluna "abaixo" e a faixa;
  // Completa: tudo. `acao` = atributo do toque na linha: data-e (mapa: aprofunda) ou data-comp (visão geral: filtra sem sair). OLT é o último nível.
  function tabelaCompleta(linhas, comOlts, opc = {}) {
    const folha = linhas.length > 0 && linhas.every(o => o.g === 'OLT'), p = tela.produto, ess = opc.essencial, acao = opc.acao || 'e';
    const ab = !folha && linhas[0] ? ABAIXO[linhas[0].g] : null, esperadoNoLugar = ess && opc.esperado;
    const delta = o => `<td><b class="v11-delta ${cls(o)}">${pct(o.pesp)}</b><small>${fmtDelta(o.desp)} BDs</small></td>`;
    return `<div class="table-wrap"><table class="table v10-table ${folha ? 'olt-terminal-table' : ''} ${ess ? 'essencial' : ''}"><thead><tr><th>Recorte</th><th>${ess ? 'BDs' : 'Entr.'}</th>${folha && !ess ? '<th>Massiva</th><th>Cobertura</th>' : ''}${ess ? (esperadoNoLugar ? '<th>Esperado</th>' : '<th>Δ esperado</th>') : '<th>Esperado</th><th>Limite</th><th>Δ esperado</th><th>Δ limite</th>'}${comOlts ? '<th>OLTs*</th>' : ''}${ab ? `<th>${ab[1]}</th>` : ''}<th>Faixa${ess ? '' : ' de desvio'}</th></tr></thead>
      <tbody>${linhas.map(o => `<tr ${folha ? 'class="olt-terminal"' : `data-${acao}="${o.e}" tabindex="0" role="button" aria-label="${acao === 'comp' ? 'Filtrar' : 'Abrir'} ${esc(nomeDe(o))}" class="${o.g === 'REGIONAL' && o.r === tela.regional ? 'selected' : ''}"`}>
        <td>${esc(nomeDe(o))}${folha ? '' : ' ›'}</td><td><b>${fmt(o.n)}</b></td>
        ${folha && !ess ? `<td><span class="massiva-tag ${o.mv ? 'linked' : ''}">${massiva(o)}</span></td><td class="massiva-count"><b>${cobertura(o)}</b></td>` : ''}
        ${ess ? (esperadoNoLugar ? `<td>${fmt(o.esp)}</td>` : delta(o)) : `<td>${fmt(o.esp)}</td><td>${fmt(o.lim)}</td>${delta(o)}<td><b class="v11-delta ${cls(o)}">${pct(o.plim)}</b><small>${fmtDelta(o.dlim)} BDs</small></td>`}
        ${comOlts ? `<td class="olt-neutral">${fmt(L.oltsDe(base, p, o))}</td>` : ''}${ab ? `<td class="olt-neutral">${fmt(L.desvioAbaixo(base, p, o, ab[0]))}</td>` : ''}
        <td>${band(o)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  const tabela = (linhas, comOlts, opc) => linhas.length ? tabelaCompleta(linhas, comOlts, opc) : vazio();

  // regionais que o MAPI deixou de fora (ex.: N/A): o total do Brasil continua o do banco e inclui elas
  const ocultasTxt = () => { const o = (bruto && bruto.regionais_ocultas) || []; return o.length ? ` Fora da lista: ${esc(o.join(', '))} (o total do Brasil inclui).` : ''; };

  // Comparativo da visão geral: só as regionais. Tocar numa regional FILTRA a visão geral (sem sair da tela); "Ver no mapa" abre o Mapa nela.
  function comparativo() {
    const p = tela.produto, lista = ordenar(L.comparativo(base, p), p), nd = lista.filter(o => o.st === 'D').length;
    const filtro = tela.regional ? `<div class="comp-filtro"><span>${I('map')}<b>${esc(bonito(tela.regional))}</b></span>
        <button type="button" class="comp-mapa" data-vermapa="1">Ver no mapa ›</button><button type="button" class="comp-limpa" data-complimpa="1" aria-label="Voltar para o Brasil">✕</button></div>` : '';
    return `<section class="section wide comparativo" id="cComp">${heading('Comparativo regional', `<span class="micro">${nd}/${lista.length} em desvio</span>`)}
      <div class="comp-barra"><span class="muted">Acumulado · todas as regionais</span>${seg('compDetalhe', [['essencial', 'Essencial'], ['completa', 'Completa']])}</div>
      <div class="row"><span></span>${seg('ordem', [['volume', 'Volume'], ['delta', 'Δ %'], ['olt', 'OLTs']])}</div>
      ${filtro}<div class="comp-tabela">${tabela(lista, true, { essencial: tela.compDetalhe === 'essencial', esperado: true, acao: 'comp' })}</div>
      <p class="note">* OLTs e clusters acima do próprio limite (em desvio). Toque numa regional para filtrar a visão geral; depois use <b>Ver no mapa</b>. Deslize a tabela para o lado para ver todas as colunas.${ocultasTxt()}</p></section>`;
  }

  function produtosResumo() {
    const mix = L.produtos(base, tela.regional), ordem = ['BANDA', 'TV', 'VOZ'], itens = mix.itens.sort((a, b) => ordem.indexOf(a.p) - ordem.indexOf(b.p));
    const cor = p => `var(--mix${ordem.indexOf(p) + 1})`;
    if (!itens.length) return '';
    return `<section class="section wide product-summary">${heading('Composição por produto', '<span class="micro">Acumulado · todos os produtos</span>')}
      <div class="mixbar">${itens.map(o => `<i style="width:${o.pct || 0}%;background:${cor(o.p)}"></i>`).join('')}</div>
      <div class="product-summary-list">${itens.map(o => `<button type="button" class="product-summary-row ${tela.produto === o.p ? 'on' : ''}" data-produto="${esc(o.p)}">
        <div class="row"><b><i class="dot" style="color:${cor(o.p)}"></i> ${esc(nomeProduto(o.p))}</b>${band(o)}</div>
        <div class="row"><strong>${fmt(o.n)} <small>BDs</small></strong><span class="muted">${fmtp(o.pct)} do total</span></div>
        <div class="prodvalues"><div><small>Esperado</small><b>${fmt(o.esp)}</b></div><div><small>Limite</small><b>${fmt(o.lim)}</b></div><div><small>Δ esperado</small><b>${pct(o.pesp)}</b></div></div></button>`).join('')}</div>
      <p class="note">Participação na soma de Banda, TV e Voz ${tela.regional ? 'da regional escolhida' : 'do Brasil'}. Toque para aplicar o filtro na visão geral.</p></section>`;
  }

  function anel(n, total, extra = '') {
    const p = total ? 100 * n / total : 0;
    return `<div class="ring" style="--percent:${p}%;--ring-color:${n ? 'var(--red)' : 'var(--accent)'}" role="img" aria-label="${n} de ${total} em desvio"><div>${total ? fmtp(p) : '—'}${extra ? `<small>${extra}</small>` : ''}</div></div>`;
  }
  function abrangencia(a, titulo = 'Abrangência das anomalias') {
    const niveis = [['OLT', 'OLTs', 'server'], ['REGIONAL', 'Regionais', 'map'], ['CLUSTER', 'Clusters', 'network'], ['LOCALIDADE', 'Cidades / ATs', 'pin']]
      .map(([k, l, ic]) => Object.assign({ l, ic }, a[k] || { desvio: 0, comBaseline: 0, semBaseline: 0 }));
    const sem = niveis.reduce((s, x) => s + (x.semBaseline || 0), 0), o = niveis[0];
    const barra = x => `<div class="track"><i style="width:${x.comBaseline ? 100 * x.desvio / x.comBaseline : 0}%;background:${x.desvio ? 'var(--red)' : 'var(--accent)'}"></i></div>`;
    const corpo = tela.abrangencia === 'cards'
      ? `<div class="alt-kpis coverage-tiles">${niveis.map(x => `<div class="alt-kpi"><div class="alt-kpi-label"><span class="tile-icon ${x.desvio ? 'red' : ''}">${I(x.ic)}</span><span>${x.l} em desvio</span></div><div class="alt-kpi-value">${x.desvio}<small> / ${x.comBaseline}</small></div>${barra(x)}</div>`).join('')}</div>`
      : `<div class="olt-focus">${anel(o.desvio, o.comBaseline, 'em desvio')}<div><div class="label">OLTs desviadas</div><div class="value">${o.desvio}<small> / ${o.comBaseline}</small></div></div></div>
        <div class="coverage-grid">${niveis.slice(1).map(x => `<div class="coverage-item"><div class="muted">${x.l}</div><div class="n">${x.desvio}<small> / ${x.comBaseline}</small></div>${barra(x)}</div>`).join('')}</div>`;
    return `<section class="section block coverage ${tela.abrangencia === 'cards' ? 'alt-coverage' : ''}">${heading(titulo, seg('abrangencia', [['consolidado', 'Consolidado'], ['cards', 'Cards']]))}
      <div class="muted">Entidades acima do próprio limite · acumulado</div>${corpo}
      <p class="note">Contam só as entidades com histórico (baseline). Sem baseline: ${fmt(sem)}.</p></section>`;
  }

  function telaGeral() {
    const c = L.card(base, tela.regional, tela.produto);
    return `<div class="view v10-home">${hero(c)}${evolucao()}${comparativo()}${produtosResumo()}${abrangencia(L.abrangencia(base, tela.produto, filtroReg()))}${rodapeHTML()}</div>`;
  }

  // ---------- Mapa ----------
  function recorteMapa() {
    const olt = L.nivelDoMapa(tela.regional, tela.caminho) === 'OLT';
    return L.mapa(base, { regional: tela.regional, caminho: tela.caminho, p: tela.produto, busca: olt ? tela.busca : '', faixa: tela.faixa });
  }
  // a entidade "de cima" do recorte (Brasil, a regional, o cluster ou a cidade/AT escolhidos)
  function atual() {
    const ult = tela.caminho[tela.caminho.length - 1];
    if (ult) return L.entidade(base, ult.e, tela.produto);
    return L.card(base, tela.regional, tela.produto);
  }
  const recorteTxt = () => `${tela.regional ? bonito(tela.regional) : 'Brasil'}${tela.caminho.length ? ' › ' + tela.caminho.map(nomeDe).join(' › ') : ''}`;

  function telaMapa() {
    const m = recorteMapa(), cur = atual(), olt = m.nivel === 'OLT';
    const todos = L.mapa(base, { regional: tela.regional, caminho: tela.caminho, p: tela.produto }).linhas;   // sem filtro de faixa (contagem dos botões)
    const conta = s => todos.filter(o => o.st === s).length;
    const crumb = `<div class="crumb"><button type="button" data-trilha="0">Brasil</button>${tela.regional ? `<span>›</span><button type="button" data-trilha="1">${esc(bonito(tela.regional))}</button>` : ''}${tela.caminho.map((o, i) => `<span>›</span><button type="button" data-trilha="${i + 2}">${esc(nomeDe(o))}</button>`).join('')}</div>`;
    const chips = `<div class="mleg2" role="group" aria-label="Filtrar por faixa">${[['D', 'Desvio'], ['A', 'Atenção'], ['N', 'Dentro'], ['S', 'Sem baseline']].filter(([s]) => conta(s)).map(([s, rot]) =>
      `<button type="button" data-faixa="${s}" class="${tela.faixa === s ? 'on' : ''}" aria-pressed="${tela.faixa === s}"><i class="${COR_ST[s]}"></i><b>${rot}</b><span>${conta(s)}</span></button>`).join('')}</div>`;
    const semPos = m.linhas.filter(o => !L.posicao(base, IBGE, o)).map(nomeDe);
    const mapa = `<div class="mapwrap"><div id="mapSlot"></div><div class="mapnet" id="mapaNet" ${semNomes ? '' : 'hidden'}>Sem internet: os nomes das cidades no fundo do mapa não aparecem. O resto funciona.</div>
      <button type="button" class="mapall" data-act="mapall" aria-label="Enquadrar o recorte">Ver tudo</button>${!olt && m.linhas.length && semPos.length === m.linhas.length ? `<div class="mapvazio" role="status"><b>Nenhum ${m.nivel === 'CLUSTER' ? 'cluster' : m.nivel === 'REGIONAL' ? 'item' : 'local'} deste recorte tem posição no mapa.</b> Os números estão na lista abaixo.</div>` : ''}</div>${chips}
      <p class="note">${olt ? 'As OLTs não têm posição no mapa: o círculo é a cidade/AT delas; a lista completa está abaixo.' : `Cada círculo é ${m.nivel === 'REGIONAL' ? 'uma regional' : m.nivel === 'CLUSTER' ? 'um cluster' : 'uma cidade/AT'} na cor da sua faixa; o tamanho acompanha os entrantes. Toque num círculo para ver os números e aprofundar.`}${TOQUE ? ' No celular, arrastar em cima do mapa rola a página; para mexer no mapa, segure meio segundo nele (a borda fica roxa) e toque fora para voltar a rolar.' : ''}</p>${!olt && semPos.length ? `<details class="sem-pos"><summary>${semPos.length} ${semPos.length === 1 ? 'item' : 'itens'} sem posição no mapa (só na lista)</summary><p>${esc(semPos.join(', '))}</p><p class="note">A posição vem do cadastro corporativo (o mesmo da Dependência de Campo) e, no que faltar, do nome da cidade na tabela do IBGE. Mande esta lista para quem cuida do Radar ajustar.</p></details>` : ''}`;
    const detalhe = cur && cur.g !== 'NACIONAL' ? `<div class="row map-detalhe"><div><div class="label">${esc(nomeTipo[cur.g] || cur.g)} · Entrantes</div><div class="big" style="font-size:42px">${fmt(cur.n)}</div></div>${pill(cur)}</div>
      ${gauge(cur)}<div class="three">${metric('Esperado', fmt(cur.esp))}${metric('Limite', fmt(cur.lim))}${metric('Δ vs. esperado', `<span class="${cls(cur)}">${pct(cur.pesp)}</span>`)}</div>
      <div class="compare"><span>OLTs em desvio no recorte</span><b class="olt-neutral">${fmt(L.oltsDe(base, tela.produto, cur))}</b></div>` : '';
    const nd = todos.filter(o => o.st === 'D').length;
    let lista;
    if (olt) {
      const paginas = Math.max(1, Math.ceil(m.linhas.length / POR_PAGINA));
      tela.pg = Math.min(tela.pg, paginas - 1);
      const pagina = ordenar(m.linhas, tela.produto).slice(tela.pg * POR_PAGINA, (tela.pg + 1) * POR_PAGINA);
      lista = `<div class="olt-controls so-busca"><input id="busca" type="search" value="${esc(tela.busca)}" placeholder="Buscar OLT" aria-label="Buscar OLT"></div>
        <div class="olt-toolbar"><span class="muted">${fmt(m.linhas.length)} de ${fmt(todos.length)} OLTs${tela.faixa ? ` · ${esc(L.ROTULO[tela.faixa])}` : ''}</span>${seg('detalhe', [['essencial', 'Essencial'], ['completa', 'Completa']])}</div>
        ${tela.detalhe === 'completa' && pagina.length ? tabelaCompleta(pagina, false) : `<div class="table-wrap compact-wrap"><table class="table compact-olt"><thead><tr><th>OLT</th><th>BDs</th><th>Massiva</th><th>Cobertura</th><th>Faixa</th></tr></thead><tbody>${pagina.map(o => `<tr><td>${esc(o.id)}</td><td><b>${fmt(o.n)}</b></td><td><span class="massiva-tag ${o.mv ? 'linked' : ''}">${massiva(o)}</span></td><td class="massiva-count"><b>${cobertura(o)}</b></td><td>${band(o)}</td></tr>`).join('') || '<tr><td colspan="5">Nenhuma OLT encontrada.</td></tr>'}</tbody></table></div>`}
        <div class="olt-pages"><button type="button" data-pg="-1" ${tela.pg === 0 ? 'disabled' : ''}>‹ Anterior</button><span>${tela.pg + 1} / ${paginas}</span><button type="button" data-pg="1" ${tela.pg + 1 >= paginas ? 'disabled' : ''}>Próxima ›</button></div>
        <p class="note">Cobertura: BDs em massiva / BDs entrantes. Último nível de navegação.</p>`;
    } else {
      lista = `<div class="row"><span class="micro">Acumulado · ${esc(corteHM())}</span>${seg('ordem', [['volume', 'Volume'], ['delta', 'Δ %'], ['olt', 'OLTs']])}</div>
        <div class="comp-barra">${seg('detalhe', [['essencial', 'Essencial'], ['completa', 'Completa']])}</div>
        ${tabela(ordenar(m.linhas, tela.produto), true, { essencial: tela.detalhe === 'essencial' })}
        <p class="note">* Em desvio (acima do próprio limite)${ABAIXO[m.nivel] ? `: OLTs e ${m.nivel === 'REGIONAL' ? 'clusters' : 'cidades/ATs'} embaixo de cada linha` : ': OLTs embaixo de cada linha'}. Toque para aprofundar: regional → cluster → cidade/AT → OLT.${tela.faixa ? ` Filtrado: ${esc(L.ROTULO[tela.faixa])} (toque de novo no filtro do mapa para ver todas).` : ''}</p>`;
    }
    return `<div class="view"><section class="section wide">${heading(esc(cur && cur.g !== 'NACIONAL' ? nomeDe(cur) : 'Distribuição nacional'), `<span class="micro">Acumulado · ${esc(corteHM())}</span>`)}${crumb}${mapa}${detalhe}</section>
      <section class="section wide">${heading(nomeNivel[m.nivel], `<span class="micro">${nd}/${todos.length} em desvio</span>`)}${lista}</section>${rodapeHTML()}</div>`;
  }

  function rodapeHTML() {
    return `<p class="foot wide">${bruto.data === hojeSP() ? 'Hoje' : esc(dataBr())} · corte ${esc(corteHM())} · v${APP_VERSION}${cred && cred.matricula ? ` · entrou pelo HUB (${esc(cred.matricula)})` : ''}</p>`;
  }

  // ---------- mapa (Leaflet, no estilo do app Dependência de Campo) ----------
  // Contorno próprio dos estados (funciona sem internet); com internet, os nomes das cidades (Esri) aparecem por cima.
  const TOQUE = (window.matchMedia && matchMedia('(pointer: coarse)').matches) || navigator.maxTouchPoints > 0;
  const PALETA_MAPA = {
    light: { mar: '#cbb6e4', terra: '#ffffff', vizinho: '#efe9f6', divisa: '#c4ade0', destaque: '#a27cc9', fundoDestaque: '#f8f4fc', nomes: 'World_Light_Gray_Reference' },
    dark: { mar: '#141821', terra: '#252c35', vizinho: '#1c2129', divisa: '#3d4652', destaque: '#b58ee0', fundoDestaque: '#2d2838', nomes: 'World_Dark_Gray_Reference' }
  };
  const COR_CIRCULO = { N: '#389d77', A: '#e5ac3f', D: '#d45b70', S: '#8b8491' };
  let MAP = null, MAPL = null, MAPUF = null, MAPVIZ = null, NOMES = null, MAPON = false, mapFit = true, semNomes = false;
  const mapEl = document.createElement('div'); mapEl.id = 'mapa'; mapEl.className = 'mapa';
  const paleta = () => PALETA_MAPA[document.getElementById('device').dataset.theme === 'light' ? 'light' : 'dark'];
  function iniciarMapa() {
    if (MAP || typeof window.L === 'undefined') return;
    const LF = window.L;
    MAP = LF.map(mapEl, { center: [-15.5, -50], zoom: 4, minZoom: 3, maxZoom: 12, zoomControl: true, attributionControl: true, zoomSnap: .25 });
    MAP.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    MAP.createPane('base').style.zIndex = 200;
    MAP.createPane('nomes').style.zIndex = 250;
    MAP.getPane('nomes').style.pointerEvents = 'none';
    const B = window.MAPA_BASE;
    if (B) {
      MAPVIZ = LF.geoJSON(B.viz, { pane: 'base', interactive: false }).addTo(MAP);
      MAPUF = LF.geoJSON(B.ufs, { pane: 'base', interactive: false }).addTo(MAP);
      MAP.attributionControl.addAttribution('Contornos: IBGE');
    }
    MAPL = LF.layerGroup().addTo(MAP);
    MAP.on('tileerror', () => { semNomes = true; const a = document.getElementById('mapaNet'); if (a) a.hidden = false; });
    MAP.on('tileload', () => { if (semNomes) { semNomes = false; const a = document.getElementById('mapaNet'); if (a) a.hidden = true; } });
    if (typeof ResizeObserver !== 'undefined') { let t = null; new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => MAP && MAP.invalidateSize(), 120); }).observe(mapEl); }
    // trava do celular: arrastar no mapa rola a página; segurar meio segundo ativa o mapa (borda roxa); tocar fora desativa
    if (TOQUE) {
      let tm = null, x0 = 0, y0 = 0, engole = false;
      const cancela = () => { if (tm) { clearTimeout(tm); tm = null; someAviso(1200); } };
      document.addEventListener('selectstart', ev => { if (ev.target && ev.target.closest && ev.target.closest('.mapwrap')) ev.preventDefault(); });
      mapEl.addEventListener('touchstart', ev => {
        if (MAPON) return;
        if (ev.touches.length > 1) { cancela(); avisoMapa('Segure 1 dedo para ativar o mapa', 'lar'); return; }
        x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY; cancela();
        avisoMapa('Segure para ativar o mapa', 'lar', true);
        tm = setTimeout(() => {
          tm = null; engole = true; setTimeout(() => { engole = false; }, 1500);
          travaMapa(true);
          try { navigator.vibrate && navigator.vibrate(15); } catch (e) { /* sem vibração */ }
          avisoMapa('Mapa ativo · toque fora para sair', 'ver');
        }, 500);
      }, { passive: true });
      mapEl.addEventListener('touchmove', ev => { if (tm && Math.hypot(ev.touches[0].clientX - x0, ev.touches[0].clientY - y0) > 10) cancela(); }, { passive: true });
      mapEl.addEventListener('touchend', cancela, { passive: true });
      mapEl.addEventListener('touchcancel', cancela, { passive: true });
      mapEl.addEventListener('contextmenu', ev => ev.preventDefault());
      mapEl.addEventListener('click', ev => { if (engole) { engole = false; ev.stopPropagation(); ev.preventDefault(); } }, true);
      document.addEventListener('pointerdown', ev => { if (MAPON && !(ev.target.closest && ev.target.closest('.mapwrap'))) travaMapa(false); }, true);
    }
    travaMapa(false);
  }
  function travaMapa(on) {
    MAPON = !!on;
    if (!MAP) return;
    const livre = !TOQUE || MAPON;
    for (const h of [MAP.dragging, MAP.touchZoom]) livre ? h.enable() : h.disable();
    const w = mapEl.closest('.mapwrap');
    if (w) { w.classList.toggle('ativo', TOQUE && MAPON); w.classList.toggle('travado', TOQUE && !MAPON); }
  }
  function avisoMapa(txt, cor, fica) {
    const w = mapEl.closest('.mapwrap'); if (!w) return;
    let a = w.querySelector('.maviso');
    if (!a) { a = document.createElement('div'); a.setAttribute('role', 'status'); w.appendChild(a); }
    a.className = 'maviso ' + (cor || 'lar'); a.textContent = txt; void a.offsetWidth; a.classList.add('mostra');
    clearTimeout(a._t); if (!fica) a._t = setTimeout(() => a.classList.add('some'), 1600);
  }
  function someAviso(ms) {
    const a = document.querySelector('.mapwrap .maviso.lar.mostra'); if (!a) return;
    clearTimeout(a._t); a._t = setTimeout(() => a.classList.add('some'), ms);
  }
  function temaMapa() {
    if (!MAP) return;
    const P = paleta();
    mapEl.style.background = P.mar;
    if (MAPVIZ) MAPVIZ.setStyle({ color: P.divisa, weight: .8, fillColor: P.vizinho, fillOpacity: 1 });
    if (NOMES && NOMES._radarTema !== P.nomes) { MAP.removeLayer(NOMES); NOMES = null; }
    if (!NOMES) {
      NOMES = window.L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${P.nomes}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 16, pane: 'nomes', attribution: 'Nomes © Esri' }).addTo(MAP);
      NOMES._radarTema = P.nomes;
    }
  }
  const escurecer = (hex, f = .35) => { const n = parseInt(hex.slice(1), 16), c = x => Math.round(x * (1 - f)); return '#' + [n >> 16 & 255, n >> 8 & 255, n & 255].map(c).map(x => x.toString(16).padStart(2, '0')).join(''); };
  function popupDe(o, podeAbrir) {
    const pai = o.g === 'REGIONAL' ? '' : o.g === 'CLUSTER' ? bonito(o.r) : o.g === 'OLT' ? bonito(o.l) : bonito(o.cl);
    return `<div class="pop"><small>${esc(nomeTipo[o.g] || o.g)}${pai ? ' · ' + esc(pai) : ''}</small><b>${esc(nomeDe(o))}</b>
      <div class="pl">${band(o)}<span>${pct(o.pesp)} vs. esperado</span></div>
      <div class="pn">${fmt(o.n)} entrantes · esperado ${fmt(o.esp)} · limite ${fmt(o.lim)}</div>
      ${o.g !== 'OLT' ? `<div class="pd">${(n => `${fmt(n)} ${n === 1 ? 'OLT' : 'OLTs'} em desvio`)(L.oltsDe(base, tela.produto, o))}</div>` : ''}
      ${podeAbrir ? `<button type="button" class="popbt" data-e="${o.e}">Abrir ${esc(nomeDe(o))} ›</button>` : ''}</div>`;
  }
  // itens no mesmo ponto (ex.: as ATs da capital têm a coordenada da cidade): abre num anel pequeno em volta, para dar para tocar em cada um
  function espalhar(itens) {
    const grupos = new Map();
    for (const x of itens) { const k = x.ll[0].toFixed(4) + ',' + x.ll[1].toFixed(4); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(x); }
    for (const g of grupos.values()) {
      if (g.length < 2) continue;
      const raio = 0.05 + 0.012 * Math.sqrt(g.length), cos = Math.cos(g[0].ll[0] * Math.PI / 180) || 1;
      g.sort((a, b) => b.o.n - a.o.n).forEach((x, i) => {
        const ang = 2 * Math.PI * i / g.length;
        x.ll = [x.ll[0] + raio * Math.sin(ang), x.ll[1] + raio * Math.cos(ang) / cos];
      });
    }
  }
  function desenharMapa() {
    if (!MAP) return;
    const LF = window.L, P = paleta(), m = recorteMapa(), olt = m.nivel === 'OLT';
    temaMapa();
    // no nível da OLT, o mapa mostra a cidade/AT escolhida (as OLTs não têm posição)
    const itens = (olt ? [atual()].filter(Boolean) : m.linhas).map(o => ({ o, ll: L.posicao(base, IBGE, o) })).filter(x => x.ll);
    espalhar(itens);
    const mx = Math.max(1, ...itens.map(x => x.o.n));
    MAPL.clearLayers();
    const grande = m.nivel === 'REGIONAL' ? 1 : m.nivel === 'CLUSTER' ? .8 : .65;
    for (const x of itens.sort((a, b) => b.o.n - a.o.n)) {
      const c = COR_CIRCULO[x.o.st] || COR_CIRCULO.S, r = (5 + 15 * Math.sqrt(x.o.n / mx)) * grande + (olt ? 6 : 0);
      const mk = LF.circleMarker(x.ll, { radius: r, color: escurecer(c), weight: 1, opacity: 1, fillColor: c, fillOpacity: .82 });
      mk.bindPopup(() => popupDe(x.o, !olt), { closeButton: true, autoPan: true });
      const rotulo = m.nivel === 'REGIONAL' || itens.length <= 12;
      mk.bindTooltip(rotulo ? esc(nomeDe(x.o)) : `${esc(nomeDe(x.o))} · ${fmt(x.o.n)}`, rotulo
        ? { permanent: true, direction: 'top', offset: [0, -r], className: 'rot' } : { direction: 'top', offset: [0, -r] });
      mk.addTo(MAPL);
    }
    if (MAPUF) {
      const cur = atual(), ufs = new Set(cur && cur.g !== 'NACIONAL' ? L.ufsDe(base, IBGE, cur) : []);
      MAPUF.setStyle(f => { const on = ufs.has(f.properties.uf); return { color: on ? P.destaque : P.divisa, weight: on ? 1.2 : .6, opacity: 1, fillColor: on ? P.fundoDestaque : P.terra, fillOpacity: 1 }; });
    }
    if (mapFit) {
      mapFit = false;
      const pts = itens.map(x => x.ll);
      if (pts.length === 1) MAP.setView(pts[0], olt ? 8 : 7);
      else if (pts.length) MAP.fitBounds(pts, { paddingTopLeft: [64, 56], paddingBottomRight: [44, 44], maxZoom: m.nivel === 'REGIONAL' ? 5 : m.nivel === 'CLUSTER' ? 7 : 8 });
      else { const ll = atual() && atual().g !== 'NACIONAL' ? L.posicao(base, IBGE, atual()) : null; MAP.setView(ll || [-15.5, -50], ll ? 6 : 4); }
    }
  }
  function montarMapa() {
    const slot = $('mapSlot'); if (!slot) return;
    slot.replaceWith(mapEl);
    iniciarMapa();
    if (!MAP) { mapEl.innerHTML = '<p class="note" style="padding:14px">Não deu para abrir o mapa neste aparelho. A lista abaixo tem todos os números.</p>'; return; }
    travaMapa(MAPON);
    MAP.invalidateSize();
    desenharMapa();
  }

  // ---------- modal (premissas e atualização) ----------
  function premissas() {
    const r = bruto.regras || {}, k = r.fator_sigma != null ? String(r.fator_sigma).replace('.', ',') : '2';
    const at = Number(r.atencao_pct) || 0;
    $('modalbody').innerHTML = `<div class="row"><h3>Premissas do monitoramento</h3><button type="button" class="iconbtn" data-action="close" aria-label="Fechar">×</button></div>
      <p><b>Esperado:</b> média histórica do recorte (mesmo produto e horário).<br><b>Limite superior:</b> média + ${esc(k)} × desvio padrão.</p>
      <p><span class="green">●</span> Dentro: até o esperado${at ? ` + ${esc(String(at).replace('.', ','))}%` : ''}. <span class="amber">●</span> Atenção: acima disso, até o limite. <span class="red">●</span> Desvio: acima do limite${r.min_entrantes_desvio ? ` (com pelo menos ${fmt(r.min_entrantes_desvio)} BDs)` : ''}. <span class="gray">●</span> Sem baseline: sem histórico suficiente${r.min_dias_baseline ? ` (menos de ${fmt(r.min_dias_baseline)} dias)` : ''}; não entra nas contas de desvio.</p>
      <p>${r.classificacao === 'banco' ? 'A faixa é a calculada no banco.' : 'A faixa é recalculada pelo MAPI com as regras do CO (ajustáveis lá).'} Anomalia própria é uma entidade acima do próprio limite; não é alerta, diagnóstico ou acionamento. Os níveis são independentes.</p>
      ${MODO_MAPI ? '' : `<div class="modal-auto"><label for="selAuto">Atualizar a cada</label><select id="selAuto" aria-label="Intervalo da atualização automática">${[[60, '1 min'], [120, '2 min'], [300, '5 min'], [600, '10 min'], [0, 'Manual']].map(([v, l]) => `<option value="${v}" ${intervaloAuto() === v ? 'selected' : ''}>${l}</option>`).join('')}</select><span id="prox" class="micro"></span></div>`}
      <p class="micro">Radar CO v${APP_VERSION} · ${fmt(base ? base.ents.length : 0)} linhas · ${esc(dataBr())} corte ${esc(corteHM())}${cred && cred.matricula ? ` · entrou pelo HUB (${esc(cred.matricula)})` : ''}. Mapa: contornos IBGE, posição das cidades IBGE, nomes Esri.</p>`;
    mostrarContagem();
    if (!$('modal').open) $('modal').showModal();
  }

  // ---------- aviso rápido (rodapé) ----------
  function aviso(t) {
    const el = $('export-notice'); el.textContent = t; el.hidden = false;
    clearTimeout(aviso.t); aviso.t = setTimeout(() => { el.hidden = true; }, 4500);
  }

  // (as tabelas não exportam mais: PNG, cópia e CSV saíram na 2.1.0; a tela inteira vai pelo botão Enviar)
  function baixarArquivo(nome, conteudo, tipo) {
    const a = document.createElement('a'), url = URL.createObjectURL(conteudo instanceof Blob ? conteudo : new Blob([conteudo], { type: tipo }));
    a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
  const nomeArq = ext => `radar_${(bruto.data || '').replace(/-/g, '')}_${corteHM().replace(':', '')}_${tela.produto}.${ext}`;

  // ---------- imagem da tela (PNG) e compartilhamento (WhatsApp) ----------
  // Desenho próprio em canvas (sem biblioteca de fora: a CSP só deixa os scripts do app). A imagem leva o recorte da tela, a data e o corte,
  // e a marca "uso interno": o que sai pelo WhatsApp deixa de estar cifrado, então vai só o que está na tela.
  const COR = { N: '#15785b', A: '#956707', D: '#bd334c', S: '#606b7b' };

  function tela2d(W, H) {
    const can = document.createElement('canvas');
    can.width = W * 2; can.height = H * 2;
    const c = can.getContext('2d'); c.scale(2, 2);
    c.fillStyle = '#f7f8fb'; c.fillRect(0, 0, W, H);
    return { can, c };
  }
  function cabecalho(c, W, titulo) {
    c.fillStyle = '#660099'; c.fillRect(0, 0, W, 88);
    c.fillStyle = '#fff'; c.font = 'bold 22px system-ui'; c.fillText('Radar CO | ' + titulo, 24, 35, W - 48);
    c.font = '14px system-ui'; c.fillText(`${dataBr()} · corte ${corteHM()} · ${recorteTxt()}`, 24, 61, W - 48);
  }
  function rodape(c, W, H) {
    c.fillStyle = '#606b7b'; c.font = '12px system-ui';
    const agora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
    c.fillText(`Uso interno · Radar CO v${APP_VERSION} · imagem gerada às ${agora}`, 24, H - 14);
  }
  function linhasTabela(c, W, y0, cols, larg, linhas, valores) {
    c.fillStyle = '#4b5563'; c.font = 'bold 13px system-ui';
    let x = 24; cols.forEach((v, i) => { c.fillText(v, x, y0); x += larg[i]; });
    linhas.forEach((o, i) => {
      const y = y0 + 10 + i * 36;
      c.fillStyle = i % 2 ? '#eef0f5' : '#fff'; c.fillRect(12, y, W - 24, 36);
      const v = valores(o); let xx = 24;
      v.forEach((t, j) => { c.fillStyle = j === v.length - 1 ? COR[o.st] || '#252d3a' : '#252d3a'; c.font = j === 0 ? 'bold 14px system-ui' : '14px system-ui';
        c.fillText(String(t), xx, y + 23, larg[j] - 10); xx += larg[j]; });
    });
  }

  // desenha na imagem o mesmo mapa da tela (contornos, círculos e rótulos, no enquadramento atual), em vetor: os nomes de fundo da Esri ficam de
  // fora (imagem de outro endereço "suja" o canvas e o navegador recusa gerar o PNG)
  function desenharMapaNaImagem(c, x0, y0, w, h) {
    if (!MAP || !mapEl.isConnected || !mapEl.clientWidth || !mapEl.clientHeight) return false;
    const P = PALETA_MAPA.light, k = Math.min(w / mapEl.clientWidth, h / mapEl.clientHeight);
    const ox = x0 + (w - mapEl.clientWidth * k) / 2, oy = y0 + (h - mapEl.clientHeight * k) / 2;
    const pt = (lat, lng) => { const q = MAP.latLngToContainerPoint([lat, lng]); return [ox + q.x * k, oy + q.y * k]; };
    c.save();
    c.beginPath(); c.rect(ox, oy, mapEl.clientWidth * k, mapEl.clientHeight * k); c.clip();
    c.fillStyle = P.mar; c.fillRect(ox, oy, mapEl.clientWidth * k, mapEl.clientHeight * k);
    const poligonos = (fc, fundo, borda, largura, destaque) => {
      for (const f of (fc && fc.features) || []) {
        const g = f.geometry; if (!g) continue;
        const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
        const on = destaque && destaque.has(f.properties && f.properties.uf);
        c.beginPath();
        for (const poly of polys) for (const anel of poly) anel.forEach(([lng, lat], i) => { const [x, y] = pt(lat, lng); i ? c.lineTo(x, y) : c.moveTo(x, y); });
        c.fillStyle = on ? P.fundoDestaque : fundo; c.fill('evenodd');
        c.strokeStyle = on ? P.destaque : borda; c.lineWidth = on ? 1.4 : largura; c.stroke();
      }
    };
    const B = window.MAPA_BASE, cur = atual();
    if (B) {
      poligonos(B.viz, P.vizinho, P.divisa, .8);
      poligonos(B.ufs, P.terra, P.divisa, .6, new Set(cur && cur.g !== 'NACIONAL' ? L.ufsDe(base, IBGE, cur) : []));
    }
    const rot = [];
    if (MAPL) MAPL.eachLayer(l => {
      if (!l.getLatLng) return;
      const ll = l.getLatLng(), [x, y] = pt(ll.lat, ll.lng), r = (l.options.radius || 6) * k;
      c.beginPath(); c.arc(x, y, r, 0, 2 * Math.PI);
      c.globalAlpha = .85; c.fillStyle = l.options.fillColor || '#8b8491'; c.fill(); c.globalAlpha = 1;
      c.strokeStyle = l.options.color || '#555'; c.lineWidth = 1; c.stroke();
      const t = l.getTooltip && l.getTooltip();
      if (t && t.options.permanent) rot.push([x, y - r - 5, String(t.getContent() || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")]);
    });
    c.font = 'bold 12px system-ui'; c.textAlign = 'center'; c.lineJoin = 'round';
    for (const [x, y, t] of rot) { c.lineWidth = 3; c.strokeStyle = '#fff'; c.strokeText(t, x, y); c.fillStyle = '#24212a'; c.fillText(t, x, y); }
    c.textAlign = 'left';
    c.restore();
    c.strokeStyle = '#dcdce7'; c.lineWidth = 1; c.strokeRect(ox, oy, mapEl.clientWidth * k, mapEl.clientHeight * k);
    return true;
  }

  // colunas da Completa na imagem (as mesmas da tela): esperado, limite e os dois desvios
  const COLS_COMPLETA = ['Esperado', 'Limite', 'Δ esperado', 'Δ limite'], LARG_COMPLETA = [90, 90, 130, 130];
  const valoresCompleta = o => [fmt(o.esp), fmt(o.lim), `${pct(o.pesp)} (${fmtDelta(o.desp)})`, `${pct(o.plim)} (${fmtDelta(o.dlim)})`];
  const modoTxt = completa => completa ? 'Completa' : 'Essencial';

  // imagem da página Mapa: o mapa (como está na tela) + a tabela da página, no modo escolhido na tela (Essencial ou Completa)
  function canvasMapa() {
    const m = recorteMapa(), olt = m.nivel === 'OLT', p = tela.produto, ab = ABAIXO[m.nivel], comp = tela.detalhe === 'completa';
    const todas = ordenar(m.linhas, p), linhas = olt ? todas.slice(tela.pg * POR_PAGINA, (tela.pg + 1) * POR_PAGINA) : todas.slice(0, 40);
    const cols = olt ? ['OLT', 'BDs', 'Massiva', 'Cobertura', ...(comp ? COLS_COMPLETA : ['Vs. esp.']), 'Faixa']
      : ['Recorte', 'BDs', ...(comp ? COLS_COMPLETA : ['Vs. esp.']), 'OLTs*', ...(ab ? [ab[1]] : []), 'Faixa'];
    const larg = olt ? [210, 80, 100, 110, ...(comp ? LARG_COMPLETA : [120]), 130]
      : [230, 90, ...(comp ? LARG_COMPLETA : [120]), 80, ...(ab ? [110] : []), 130];
    const W = Math.max(760, larg.reduce((a, b) => a + b, 0) + 48), MH = 440;
    const temMapa = !!(MAP && mapEl.isConnected && mapEl.clientWidth);
    const H = 88 + (temMapa ? MH + 24 : 0) + 60 + Math.max(1, linhas.length) * 36 + 70;
    const { can, c } = tela2d(W, H);
    cabecalho(c, W, `Mapa · ${nomeNivel[m.nivel]}${olt ? ` · página ${tela.pg + 1}` : ''} · ${modoTxt(comp)}`);
    let y = 104;
    if (temMapa && desenharMapaNaImagem(c, 24, y, W - 48, MH)) y += MH + 24;
    c.fillStyle = '#252d3a'; c.font = 'bold 15px system-ui';
    c.fillText(`${nomeNivel[m.nivel]} · ${recorteTxt()}${tela.faixa ? ' · ' + L.ROTULO[tela.faixa] : ''}${!olt && todas.length > linhas.length ? ` (as ${linhas.length} primeiras de ${todas.length})` : ''}`, 24, y + 6, W - 48);
    const desvio = o => comp ? valoresCompleta(o) : [pct(o.pesp)];
    linhasTabela(c, W, y + 34, cols, larg, linhas, o => olt ? [o.id, fmt(o.n), massiva(o), cobertura(o), ...desvio(o), L.ROTULO[o.st]]
      : [nomeDe(o), fmt(o.n), ...desvio(o), fmt(L.oltsDe(base, p, o)), ...(ab ? [fmt(L.desvioAbaixo(base, p, o, ab[0]))] : []), L.ROTULO[o.st]]);
    c.fillStyle = '#606b7b'; c.font = '12px system-ui';
    c.fillText('* em desvio (acima do próprio limite) embaixo de cada linha.', 24, H - 34);
    rodape(c, W, H);
    return can;
  }

  function canvasGeral() {
    const reg = tela.regional, p = tela.produto, card = L.card(base, reg, p), comp = L.comparativo(base, p);
    const pontos = L.serie(base, reg, p, 'FAIXA'), ab = L.abrangencia(base, p, reg ? (o => o.r === reg) : null).OLT;
    const completa = tela.compDetalhe === 'completa';
    const cols = ['Regional', 'BDs', ...(completa ? COLS_COMPLETA : ['Esperado', 'Vs. esp.']), 'OLTs*', 'Cluster*', 'Faixa'];
    const larg = [150, 90, ...(completa ? LARG_COMPLETA : [100, 100]), 80, 90, 110];
    const W = Math.max(760, larg.reduce((a, b) => a + b, 0) + 48), H = 88 + 150 + 240 + 50 + comp.length * 36 + 110;
    const { can, c } = tela2d(W, H);
    cabecalho(c, W, `Visão geral · ${reg || 'Brasil'}`);
    // volume
    let y = 124;
    c.fillStyle = '#606b7b'; c.font = '14px system-ui'; c.fillText('Volume acumulado', 24, y);
    if (card) {
      c.fillStyle = '#252d3a'; c.font = 'bold 44px system-ui'; c.fillText(fmt(card.n), 24, y + 50);
      c.fillStyle = COR[card.st]; c.font = 'bold 18px system-ui'; c.fillText('● ' + L.ROTULO[card.st], 300, y + 46);
      c.fillStyle = '#252d3a'; c.font = '15px system-ui';
      c.fillText(`Esperado ${fmt(card.esp)} (${pct(card.pesp)}, ${fmt(card.desp)} BDs)`, 24, y + 84);
      c.fillText(`Limite superior ${fmt(card.lim)} (${pct(card.plim)})`, 24, y + 108);
    }
    // curva (faixas de 30 min)
    y += 140;
    c.fillStyle = '#252d3a'; c.font = 'bold 15px system-ui'; c.fillText('Evolução intra-hora (faixas de 30 min)', 24, y);
    if (pontos.length) {
      const X0 = 60, X1 = W - 24, Y0 = y + 20, Y1 = y + 200, mx = Math.max(1, ...pontos.flatMap(q => [q.n, q.esp || 0, q.lim || 0]));
      const X = i => X0 + i * (X1 - X0) / Math.max(1, pontos.length - 1), Y = v => Y1 - v / mx * (Y1 - Y0);
      c.strokeStyle = '#dcdce7'; c.lineWidth = 1; c.fillStyle = '#606b7b'; c.font = '11px system-ui';
      [0, .5, 1].forEach(f => { c.beginPath(); c.moveTo(X0, Y(mx * f)); c.lineTo(X1, Y(mx * f)); c.stroke(); c.fillText(fmt(Math.round(mx * f)), 18, Y(mx * f) + 4); });
      const traço = (k, cor, larg, tracejado) => {
        c.strokeStyle = cor; c.lineWidth = larg; c.setLineDash(tracejado ? [5, 4] : []); c.beginPath(); let ok = false;
        pontos.forEach((q, i) => { if (q[k] == null) { ok = false; return; } if (ok) c.lineTo(X(i), Y(q[k])); else c.moveTo(X(i), Y(q[k])); ok = true; });
        c.stroke(); c.setLineDash([]);
      };
      traço('esp', '#606b7b', 1.5, true); traço('lim', '#bd334c', 1.5, true); traço('n', '#8152ca', 3, false);
      c.fillStyle = '#606b7b'; c.font = '11px system-ui';
      [0, Math.floor(pontos.length / 2), pontos.length - 1].forEach(i => c.fillText(pontos[i].fim, X(i) - 14, Y1 + 16));
      c.font = '12px system-ui'; c.fillStyle = '#8152ca'; c.fillText('— Entrantes', X0, Y1 + 34);
      c.fillStyle = '#606b7b'; c.fillText('- - Esperado', X0 + 100, Y1 + 34); c.fillStyle = '#bd334c'; c.fillText('- - Limite', X0 + 200, Y1 + 34);
    }
    // comparativo regional
    y += 260;
    c.fillStyle = '#252d3a'; c.font = 'bold 15px system-ui'; c.fillText(`Comparativo regional · ${p} · ${modoTxt(completa)}`, 24, y);
    linhasTabela(c, W, y + 26, cols, larg, comp,
      o => [bonito(o.id), fmt(o.n), ...(completa ? valoresCompleta(o) : [fmt(o.esp), pct(o.pesp)]), fmt(o.oltsDesvio), fmt(L.desvioAbaixo(base, p, o, 'CLUSTER')), L.ROTULO[o.st]]);
    y += 26 + 10 + comp.length * 36 + 30;
    if (ab) { c.fillStyle = '#252d3a'; c.font = '14px system-ui'; c.fillText(`OLTs em desvio: ${ab.desvio} de ${ab.comBaseline} com baseline (${ab.pct == null ? '—' : String(ab.pct).replace('.', ',') + '%'})${reg ? ' na ' + reg : ''}`, 24, y); }
    rodape(c, W, H);
    return can;
  }

  const canvasDaTela = () => tela.area === 'mapa' ? canvasMapa() : canvasGeral();
  const paraBlob = can => new Promise(res => can.toBlob(res, 'image/png'));

  // resumo em texto (vai junto com a imagem e também fica copiado: alguns apps, como o WhatsApp, descartam o texto quando recebem imagem).
  // Segue o recorte da tela: na Visão geral, Brasil ou a regional filtrada; no Mapa, o nível aberto (regional, cluster, cidade/AT).
  function resumoTexto() {
    const p = tela.produto, mapa = tela.area === 'mapa';
    const cur = mapa ? atual() : L.card(base, tela.regional, p);
    const onde = mapa ? recorteTxt() : (tela.regional ? bonito(tela.regional) : 'Brasil');
    const linhas = [`📡 Radar CO · ${onde} · ${nomeProduto(p)} · ${dataBr()} corte ${corteHM()}`];
    if (cur) linhas.push(`Volume ${fmt(cur.n)} BDs · esperado ${fmt(cur.esp)} (${pct(cur.pesp)}) · limite ${fmt(cur.lim)} · ${L.ROTULO[cur.st]}`);
    const emDesvio = (rotulo, lista) => {
      const d = lista.filter(o => o.st === 'D');
      linhas.push(`${rotulo} em desvio: ${d.length} de ${lista.length}${d.length ? ' · ' + d.slice(0, 8).map(o => `${nomeDe(o)} ${fmt(o.n)} (${pct(o.pesp)})`).join('; ') + (d.length > 8 ? '…' : '') : ''}`);
    };
    if (mapa) {
      const m = L.mapa(base, { regional: tela.regional, caminho: tela.caminho, p });
      emDesvio(nomeNivel[m.nivel], m.linhas);
    } else {
      emDesvio('Regionais', L.comparativo(base, p));
      if (tela.regional) emDesvio(`Clusters da ${bonito(tela.regional)}`, L.mapa(base, { regional: tela.regional, caminho: [], p }).linhas);
    }
    linhas.push('Uso interno.');
    return linhas.join('\n');
  }

  // copia o resumo (na hora do toque: depois o navegador pode recusar). Falhar não atrapalha o envio.
  function copiarResumo(texto) {
    try { return navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(texto).then(() => true, () => false) : Promise.resolve(false); }
    catch (e) { return Promise.resolve(false); }
  }

  async function compartilhar() {
    const msg = t => { if (t) aviso(t); };
    const texto = resumoTexto(), copiou = copiarResumo(texto);
    let arquivo = null;
    try { const b = await paraBlob(canvasDaTela()); if (b) arquivo = new File([b], nomeArq('png'), { type: 'image/png' }); } catch (e) { arquivo = null; }
    // celular: a folha de compartilhar do sistema (WhatsApp, Teams, e-mail…) com a imagem e o resumo
    if (arquivo && navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      try {
        await navigator.share({ files: [arquivo], title: 'Radar CO', text: texto });
        if (await copiou) msg('Resumo copiado: se o texto não aparecer na conversa, toque no campo de mensagem e em Colar.');
        return;
      }
      catch (e) { if (e && e.name === 'AbortError') return; }                    // a pessoa cancelou
    }
    // sem compartilhar arquivo (computador, ou dentro do MAPI): salva a imagem e abre o WhatsApp com o resumo
    if (arquivo) baixarArquivo(arquivo.name, arquivo, 'image/png');
    window.open('https://wa.me/?text=' + encodeURIComponent(texto), '_blank', 'noopener');
    msg('A imagem foi salva no aparelho: anexe no WhatsApp que abriu (o resumo já vai no texto).');
  }

  // ---------- atualização automática ----------
  const intervaloAuto = () => { const v = parseInt(ler('auto'), 10); return [0, 60, 120, 300, 600].includes(v) ? v : 300; };
  function reiniciarContagem() { ultimoCarregar = Date.now(); mostrarContagem(); }
  function mostrarContagem() {
    const s = intervaloAuto(), el = $('prox');
    if (!el) return;
    if (!s) { el.textContent = 'manual'; return; }
    const falta = Math.max(0, s - Math.floor((Date.now() - ultimoCarregar) / 1000));
    el.textContent = `próxima em ${Math.floor(falta / 60)}:${String(falta % 60).padStart(2, '0')}`;
  }
  function tique() {
    if (document.hidden) return;
    mostrarContagem();
    const s = intervaloAuto();
    if (s && bruto && Date.now() - ultimoCarregar >= s * 1000) { ultimoCarregar = Date.now(); carregar(); }
  }

  // ---------- dica do primeiro uso (só uma vez por aparelho) ----------
  // Na primeira visão geral com dados: a tela rola até o comparativo, o resto escurece e um balão animado mostra que tocar numa regional
  // filtra (e leva ao mapa pelo "Ver no mapa") e que a tabela Completa desliza para o lado. "Entendi", Esc ou tocar fora fecham e não volta mais.
  function talvezDica() {
    if (ler('dica') || tela.area !== 'geral' || $('dica')) return;
    const alvo = document.querySelector('#cComp .comp-tabela');
    if (!alvo) return;
    const sc = $('content');
    sc.scrollTop += alvo.getBoundingClientRect().top - sc.getBoundingClientRect().top - 70;      // a tabela no alto, o balão embaixo dela
    setTimeout(() => {
      if ($('dica') || !document.body.contains(alvo)) return;
      alvo.classList.add('dica-alvo');
      const d = document.createElement('div');
      d.id = 'dica'; d.className = 'dica'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Dica');
      d.innerHTML = `<div class="dica-fundo" data-dica="fora"></div><div class="dica-balao"><div class="dica-mao" aria-hidden="true"><span>👆</span><i></i></div>
        <b>Toque numa regional para filtrar</b><p>A tabela filtra a visão geral; depois, <b>Ver no mapa</b> abre o Mapa já nessa regional. Em <b>Completa</b> ela tem mais colunas: arraste para o lado para ver todas.</p>
        <button type="button" data-dica="ok">Entendi</button></div>`;
      $('device').appendChild(d);
      const r = alvo.getBoundingClientRect(), dev = $('device').getBoundingClientRect(), b = d.querySelector('.dica-balao');
      const nav = $('nav').getBoundingClientRect();
      const fundo = Math.min(r.bottom, nav.top - b.offsetHeight - 24);
      const embaixo = fundo > r.top + 80;
      b.style.top = (embaixo ? fundo - dev.top + 14 : Math.max(8, r.top - dev.top - 14 - b.offsetHeight)) + 'px';
      b.classList.toggle('acima', !embaixo);
      // a tabela "mostra" que desliza: vai um pouco para a esquerda e volta
      const w = alvo.querySelector('.table-wrap');
      if (w && w.scrollWidth > w.clientWidth && w.scrollTo) { setTimeout(() => w.scrollTo({ left: 90, behavior: 'smooth' }), 400); setTimeout(() => w.scrollTo({ left: 0, behavior: 'smooth' }), 1400); }
    }, 350);
  }
  function fecharDica() {
    const d = $('dica'); if (d) d.remove();
    document.querySelectorAll('.dica-alvo').forEach(x => x.classList.remove('dica-alvo'));
    guardar('dica', '1');
  }

  // ---------- desenho ----------
  function desenhar(doTopo) {
    if (!base) return;
    const sc = $('content'), y = sc.scrollTop;
    sc.innerHTML = intro() + (tela.area === 'mapa' ? telaMapa() : telaGeral());
    $('nav').hidden = false; $('btCompartilhar').hidden = false;
    $('nav').innerHTML = [['geral', 'home', 'Visão geral'], ['mapa', 'map', 'Mapa']].map(([a, ic, rot]) =>
      `<button type="button" data-area="${a}" class="${tela.area === a ? 'on' : ''}" aria-current="${tela.area === a ? 'page' : 'false'}"><span class="nav-icon">${I(ic)}</span>${rot}</button>`).join('');
    if (tela.area === 'mapa') montarMapa();
    sc.scrollTop = doTopo ? 0 : y;
    if (tela.area === 'geral' && !ler('dica')) setTimeout(talvezDica, 900);
  }

  function limparMapa() { tela.caminho = []; tela.busca = ''; tela.faixa = ''; tela.pg = 0; mapFit = true; }
  function mudarRegional(r) { tela.regional = r; guardar('regional', r); limparMapa(); }

  // tocar numa entidade no mapa (tabela ou "Abrir" do círculo): desce um nível (OLT é o último) SEM rolar a tela; o mapa se reenquadra sozinho
  function abrirEntidade(e) {
    const o = L.entidade(base, Number(e), tela.produto);
    if (!o || o.g === 'OLT') return;
    if (MAP) MAP.closePopup();
    if (o.g === 'REGIONAL') mudarRegional(o.r);
    else { tela.caminho.push(o); tela.busca = ''; tela.faixa = ''; tela.pg = 0; mapFit = true; }
    tela.area = 'mapa';
    desenhar();
  }

  // tocar numa regional do comparativo (visão geral): filtra a tela toda (tocar de novo volta ao Brasil). Não sai da tela.
  function filtrarComparativo(e) {
    const o = L.entidade(base, Number(e), tela.produto);
    if (!o || o.g !== 'REGIONAL') return;
    mudarRegional(tela.regional === o.r ? '' : o.r);
    desenhar();
    const t = document.getElementById('cComp'); if (t && t.getBoundingClientRect().top < 60) t.scrollIntoView({ block: 'start' });
  }
  function verNoMapa() { tela.area = 'mapa'; limparMapa(); desenhar(true); }

  function aoTocar(ev) {
    const t = ev.target.closest('[data-set],[data-produto],[data-area],[data-e],[data-comp],[data-vermapa],[data-complimpa],[data-dica],[data-trilha],[data-faixa],[data-pg],[data-action],[data-act]');
    if (!t || t.disabled) return;
    const d = t.dataset;
    if (d.dica) { fecharDica(); return; }
    if (d.action) { if (d.action === 'close') $('modal').close(); else if (bruto) premissas(); return; }
    if (!base) return;
    if (d.set) {
      tela[d.set] = d.val;
      if (d.set === 'tipo') tela.foco = null;
      if (d.set === 'cartao' || d.set === 'abrangencia') guardar(d.set, d.val);
      if (d.set === 'ordem' || d.set === 'detalhe') tela.pg = 0;
      desenhar();
    } else if (d.produto) {
      tela.produto = d.produto; guardar('produto', tela.produto); tela.pg = 0;
      tela.caminho = tela.caminho.map(o => L.entidade(base, o.e, tela.produto)).filter(Boolean);
      desenhar();
    } else if (d.area) {
      if ($('dica')) fecharDica();
      if (tela.area !== d.area) { tela.area = d.area; limparMapa(); }
      desenhar(true);
    } else if (d.e !== undefined) abrirEntidade(d.e);
    else if (d.comp !== undefined) filtrarComparativo(d.comp);
    else if (d.vermapa) verNoMapa();
    else if (d.complimpa) { mudarRegional(''); desenhar(); }
    else if (d.trilha !== undefined) {
      const n = Number(d.trilha);
      if (n === 0) mudarRegional('');
      else { tela.caminho = tela.caminho.slice(0, n - 1); tela.busca = ''; tela.faixa = ''; tela.pg = 0; mapFit = true; }
      desenhar();
    } else if (d.faixa) { tela.faixa = tela.faixa === d.faixa ? '' : d.faixa; tela.pg = 0; mapFit = true; desenhar(); }
    else if (d.pg) { tela.pg = Math.max(0, tela.pg + Number(d.pg)); desenhar(); }
    else if (d.act === 'mapall') { if (MAP) MAP.closePopup(); mapFit = true; desenharMapa(); }
  }

  // ---------- tema ----------
  function aplicarTema(t) {
    document.documentElement.dataset.theme = t;
    $('device').dataset.theme = t;
    $('btTema').innerHTML = I(t === 'light' ? 'moon' : 'sun');
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = '#660099';
    if (MAP && tela.area === 'mapa') desenharMapa();
  }
  function temaInicial() {
    const s = ler('tema');
    if (s === 'light' || s === 'dark') return s;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  // tela larga (tablet, computador, MAPI): duas colunas, como o "tablet" do modelo
  function ajustarLargura() { $('device').classList.toggle('tablet', window.innerWidth >= 700); }

  // ---------- início ----------
  // arrastar a régua do gráfico: troca só a seção do gráfico e mantém a mesma régua (o dedo não solta)
  function atualizarFoco() {
    const sec = document.querySelector('.chart-section'), sl = $('scrub');
    if (!sec || !sl) return desenhar();
    const tmp = document.createElement('div'); tmp.innerHTML = evolucao();
    const novo = tmp.firstElementChild; novo.querySelector('#scrub').replaceWith(sl); sec.replaceWith(novo);
  }

  function iniciar() {
    aplicarTema(temaInicial());
    ajustarLargura();
    if (MODO_MAPI) { $('btHub').hidden = true; window.addEventListener('message', receberDoMapi); }
    document.addEventListener('click', aoTocar);
    document.addEventListener('keydown', ev => {
      if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches && ev.target.matches('[data-e]:not(button)')) { ev.preventDefault(); abrirEntidade(ev.target.dataset.e); }
      if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches && ev.target.matches('[data-comp]')) { ev.preventDefault(); filtrarComparativo(ev.target.dataset.comp); }
      if (ev.key === 'Escape' && $('dica')) fecharDica();
    });
    let tBusca = null;
    document.addEventListener('input', ev => {
      if (ev.target.id === 'scrub') { tela.foco = Number(ev.target.value); atualizarFoco(); }
      if (ev.target.id === 'busca') {
        tela.busca = ev.target.value; tela.pg = 0; clearTimeout(tBusca);
        tBusca = setTimeout(() => {
          const ativo = document.activeElement && document.activeElement.id === 'busca', pos = ativo ? document.activeElement.selectionStart : null;
          desenhar();
          const b = $('busca'); if (b && ativo) { b.focus({ preventScroll: true }); try { b.setSelectionRange(pos, pos); } catch (e) { /* campo sem seleção */ } }
        }, 250);
      }
    });
    document.addEventListener('change', ev => {
      if (ev.target.id === 'regional') { mudarRegional(ev.target.value); desenhar(true); }
      if (ev.target.id === 'selAuto') { guardar('auto', ev.target.value); reiniciarContagem(); }
    });
    $('modal').addEventListener('click', ev => { if (ev.target === $('modal')) $('modal').close(); });
    $('btCompartilhar').addEventListener('click', () => { if (base) compartilhar(); });
    $('btTema').addEventListener('click', () => {
      const t = $('device').dataset.theme === 'light' ? 'dark' : 'light';
      aplicarTema(t); guardar('tema', t);
    });
    let tLarg = null;
    window.addEventListener('resize', () => { clearTimeout(tLarg); tLarg = setTimeout(() => { ajustarLargura(); if (base && tela.area === 'geral') desenhar(); }, 150); });
    // o service worker novo assume: recarrega uma vez para não ficar com arquivos de versões diferentes
    if ('serviceWorker' in navigator && !MODO_MAPI && navigator.serviceWorker.controller) {
      navigator.serviceWorker.addEventListener('controllerchange', () => { setTimeout(() => location.reload(), 300); }, { once: true });
    }
    carregar();
    setInterval(tique, 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { ultimoCarregar = Date.now(); carregar(); } });
    if (!MODO_MAPI && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  window.RDApp = { APP_VERSION };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
