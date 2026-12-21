# CO Radar

**Radar CO** no celular, aberto pelo **HUB** dos apps: BDs entrantes × esperado histórico, do Brasil à OLT, por produto
(GERAL, BANDA, TV, VOZ).

Desenho: o modelo aprovado **"Radar CO Mobile V15 · Consolidação"** (topo roxo, filtros no cartão, seções, navegação embaixo; claro ou
escuro; duas colunas em tela larga). O mapa segue o do app **Dependência de Campo** (Leaflet, contorno próprio dos estados, trava no celular).

- **Visão geral**: volume acumulado do Brasil (ou da regional escolhida) contra o esperado e o limite superior (régua "Faixa" ou "Cards");
  evolução do dia (acumulada ou em faixas de 30 min) com a régua para explorar os cortes; comparativo das regionais (Volume, Δ % ou OLTs),
  com quantas OLTs de cada uma estão em desvio; composição por produto; abrangência das anomalias (Consolidado ou Cards).
- **Mapa**: Regional → Cluster → Cidade/AT → OLT. Cada círculo é uma entidade na cor da sua faixa, do tamanho dos entrantes; tocar abre os
  números e o botão **Abrir**. Filtro por faixa (Desvio, Atenção, Dentro, Sem baseline), trilha para voltar e "Ver tudo". Na OLT: busca,
  tabela Essencial ou Completa, massiva e cobertura, paginação de 25. A tela inteira sai pelo botão **Enviar**.
- **Posição no mapa**: o snapshot não traz coordenada. Desde a 2.5.0 o MAPI manda, no bloco `geo`, a coordenada de cada cluster/cidade/AT que achou no
  cadastro corporativo (o da Dependência de Campo); vale primeiro. Para o resto, a cidade é achada pelo nome na tabela do IBGE (`municipios.js`, a mesma do app
  Dependência de Campo); nome que existe em mais de um estado decide pelo estado das outras cidades do cluster (depois, da regional) ou pela
  distância; "CIDADE - UF" usa o estado do nome. Cluster e regional ficam no centro das suas cidades. O que não tem posição (ATs, por exemplo)
  aparece só na lista, e o mapa avisa. A OLT fica na cidade dela.
- Faixas: **Desvio** (acima do limite), **Atenção** (acima do esperado), **Dentro** e **Sem baseline**. A faixa vem **pronta do MAPI**,
  calculada com as regras do CO (ajustáveis na tela do MAPI). O app não recalcula.
- Aviso de **dados atrasados** quando o último corte passa do tempo configurado no MAPI (compara com a hora do aparelho, em Brasília).
- **Enviar** (botão verde no topo, WhatsApp): imagem da tela atual + resumo em texto, pela folha de compartilhar do celular.
- Tema claro ou escuro, **premissas** (ⓘ, com as regras em vigor), atualização automática (1, 2, 5 ou 10 min, ou manual, no ⓘ) e cópia
  **cifrada** para abrir sem rede. Sem internet, o mapa funciona; só os nomes das cidades no fundo (Esri) não aparecem.

## Versões

