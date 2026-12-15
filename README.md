# CO Radar

**Radar CO** no celular, aberto pelo **HUB** dos apps: BDs entrantes × esperado histórico, do Brasil à OLT, por produto
(GERAL, BANDA, TV, VOZ).

> Em construção. O MAPI já tem a parte dele (`RADAR_APP.md` no repositório do MAPI). O app chega por pull request.

## Como funciona

O MAPI lê o último corte de hoje no banco (só leitura), aplica as regras da faixa (normal, atenção, desvio, sem baseline) e publica o
`dados.json` **compactado e cifrado** no Worker da Cloudflare (pasta `radar`). O arquivo é público, mas só abre para quem tem o app no
perfil do HUB: o app usa a credencial que o HUB guardou no aparelho e não tem login próprio. No MAPI, o mesmo app abre num quadro em
**modo MAPI** (`?mapi`) e recebe os dados por `postMessage`, só da janela que o abriu.

Repositório **público**: nada de dados reais, IP, nome de máquina, matrícula ou segredo. Testes e exemplos usam dados inventados.
