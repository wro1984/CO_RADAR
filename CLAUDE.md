# CO Radar — guia para agentes e mantenedores

- **Repositório público**: nunca coloque dados reais, IP, nome de máquina, matrícula, segredo ou URL com assinatura. Fixture e testes usam dados inventados.
- **Versão única**: `APP_VERSION` (`app.js`), `VERSAO` (`cripto.js`), `VERSION` (`sw.js`) e os `?v=` do `index.html` andam juntos (o `tests/versao.test.js` confere). Mudou arquivo servido, suba a versão para o service worker trocar o cache (`co-radar-v<versão>`).
- **Cripto**: AES-GCM + PBKDF2 do HUB (600 mil), conteúdo em gzip (`z:1`). Não reduza a força sem decisão do TI/Segurança. O app só **lê** a credencial do HUB (`co-hub-acesso`), nunca grava nela.
- **Modo MAPI** (`?mapi`): manda `co-radar:pronto` ao pai e só aceita `co-radar:dados` de `window.parent`. Nunca aceite mensagem de outra origem/janela.
- **CSP** em `index.html`: `connect-src` só o Worker de `config.js`; `img-src` aceita só `server.arcgisonline.com` (nomes das cidades no fundo do mapa); sem script inline. Endereço novo = mudar os dois.
- **Desenho** = modelo "Radar CO Mobile V15 · Consolidação" (conceito h): `estilo.css` traz o CSS dele (só o conceito aprovado) e, no fim, os ajustes do app. Mudou o modelo? Troque a parte de cima e confira no navegador (celular, computador, claro e escuro). O **mapa** é o do app Dependência de Campo (Leaflet, `mapa-base.js`, `municipios.js`, trava no celular).
- **Posição no mapa** (`radar.js`, `posicoes`): o snapshot não tem coordenada; a cidade vem da tabela do IBGE pelo nome. Nunca invente posição: o que não achar fica só na lista (e o mapa avisa).
- **Formato** (`v:1`) vem do MAPI (`radar_app.py`, `CONTEUDO_V`): mudou lá, muda `radar.js` e a fixture (`tests/gerar_fixture.py`) juntos.
- **A faixa é do MAPI** (regras do CO, ajustáveis lá): o app **não recalcula** faixa nem limite. Lógica pura em `radar.js` (`RDLogica`: recortes, OLTs em desvio, posição no mapa), testada em `tests/radar.test.js`; `app.js` só desenha.
- **Inspeção técnica (SQL) do POC fica só no MAPI** (decisão de 15/12/2026): nada de SQL, demo ou importar JSON no app (o teste confere).
- No aparelho fica só o `dados.json` **cifrado** e as escolhas da tela (regional, produto, tema, intervalo). `setInterval` para quando `document.hidden`.
- **Nunca contorne política de segurança** (regra do MAPI).
- Testes: `npm test`.