| Versão | O que mudou |
|---|---|
| 2.5.1 | **Mapa**: círculos no mesmo ponto (as ATs da capital têm a coordenada da cidade) abrem num anel pequeno, para dar para tocar em cada um |
| 2.5.0 | **Mapa**: usa a coordenada que o MAPI manda no bloco `geo` (cadastro corporativo da Dependência de Campo: cluster, cidade e AT) antes de procurar o nome no IBGE; resolve SP Capital e SP Interior, onde as ATs têm nome de bairro |
| 2.4.1 | **Mapa**: quando nenhum item do recorte tem posição (ex.: clusters de SP cujas cidades vieram como N/A na base), o mapa diz isso em vez de ficar vazio, e enquadra a regional |
| 2.4.0 | **Enviar**: o resumo em texto segue o recorte da tela (Brasil, regional, cluster, cidade/AT, com os itens em desvio do nível de baixo) e fica **copiado** (o WhatsApp às vezes descarta o texto que vai com a imagem: é só colar). **Mapa**: a lista completa do que ficou sem posição (abre e fecha). Regionais que o MAPI esconde (ex.: N/A) saem do filtro, do comparativo e do mapa; o total do Brasil continua o do banco |
| 2.3.0 | **Enviar** segue o modo da tabela na tela: com **Completa** marcada (Comparativo ou Mapa), a imagem leva todas as colunas (Esperado, Limite, Δ esperado e Δ limite com os BDs); com Essencial, como antes. O título da tabela na imagem diz o modo |
| 2.2.0 | **Comparativo** só de regionais (Essencial: Recorte, BDs, Esperado, OLTs*, Cluster*, Faixa; Completa com Cluster* também); no **Mapa**, a tabela ganha **Cluster*** nas regionais e **Cidade/AT*** nos clusters (quantos estão em desvio embaixo de cada linha), e sai a coluna "onde fica"; o **Enviar** da página Mapa leva **o mapa + a tabela**; topo pronto para mostrar o **último BD da base** quando o MAPI mandar `ultimo_bd` |
| 2.1.0 | Evolução do dia abre em **30 min**; régua do volume no **escuro** igual à do claro; **Comparativo** com **Regionais / Clusters** e **Essencial / Completa** (Essencial = BDs, Δ esperado, OLTs e faixa), tocar numa regional **filtra sem sair da tela** e o botão **Ver no mapa** abre o Mapa no recorte; no Mapa, aprofundar **não rola mais para o topo**, Essencial/Completa em todos os níveis e a Completa mostra **onde fica** cada linha (regional, cluster, cidade/AT); **dica animada no primeiro uso**; saíram os botões **Imagem PNG / Copiar / CSV** das tabelas e o **Atualizar** do topo (o app se atualiza sozinho) |
| 2.0.0 | Visual novo no modelo **V15 · Consolidação** (topo roxo, cartões, régua do volume, evolução do dia com régua de cortes, tabelas com PNG/cópia/CSV, abrangência Consolidado/Cards, premissas). **Mapa de verdade** (Leaflet, como o da Dependência de Campo): círculos por faixa, cidades posicionadas pela tabela do IBGE, popup com "Abrir", filtro por faixa, trava no celular. A fixture passou a ter 8 regionais com cidades reais (números inventados) |
| 1.1.0 | Botão **📲 Enviar**: imagem da tela (Visão geral: volume, curva e comparativo regional; Mapas: a lista da página) com o resumo em texto, pela folha de compartilhar do celular (WhatsApp). Sem ela (computador, dentro do MAPI): salva a imagem e abre o WhatsApp com o resumo. A imagem leva a marca "uso interno" |
| 1.0.0 | Primeira versão, a partir do POC "Radar CO Mobile": Visão geral e Mapas; login do HUB; modo MAPI. A inspeção técnica (SQL) do POC fica só no MAPI |

## Como funciona

O MAPI lê o último corte de hoje no banco (só leitura), aplica as regras da faixa e publica o `dados.json` **compactado e cifrado** no Worker
da Cloudflare (`config.js`, pasta `radar`). O arquivo é público, mas só abre para quem tem o app no perfil do HUB. O app usa a credencial que
o HUB guardou no aparelho (IndexedDB `co-hub-acesso`) e não tem login próprio. Com 4.822 OLTs, o pacote tem ~0,5 MB e a tela abre em ~0,2 s.

No MAPI, o mesmo app abre num quadro em **modo MAPI** (`?mapi`): recebe os dados por `postMessage`, só da janela que o abriu.

## Desenvolvimento

```
npm test                                          # node --test (lógica, posição no mapa, cripto, versão, modo MAPI, Enviar)
MAPI_DIR=/caminho/do/mapi5 python3 tests/gerar_fixture.py   # recria a fixture com as funções do MAPI
```

Repositório **público**: nada de dados reais, IP, nome de máquina, matrícula ou segredo. A fixture e os testes usam dados **inventados**
(as cidades são de verdade só para o mapa achar a posição; regionais, clusters, ATs, OLTs e números são inventados).

Arquivos de terceiros: `leaflet.js`/`leaflet.css` (Leaflet 1.9.4, BSD-2), `mapa-base.js` (contornos dos estados, IBGE, e países vizinhos,
domínio público) e `municipios.js` (posição dos municípios, IBGE via kelvins/municipios-brasileiros, MIT) — os mesmos do app Dependência
de Campo. `estilo.css` começa com o CSS do modelo V15 (só o conceito aprovado) e termina com os ajustes do app.
