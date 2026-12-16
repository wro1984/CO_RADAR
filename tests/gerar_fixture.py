"""Gera tests/fixtures/pacote.json com as funções do PRÓPRIO MAPI (radar_app.py), com dados INVENTADOS.

    MAPI_DIR=/caminho/do/mapi5 python tests/gerar_fixture.py

Pessoa de teste: A0001 / lago-vento-pedra (a mesma do pacote de exemplo do HUB). Regionais, clusters, ATs, OLTs e números são inventados;
as cidades são de verdade só para o mapa achar a posição (tabela do IBGE). "BOM JESUS" existe em vários estados: o cluster (com CAXIAS DO
SUL) decide que é a do RS. As ATs "SP-AT…" não têm posição (aparecem só na lista).
O snapshot passa pelas mesmas funções da publicação: validar -> montar_conteudo (regras padrão) -> montar_pacote.
"""
import base64
import json
import os
import random
import sys
from datetime import date, datetime

sys.path.insert(0, os.environ["MAPI_DIR"])
import hub  # noqa: E402
import radar_app  # noqa: E402

MAT, CHAVE = "A0001", "lago-vento-pedra"
DIA = date(2026, 12, 8)
CORTE = datetime(2026, 12, 8, 14, 10)
rnd = random.Random(42)
C, A = "CIDADE", "AT"
REGIONAIS = {
    "SUL": [[(C, "CURITIBA"), (C, "LONDRINA")], [(C, "CAXIAS DO SUL"), (C, "BOM JESUS")]],
    "LESTE": [[(C, "VITORIA"), (C, "SERRA")], [(C, "NITEROI")]],
    "SP CAPITAL": [[(A, "SP-AT1"), (A, "SP-AT2")], [(C, "SAO PAULO")]],
    "SP INTERIOR": [[(C, "CAMPINAS")], [(C, "RIBEIRAO PRETO"), (C, "BAURU")]],
    "MINAS": [[(C, "BELO HORIZONTE"), (C, "CONTAGEM")], [(C, "UBERLANDIA")]],
    "NORDESTE": [[(C, "RECIFE"), (C, "OLINDA")], [(C, "SALVADOR")]],
    "NORTE": [[(C, "MANAUS")], [(C, "BELEM")]],
    "CENTRO-OESTE": [[(C, "BRASILIA")], [(C, "GOIANIA"), (C, "CUIABA")]],
}
SLOTS = [(h * 60 + m, min(h * 60 + m + 30, 14 * 60 + 10)) for h in range(15) for m in (0, 30) if h * 60 + m < 14 * 60 + 10]


