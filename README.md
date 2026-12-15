# CO Radar

**Radar CO** no celular, aberto pelo **HUB** dos apps: BDs entrantes × esperado histórico, do Brasil à OLT, por produto
(GERAL, BANDA, TV, VOZ).

- **Visão geral**: volume acumulado do Brasil (ou da regional escolhida) contra o esperado e o limite superior; evolução intra-hora em faixas
  de 30 min (individual ou acumulada); comparativo das regionais, com quantas OLTs de cada uma estão em desvio; composição por produto;
  abrangência das anomalias (% em desvio entre as entidades com baseline, por nível).
- **Mapas**: Regional → Cluster → Cidade/AT → OLT, com trilha para voltar, busca, filtro de faixa e paginação. Na OLT aparecem a massiva
  vinculada e a cobertura. A lista do recorte sai em **CSV**, **cópia** ou **PNG** da página.
- Faixas: **Desvio** (acima do limite), **Atenção** (acima do esperado), **Dentro** e **Sem baseline**. A faixa vem **pronta do MAPI**,
  calculada com as regras do CO (ajustáveis na tela do MAPI). O app não recalcula.
- Aviso de **dados atrasados** quando o último corte passa do tempo configurado no MAPI (compara com a hora do aparelho, em Brasília).
- **📲 Enviar** (WhatsApp): imagem da tela atual + resumo em texto, pela folha de compartilhar do celular.
- Tema claro ou escuro, atualização automática (1, 2, 5 ou 10 min, ou manual) e cópia **cifrada** para abrir sem rede.

## Versões

| Versão | O que mudou |
|---|---|
| 1.1.0 | Botão **📲 Enviar**: imagem da tela (Visão geral: volume, curva e comparativo regional; Mapas: a lista da página) com o resumo em texto, pela folha de compartilhar do celular (WhatsApp). Sem ela (computador, dentro do MAPI): salva a imagem e abre o WhatsApp com o resumo. A imagem leva a marca "uso interno" |
| 1.0.0 | Primeira versão, a partir do POC "Radar CO Mobile": Visão geral e Mapas; login do HUB; modo MAPI. A inspeção técnica (SQL) do POC fica só no MAPI |

## Como funciona

O MAPI lê o último corte de hoje no banco (só leitura), aplica as regras da faixa e publica o `dados.json` **compactado e cifrado** no Worker
da Cloudflare (`config.js`, pasta `radar`). O arquivo é público, mas só abre para quem tem o app no perfil do HUB. O app usa a credencial que
o HUB guardou no aparelho (IndexedDB `co-hub-acesso`) e não tem login próprio. Com 4.822 OLTs, o pacote tem ~0,5 MB e a tela abre em ~0,2 s.

No MAPI, o mesmo app abre num quadro em **modo MAPI** (`?mapi`): recebe os dados por `postMessage`, só da janela que o abriu.

## Desenvolvimento

```
npm test                                          # node --test (lógica, cripto, versão, modo MAPI)
MAPI_DIR=/caminho/do/mapi5 python3 tests/gerar_fixture.py   # recria a fixture com as funções do MAPI
```

Repositório **público**: nada de dados reais, IP, nome de máquina, matrícula ou segredo. A fixture e os testes usam dados **inventados**.
