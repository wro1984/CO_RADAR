/* Radar CO — telas.
 *
 * Fluxo: credencial do HUB neste aparelho -> baixa o dados.json (sempre da rede; cópia CIFRADA no cache para abrir sem rede) -> abre com
 * cripto.js -> desenha. Confere de novo no intervalo que a pessoa escolher (padrão 5 min) e ao voltar para o app. Nada aberto é guardado
 * no aparelho: só o dados.json cifrado e as escolhas da tela (regional, produto, tema, intervalo).
 *
 * A faixa de cada entidade vem PRONTA do MAPI (regras do CO, radar_app.py): este app só apresenta (recortes em radar.js).
 * Áreas: Visão geral (volume acumulado, curva intra-hora, comparativo regional, produtos, abrangência) e Mapas (Regional → Cluster →
 * Cidade/AT → OLT, com busca, filtro de faixa, CSV, cópia e PNG).
 */
(function () {
  'use strict';

  const APP_VERSION = '1.0.0';
  const PREF = 'co-radar-';                      // escolhas da tela neste aparelho (nada de dado)
  const HUB_URL = new URL('/', location.href).href;
  // aberto dentro do "HUB de Apps" do MAPI (?mapi): sem login do HUB, sem baixar o dados.json, sem service worker; os dados vêm do MAPI por mensagem
  const MODO_MAPI = window.parent !== window && new URLSearchParams(location.search).has('mapi');
  const CACHE_DADOS = 'co-radar-dados';          // última cópia (CIFRADA) do dados.json, para abrir sem rede
  const POR_PAGINA = 25;

  const K = window.RDCripto, L = window.RDLogica;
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
  const tela = { regional: ler('regional') || '', produto: ler('produto') || 'GERAL', area: 'geral', tipo: 'FAIXA',
    caminho: [], busca: '', faixa: '', pg: 0 };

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

  function marcarOffline(sim) {
    const o = $('offline');
    o.hidden = !sim;
    o.textContent = sim ? 'Sem conexão: mostrando os últimos dados abertos.' : '';
  }

  function telaAviso(icone, titulo, texto, comHub) {
    $('controles').hidden = true; $('auto').hidden = true; $('atraso').hidden = true; $('sub').textContent = '';
    $('conteudo').innerHTML = `<div class="aviso-tela"><div class="ico" aria-hidden="true">${icone}</div><h2>${esc(titulo)}</h2><p>${esc(texto)}</p>
      ${comHub && !MODO_MAPI ? `<a class="bt" href="${esc(HUB_URL)}">Abrir o HUB</a>` : '<button type="button" class="bt" id="btTentar">Tentar de novo</button>'}</div>`;
    const t = $('btTentar'); if (t) t.onclick = () => { ultimoCarregar = Date.now(); carregar(); };
  }

  // ---------- peças ----------
  const selo = o => `<span class="st ${esc(o.st)}">● ${esc(L.ROTULO[o.st] || o.st)}</span>`;
  const vazio = (t = 'Nenhum registro neste recorte.') => `<div class="vazio">${esc(t)}</div>`;
  const massiva = o => o.mv == null ? 'Desconhecido' : o.mv ? 'Sim' : 'Não';
  const cobertura = o => o.vd === 0 && o.cm != null ? `${fmt(o.cm)}/${fmt(o.n)}` : '—';
  const nomeNivel = { REGIONAL: 'Regionais', CLUSTER: 'Clusters', LOCALIDADE: 'Cidades / ATs', OLT: 'OLTs' };

  function grafico(pontos) {
    if (!pontos.length) return vazio();
    const W = 660, H = 205, Lm = 44, R = 16, T = 14, B = 32;
    const m = Math.max(1, ...pontos.flatMap(p => [p.n, p.esp || 0, p.lim || 0]));
    const X = i => Lm + i * (W - Lm - R) / Math.max(1, pontos.length - 1), Y = v => H - B - v / m * (H - B - T);
    const linha = (k, cor, larg, tracejado) => {
      let d = '', ok = false;
      pontos.forEach((p, i) => { if (p[k] == null) { ok = false; return; } d += `${ok ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p[k]).toFixed(1)} `; ok = true; });
      return `<path d="${d}" stroke="${cor}" fill="none" stroke-width="${larg}"${tracejado ? ' stroke-dasharray="5 4"' : ''}/>`;
    };
    const passo = Math.max(1, Math.ceil(pontos.length / 6));
    return `<svg class="graf" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução de entrantes, esperado e limite">
      ${[0, .25, .5, .75, 1].map(f => `<line x1="${Lm}" x2="${W - R}" y1="${Y(m * f)}" y2="${Y(m * f)}" stroke="var(--line)"/><text x="${Lm - 6}" y="${Y(m * f) + 4}" text-anchor="end" fill="var(--muted)" font-size="11">${fmt(Math.round(m * f))}</text>`).join('')}
      ${linha('esp', 'var(--muted)', 1.5, true)}${linha('lim', 'var(--red)', 1.5, true)}${linha('n', 'var(--purple)', 3, false)}
      ${pontos.map((p, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.n).toFixed(1)}" r="${p.st === 'D' ? 3.6 : 2}" fill="${p.st === 'D' ? 'var(--red)' : 'var(--purple)'}"><title>${esc(p.fim)} · ${fmt(p.n)} BDs</title></circle>`).join('')}
      ${pontos.map((p, i) => i === 0 || i === pontos.length - 1 || i % passo === 0 ? `<text x="${X(i).toFixed(1)}" y="${H - 10}" text-anchor="${i === pontos.length - 1 ? 'end' : 'middle'}" fill="var(--muted)" font-size="11">${esc(p.fim)}</text>` : '').join('')}
    </svg><div class="legenda"><span><i style="background:var(--purple)"></i>Entrantes</span><span><i style="background:var(--muted)"></i>Esperado</span><span><i style="background:var(--red)"></i>Limite</span></div>`;
  }

  function tabela(linhas, tipo) {
    if (!linhas.length) return vazio();
    const olt = tipo === 'OLT', reg = tipo === 'regional', clicavel = !olt;
    return `<div class="tablewrap"><table><thead><tr><th>${olt ? 'OLT' : reg ? 'Regional' : 'Entidade'}</th><th class="num">BDs</th>
      ${olt ? '<th>Massiva</th><th>Cobertura</th>' : ''}<th class="num">Vs. esp.</th><th class="num">Vs. lim.</th>${reg ? '<th class="num">OLTs desv.</th>' : ''}<th>Faixa</th></tr></thead>
      <tbody>${linhas.map(o => `<tr${clicavel ? ` class="clicavel" data-e="${o.e}" tabindex="0"` : ''}><td><b>${esc(o.id)}</b></td><td class="num">${fmt(o.n)}</td>
        ${olt ? `<td>${massiva(o)}</td><td>${cobertura(o)}</td>` : ''}
        <td class="num ${esc(o.st)}"><b>${pct(o.pesp)}</b><br><small>${fmt(o.desp)}</small></td><td class="num"><b>${pct(o.plim)}</b><br><small>${fmt(o.dlim)}</small></td>
        ${reg ? `<td class="num">${fmt(o.oltsDesvio)}</td>` : ''}<td>${selo(o)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function abrangenciaHTML(a) {
    const o = a.OLT || { desvio: 0, comBaseline: 0 }, p = o.comBaseline ? 100 * o.desvio / o.comBaseline : 0;
    const sem = Object.values(a).reduce((s, x) => s + x.semBaseline, 0);
    return `<div class="cobertura"><div class="anel" style="--p:${p.toFixed(1)}%"><div><b>${o.comBaseline ? p.toFixed(1).replace('.', ',') + '%' : '—'}</b><small>OLTs</small><small>${o.desvio}/${o.comBaseline}</small></div></div>
      <div>${[['Regionais', a.REGIONAL], ['Clusters', a.CLUSTER], ['Cidades / ATs', a.LOCALIDADE]].filter(x => x[1]).map(([rot, x]) => `<div class="barrow"><div><span>${rot}</span><b>${x.desvio}/${x.comBaseline}</b></div>
        <div class="track"><i style="width:${x.comBaseline ? 100 * x.desvio / x.comBaseline : 0}%"></i></div></div>`).join('')}</div></div>
      <p class="nota">Em desvio entre as entidades com baseline. Sem baseline: ${fmt(sem)} (todos os níveis).</p>`;
  }

  // ---------- Visão geral ----------
  function telaGeral() {
    const reg = tela.regional, p = tela.produto, c = L.card(base, reg, p);
    const pontos = L.serie(base, reg, p, tela.tipo), comp = L.comparativo(base, p), mix = L.produtos(base, reg);
    const filtroReg = reg ? (o => o.r === reg) : null;
    const ult = pontos[pontos.length - 1];
    return `<section class="panel"><div class="head"><h2>Volume acumulado · ${esc(reg || 'Brasil')}</h2></div>
        ${c ? `<div class="statline"><div class="hero num">${fmt(c.n)}</div>${selo(c)}</div><div class="grid2">
          <div class="metric"><small>Esperado</small><strong class="num">${fmt(c.esp)}</strong><b class="${esc(c.st)}">${pct(c.pesp)}</b> <small>${fmt(c.desp)} BDs</small></div>
          <div class="metric"><small>Limite superior</small><strong class="num">${fmt(c.lim)}</strong><b class="${c.lim != null && c.n > c.lim ? 'D' : 'N'}">${pct(c.plim)}</b> <small>${fmt(c.dlim)} BDs</small></div></div>` : vazio()}
      </section>
      <section class="panel"><div class="head"><h2>Evolução intra-hora</h2><div class="chips" role="group" aria-label="Tipo">
          <button type="button" data-tipo="FAIXA" aria-pressed="${tela.tipo === 'FAIXA'}">Individual</button>
          <button type="button" data-tipo="ACUMULADO" aria-pressed="${tela.tipo === 'ACUMULADO'}">Acumulado</button></div></div>
        ${grafico(pontos)}<p class="nota">Faixas de 30 min. Faixa parcial: ${ult && !ult.completa ? esc(ult.ini + '–' + ult.fim) : 'nenhuma'}.</p></section>
      <section class="panel"><div class="head"><h2>Comparativo regional</h2></div>${tabela(comp, 'regional')}
        <p class="nota">Todas as regionais, no produto escolhido. Toque numa regional para abrir o mapa dela.</p></section>
      <section class="panel"><div class="head"><h2>Composição por produto</h2></div>
        ${mix.itens.map(x => `<div class="barrow"><div><span>${esc(x.p)}</span><b>${fmt(x.n)} · ${x.pct == null ? '—' : String(x.pct).replace('.', ',')}%</b></div>
          <div class="track"><i style="width:${x.pct || 0}%"></i></div></div>`).join('') || vazio()}
        <p class="nota">Participação na soma de BANDA, TV e VOZ (não no GERAL).</p></section>
      <section class="panel"><div class="head"><h2>Abrangência das anomalias</h2></div>${abrangenciaHTML(L.abrangencia(base, p, filtroReg))}</section>`;
  }

  // ---------- Mapas ----------
  function recorteMapa() {
    return L.mapa(base, { regional: tela.regional, caminho: tela.caminho, p: tela.produto, busca: tela.busca, faixa: tela.faixa });
  }

  function telaMapa() {
    const m = recorteMapa(), paginas = Math.max(1, Math.ceil(m.linhas.length / POR_PAGINA));
    tela.pg = Math.min(tela.pg, paginas - 1);
    const pagina = m.linhas.slice(tela.pg * POR_PAGINA, (tela.pg + 1) * POR_PAGINA), ultimo = m.nivel === 'OLT';
    return `<section class="panel"><div class="head"><h2>Distribuição por ${esc(nomeNivel[m.nivel])}</h2></div>
        <div class="trilha"><button type="button" data-trilha="0">${esc(tela.regional || 'Brasil')}</button>${tela.caminho.map((o, i) => `<button type="button" data-trilha="${i + 1}">${esc(o.id)}</button>`).join('')}</div>
        <div class="ferramentas"><input id="busca" type="search" placeholder="Buscar entidade" value="${esc(tela.busca)}" aria-label="Buscar entidade">
          <select id="faixaFiltro" aria-label="Faixa"><option value="">Todas as faixas</option>${['D', 'A', 'N', 'S'].map(s => `<option value="${s}" ${tela.faixa === s ? 'selected' : ''}>${esc(L.ROTULO[s])}</option>`).join('')}</select></div>
        <p class="nota">${fmt(m.linhas.length)} ${m.linhas.length === 1 ? 'entidade' : 'entidades'} · ordem: mais acima do esperado primeiro · ${ultimo ? 'último nível' : 'toque para aprofundar'}</p>
        <div class="mapgrid">${pagina.slice(0, 12).map(o => `<div class="node ${esc(o.st)}"${ultimo ? '' : ` role="button" tabindex="0" data-e="${o.e}"`}><strong>${esc(o.id)}</strong>
          <div class="vol num">${fmt(o.n)}</div>${selo(o)}${ultimo ? `<small>Massiva: ${massiva(o)}</small><small>Cobertura: ${cobertura(o)}</small>` : ''}</div>`).join('')}</div>
        ${tabela(pagina, ultimo ? 'OLT' : m.nivel)}
        <div class="pager"><button type="button" id="ant" ${tela.pg === 0 ? 'disabled' : ''}>‹ Anterior</button><small>${tela.pg + 1} / ${paginas}</small>
          <button type="button" id="prox2" ${tela.pg >= paginas - 1 ? 'disabled' : ''}>Próxima ›</button></div>
        <div class="ferramentas" style="margin-top:12px"><button type="button" id="btCsv">CSV da lista</button><button type="button" id="btCopiar">Copiar lista</button><button type="button" id="btPng">Salvar PNG (página)</button></div>
        <p class="nota" id="msgExport" role="status"></p></section>
      <section class="panel"><div class="head"><h2>Abrangência do recorte</h2></div>${abrangenciaHTML(m.abrangencia)}</section>`;
  }

  // ---------- exportação (só a lista da tela, no aparelho da pessoa) ----------
  const COLS = [['id', 'Entidade'], ['g', 'Nível'], ['r', 'Regional'], ['cl', 'Cluster'], ['l', 'Localidade'], ['p', 'Produto'], ['n', 'BDs'],
    ['esp', 'Esperado'], ['lim', 'Limite'], ['pesp', 'Vs. esperado %'], ['plim', 'Vs. limite %'], ['faixa', 'Faixa']];
  const paraExportar = () => recorteMapa().linhas.map(o => Object.assign({}, o, { faixa: L.ROTULO[o.st] }));
  function baixarArquivo(nome, conteudo, tipo) {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
    a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const nomeArq = ext => `radar_${(bruto.data || '').replace(/-/g, '')}_${(bruto.corte || '').slice(11, 16).replace(':', '')}_${tela.produto}.${ext}`;
  function exportarCsv() { baixarArquivo(nomeArq('csv'), '﻿' + L.csv(COLS, paraExportar()), 'text/csv;charset=utf-8'); }
  async function copiar() {
    const texto = [COLS.map(c => c[1]).join('\t'), ...paraExportar().map(o => COLS.map(c => o[c[0]] ?? '').join('\t'))].join('\n');
    const msg = $('msgExport');
    try { await navigator.clipboard.writeText(texto); msg.textContent = 'Lista copiada.'; }
    catch (e) { msg.textContent = 'Não deu para copiar aqui: use o CSV.'; }
  }
  function png() {
    const m = recorteMapa(), linhas = m.linhas.slice(tela.pg * POR_PAGINA, (tela.pg + 1) * POR_PAGINA), olt = m.nivel === 'OLT';
    const cols = olt ? ['Entidade', 'BDs', 'Massiva', 'Cobertura', 'Vs. esp.', 'Vs. lim.', 'Faixa'] : ['Entidade', 'BDs', 'Vs. esp.', 'Vs. lim.', 'Faixa'];
    const larg = olt ? [260, 90, 120, 120, 120, 120, 130] : [300, 110, 150, 150, 150];
    const W = larg.reduce((a, b) => a + b, 0) + 48, H = 146 + linhas.length * 36, can = document.createElement('canvas');
    can.width = W * 2; can.height = H * 2;
    const c = can.getContext('2d'); c.scale(2, 2);
    c.fillStyle = '#f7f8fb'; c.fillRect(0, 0, W, H); c.fillStyle = '#660099'; c.fillRect(0, 0, W, 88);
    c.fillStyle = '#fff'; c.font = 'bold 22px system-ui'; c.fillText('Radar CO | ' + nomeNivel[m.nivel], 24, 35);
    c.font = '14px system-ui';
    c.fillText(`${(bruto.data || '').split('-').reverse().join('/')} · corte ${(bruto.corte || '').slice(11, 16)} · ${tela.produto} · ${tela.regional || 'Brasil'}${tela.caminho.length ? ' › ' + tela.caminho.map(o => o.id).join(' › ') : ''} · página ${tela.pg + 1}`, 24, 61);
    c.fillStyle = '#4b5563'; c.font = 'bold 13px system-ui';
    let x = 24; cols.forEach((v, i) => { c.fillText(v, x, 114); x += larg[i]; });
    linhas.forEach((o, i) => {
      const y = 124 + i * 36;
      c.fillStyle = i % 2 ? '#eef0f5' : '#fff'; c.fillRect(12, y, W - 24, 36);
      const v = olt ? [o.id, fmt(o.n), massiva(o), cobertura(o), pct(o.pesp), pct(o.plim), L.ROTULO[o.st]] : [o.id, fmt(o.n), pct(o.pesp), pct(o.plim), L.ROTULO[o.st]];
      let xx = 24;
      v.forEach((t, j) => { c.fillStyle = j === v.length - 1 && o.st === 'D' ? '#bd334c' : '#252d3a'; c.font = '14px system-ui'; c.fillText(String(t), xx, y + 23, larg[j] - 10); xx += larg[j]; });
    });
    can.toBlob(b => { if (b) baixarArquivo(nomeArq('png'), b, 'image/png'); }, 'image/png');
  }

  // ---------- desenho ----------
  function desenhar() {
    if (!base) return;
    const d = bruto;
    $('controles').hidden = false; $('auto').hidden = MODO_MAPI;
    $('sub').innerHTML = `<span>${esc((d.data || '').split('-').reverse().join('/'))} · corte ${esc((d.corte || '').slice(11, 16))}</span>`
      + (d.regras && d.regras.classificacao === 'banco' ? '<span>faixa do banco</span>' : '');
    const atr = L.atrasado(d);
    $('atraso').hidden = atr == null;
    const quando = `${(d.data || '').split('-').reverse().slice(0, 2).join('/')} às ${(d.corte || '').slice(11, 16)}`;
    $('atraso').textContent = atr == null ? '' : atr >= 1440 ? `Dados atrasados: o último corte é de ${quando}.`
      : `Dados atrasados: o último corte foi há ${atr >= 60 ? Math.floor(atr / 60) + ' h ' : ''}${atr % 60} min (${quando}).`;
    $('regional').innerHTML = `<option value="">Brasil</option>${base.regionais.map(r => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}`;
    $('regional').value = tela.regional;
    $('produtos').innerHTML = base.produtos.map(p => `<button type="button" data-produto="${esc(p)}" aria-pressed="${p === tela.produto}">${esc(p)}</button>`).join('');
    $('btGeral').setAttribute('aria-pressed', String(tela.area === 'geral'));
    $('btMapa').setAttribute('aria-pressed', String(tela.area === 'mapa'));
    const y = window.scrollY;
    $('conteudo').innerHTML = tela.area === 'mapa' ? telaMapa() : telaGeral();
    window.scrollTo(0, y);
    $('rodape').textContent = `v${APP_VERSION}` + (cred && cred.matricula ? ` · entrou pelo HUB (${cred.matricula})` : '') + ` · ${fmt(base.ents.length)} linhas`;
  }

  function limparMapa() { tela.caminho = []; tela.busca = ''; tela.faixa = ''; tela.pg = 0; }

  // tocar numa entidade: na Visão geral abre o mapa dela; no mapa, desce um nível (OLT é o último)
  function abrirEntidade(e) {
    const o = L.entidade(base, Number(e), tela.produto);
    if (!o || o.g === 'OLT') return;
    if (tela.area === 'geral') {
      tela.area = 'mapa'; limparMapa();
      if (o.g === 'REGIONAL') { tela.regional = o.r; guardar('regional', o.r); }
    } else {
      if (o.g === 'REGIONAL' && !tela.regional) { tela.regional = o.r; guardar('regional', o.r); } else tela.caminho.push(o);
      tela.busca = ''; tela.faixa = ''; tela.pg = 0;
    }
    desenhar(); window.scrollTo(0, 0);
  }

  function aoTocar(ev) {
    const t = ev.target.closest('[data-tipo],[data-e],[data-trilha],#ant,#prox2,#btCsv,#btCopiar,#btPng');
    if (!t) return;
    if (t.dataset.tipo) { tela.tipo = t.dataset.tipo; desenhar(); }
    else if (t.dataset.e !== undefined) abrirEntidade(t.dataset.e);
    else if (t.dataset.trilha !== undefined) { tela.caminho = tela.caminho.slice(0, Number(t.dataset.trilha)); tela.pg = 0; tela.busca = ''; tela.faixa = ''; desenhar(); }
    else if (t.id === 'ant') { tela.pg--; desenhar(); }
    else if (t.id === 'prox2') { tela.pg++; desenhar(); }
    else if (t.id === 'btCsv') exportarCsv();
    else if (t.id === 'btCopiar') copiar();
    else if (t.id === 'btPng') png();
  }

  // ---------- tema ----------
  function aplicarTema(t) { document.documentElement.dataset.theme = t; }
  function temaInicial() {
    const s = ler('tema');
    if (s === 'light' || s === 'dark') return s;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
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

  // ---------- início ----------
  function iniciar() {
    aplicarTema(temaInicial());
    if (MODO_MAPI) { $('btHub').hidden = true; window.addEventListener('message', receberDoMapi); }
    $('conteudo').addEventListener('click', aoTocar);
    $('conteudo').addEventListener('keydown', ev => {
      if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('[data-e]')) { ev.preventDefault(); abrirEntidade(ev.target.dataset.e); }
      if (ev.key === 'Enter' && ev.target.id === 'busca') { tela.busca = ev.target.value; tela.pg = 0; desenhar(); const b = $('busca'); if (b) b.focus(); }
    });
    $('conteudo').addEventListener('change', ev => {
      if (ev.target.id === 'faixaFiltro') { tela.faixa = ev.target.value; tela.pg = 0; desenhar(); }
      if (ev.target.id === 'busca') { tela.busca = ev.target.value; tela.pg = 0; desenhar(); }
    });
    $('produtos').addEventListener('click', ev => {
      const b = ev.target.closest('[data-produto]'); if (!b) return;
      tela.produto = b.dataset.produto; guardar('produto', tela.produto); tela.pg = 0;
      tela.caminho = tela.caminho.map(o => L.entidade(base, o.e, tela.produto)).filter(Boolean);
      desenhar();
    });
    $('regional').addEventListener('change', ev => { tela.regional = ev.target.value; guardar('regional', tela.regional); limparMapa(); desenhar(); });
    $('btGeral').addEventListener('click', () => { tela.area = 'geral'; desenhar(); window.scrollTo(0, 0); });
    $('btMapa').addEventListener('click', () => { tela.area = 'mapa'; limparMapa(); desenhar(); window.scrollTo(0, 0); });
    $('btTema').addEventListener('click', () => {
      const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      aplicarTema(t); guardar('tema', t);
    });
    $('btAtualizar').addEventListener('click', () => { ultimoCarregar = Date.now(); carregar(); });
    const sel = $('selAuto');
    sel.value = String(intervaloAuto());
    sel.addEventListener('change', () => { guardar('auto', sel.value); reiniciarContagem(); });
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