def ts(minutos):
    return datetime(DIA.year, DIA.month, DIA.day, minutos // 60, minutos % 60)


def linha(g, ident, r, cl, tl, loc, olt, prod, tipo, ini, fim, n, media, sigma, dias=8, massiva=None):
    lim = None if media is None else media + 2 * sigma
    faixa = "SEM_BASELINE" if media is None else "DESVIO" if n > lim else "ATENCAO" if n > media else "NORMAL"
    return {"data_referencia": DIA, "horario_corte": CORTE, "granularidade": g, "chave_entidade": f"{g}|{ident}", "id_entidade": ident,
            "regional": r, "cluster": cl, "tipo_localidade": tl, "localidade": loc, "olt": olt, "produto": prod, "tipo_indicador": tipo,
            "faixa_inicio": ts(ini), "faixa_fim": ts(fim), "faixa_completa": fim - ini == 30, "ultimo_corte": ts(fim) == CORTE, "entrantes": n,
            "media_historica": media, "desvio_padrao": sigma, "tolerancia": None, "esperado": media, "limite_superior": lim,
            "delta_esperado": None if media is None else n - media, "pct_esperado": None, "delta_limite": None, "pct_limite": None,
            "faixa_desvio": faixa, "dias_baseline": None if media is None else dias, "dias_apos_iqr": None if media is None else dias - 1,
            "bds_com_massiva": massiva, "bds_sem_massiva": None if massiva is None else n - massiva, "bds_vinculo_desconhecido": 0,
            "existe_massiva_vinculada": None if massiva is None else massiva > 0, "pct_cobertura_massiva": None if not n or massiva is None
            else round(100 * massiva / n, 2), "versao_regra": "FIXTURE_INVENTADA"}
DESVIO = {"SUL", "SU-CL1", "CURITIBA", "OLT-SU1103", "NORTE", "NO-CL1", "MANAUS", "OLT-NO1102", "SC-CL2", "SAO PAULO", "OLT-SC2101"}
SIGLA = {"SUL": "SU", "LESTE": "LE", "SP CAPITAL": "SC", "SP INTERIOR": "SI", "MINAS": "MG", "NORDESTE": "NE", "NORTE": "NO", "CENTRO-OESTE": "CO"}


def montar():
    out = []
    ent = [("NACIONAL", "NACIONAL", None, None, None, None, None, 6.0)]
    for r, clusters in REGIONAIS.items():
        ent.append(("REGIONAL", r, r, None, None, None, None, 2.0))
        for ci, locs in enumerate(clusters, 1):
            cl = f"{SIGLA[r]}-CL{ci}"
            ent.append(("CLUSTER", cl, r, cl, None, None, None, 1.0))
            for li, (tl, loc) in enumerate(locs, 1):
                ent.append((tl, loc, r, cl, tl, loc, None, 0.6))
                for k in range(1, 4):
                    olt = f"OLT-{SIGLA[r]}{ci}{li}{k:02d}"
                    ent.append(("OLT", olt, r, cl, tl, loc, olt, 0.15))
    for prod, fp in (("GERAL", 1.0), ("BANDA", 0.6), ("TV", 0.25), ("VOZ", 0.15)):
        for g, ident, r, cl, tl, loc, olt, escala in ent:
            curva = g in ("NACIONAL", "REGIONAL")
            soma = [0, 0]
            for ini, fim in SLOTS:
                peso = 0.2 if ini < 6 * 60 else 1.0
                n = int(rnd.uniform(20, 60) * escala * fp * peso * (fim - ini) / 30)
                m = round(n * rnd.uniform(0.7, 1.25), 2)
                soma = [soma[0] + n, soma[1] + m]
                ultimo = fim == SLOTS[-1][1]
                if not curva and not ultimo:
                    continue
                for tipo in ("FAIXA", "ACUMULADO"):
                    if not curva and tipo == "FAIXA":
                        continue
                    nn, mm = (n, m) if tipo == "FAIXA" else (soma[0], round(soma[1], 2))
                    if ident in DESVIO and tipo == "ACUMULADO":
                        nn = int(mm * (1.8 if g == "OLT" else 1.3)) + 5          # desvio forte inventado (OLT, cidade, cluster, regional)
                    sem_base = ident == "OLT-LE2102"                               # uma OLT sem histórico
                    sigma = round(max(1.0, mm * 0.08), 2)
                    out.append(linha(g, ident, r, cl, tl, loc, olt, prod, tipo, ini, fim, nn, None if sem_base else mm,
                                     None if sem_base else sigma, massiva=rnd.randint(0, 3) if g == "OLT" else None))
    return out


linhas = radar_app.validar(montar())
conteudo = json.loads(json.dumps(radar_app.montar_conteudo(linhas, radar_app.regras_padrao(), CORTE), default=str))
salt = os.urandom(16)
pessoa = {"matricula": MAT, "salt": salt, "chave": hub.chave_do_codigo(CHAVE, salt), "push_secret": None}
pacote = radar_app.montar_pacote(conteudo, [pessoa])
saida = {"hub": {"matricula": MAT, "chave": CHAVE, "salt": base64.b64encode(salt).decode(), "iter": hub.ITERACOES},
         "pacote": pacote, "esperado": conteudo}
destino = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "pacote.json")
with open(destino, "w", encoding="utf-8") as f:
    json.dump(saida, f, ensure_ascii=False, indent=1)
print("gravado:", destino, f"({len(json.dumps(pacote)) // 1024} KB cifrado, {len(linhas)} linhas)")
