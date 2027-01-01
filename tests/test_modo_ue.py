"""
Modo UE del proceso de solvencia (mejora FA-UE): configuracion propia,
universo de la zona euro, sectores para la web, enlaces del informe a Yahoo y
web con ?mercado=ue. Sin Internet, BD ni email.
"""
import re
from pathlib import Path

import pytest

from apoyo import config_prueba
from modulos.configuracion.logica import RAIZ, cargar_configuracion
from modulos.informe.logica import URL_FICHA_FINVIZ, enlace_ficha, url_web_tickers
from modulos.lector.logica import timeout_lote_min, url_lote
from modulos.universo import sectores, sectores_ue
from modulos.universo.logica import leer_universo

CONFIG_UE = RAIZ / "config" / "configuracion_ue.yml"
CONFIG_EEUU = RAIZ / "config" / "configuracion.yml"

UNIVERSO_UE = '''Fund Holdings as of,"Dec 02, 2026"

Ticker,Name,ISIN,Indice,Sector,Sector Yahoo,Location,Exchange,MIC,Benchmark,Asset Class,Currency
SAP.DE,SAP SE,DE0007164600,DAX,Information Technology,Technology,Germany,Xetra,XETR,^GDAXI,Equity,EUR
"SAN.MC","Banco Santander, S.A.",ES0113900J37,IBEX35,Financials,Financial Services,Spain,BME,XMAD,^IBEX,Equity,EUR
ML.PA,Michelin,FR001400AJ45,CAC40,Consumer Discretionary,,France,Euronext Paris,XPAR,^FCHI,Equity,EUR
ENEL.MI,Enel SpA,IT0003128367,FTSEMIB,Utilities,Utilities,Italy,Borsa Italiana,XMIL,FTSEMIB.MI,Equity,EUR
'''


def _sectores_logica_js() -> list[tuple[str, str]]:
    """(codigo, nombre) de SECTORES_FINVIZ en docs/logica.js (la web es la referencia)."""
    texto = (RAIZ / "docs" / "logica.js").read_text(encoding="utf-8")
    bloque = texto[texto.index("const SECTORES_FINVIZ"):texto.index("];", texto.index("const SECTORES_FINVIZ"))]
    return re.findall(r'codigo: "(\w+)",\s*nombre: "([^"]+)"', bloque)


def test_configuracion_ue_separa_todo_de_eeuu():
    ue = cargar_configuracion(str(CONFIG_UE), con_secretos=False)
    eeuu = cargar_configuracion(str(CONFIG_EEUU), con_secretos=False)
    assert ue.get("email.mercado") == "UE" and eeuu.get("email.mercado") == "EEUU"
    assert ue.get("bd.database") == eeuu.get("bd.database") == "finvizanalysis"
    assert ue.get("bd.tabla") == "solvencia_ue" and eeuu.get("bd.tabla") == "solvencia"
    assert ue.get("rutas.prefijo_log") == "finvizanalysis_ue" and eeuu.get("rutas.prefijo_log") == "finvizanalysis"
    for clave in ("dir_base", "dir_ejecuciones", "dir_informes", "dir_logs", "universo_csv"):
        assert ue.ruta(clave) != eeuu.ruta(clave), clave
    assert ue.ruta("universo_csv").name == "indices_ue.csv"
    assert ue.get("web.url").endswith("/?mercado=ue")
    assert ue.get("web.url").split("?")[0] == eeuu.get("web.url")
    assert ue.get("rutas.dir_secretos") == eeuu.get("rutas.dir_secretos")
    # Mismo umbral; maximo sin Short Float (26,31 - 1,30)
    assert ue.get("analisis.umbral_puntos") == eeuu.get("analisis.umbral_puntos") == 16
    assert ue.get("analisis.puntos_maximos") == pytest.approx(eeuu.get("analisis.puntos_maximos") - 1.30)
    # 3 peticiones por empresa (PETICIONES_FICHA_YAHOO de docs/yahoo_ue.js) y tope de 3 h
    assert ue.get("lectura.proxy_peticiones_max_por_ticker") == 3
    js = (RAIZ / "docs" / "yahoo_ue.js").read_text(encoding="utf-8")
    assert "const PETICIONES_FICHA_YAHOO = 3;" in js
    assert ue.get("ciclo.dias") == 7 and ue.get("ciclo.duracion_max_horas") == 4.5
    assert timeout_lote_min(100, ue.get("lectura")) == pytest.approx(2 * 301 / 18)
    assert "{ticker}" in ue.get("email.url_ficha") and ue.get("email.fuente_ficha") == "Yahoo"
    assert eeuu.get("email.url_ficha") == URL_FICHA_FINVIZ


def test_las_claves_de_la_ue_son_las_de_eeuu():
    """Mismo esquema: la UE no inventa claves que el codigo no lea (ni le faltan)."""
    def claves(d, prefijo=""):
        return {prefijo + k for k, v in d.items()} | {c for k, v in d.items() if isinstance(v, dict)
                                                       for c in claves(v, prefijo + k + ".")}
    ue = cargar_configuracion(str(CONFIG_UE), con_secretos=False).datos
    eeuu = cargar_configuracion(str(CONFIG_EEUU), con_secretos=False).datos
    assert claves(ue) == claves(eeuu)


def test_universo_ue_con_el_lector_de_siempre(tmp_path):
    ruta = tmp_path / "indices_ue.csv"
    ruta.write_text(UNIVERSO_UE, encoding="utf-8")
    tickers, alias = leer_universo(ruta)
    assert tickers == ["SAP.DE", "SAN.MC", "ML.PA", "ENEL.MI"] and alias == {}


def test_tickers_que_empiezan_por_digito_solo_con_sufijo_de_bolsa(tmp_path):
    ruta = tmp_path / "indices_ue.csv"
    ruta.write_text("Ticker,Name,Asset Class\n" + "".join(
        f"{t},X,Equity\n" for t in ("1U1.DE", "74SW.PA", "NDA-FI.HE", "2299955D", "BRK B")), encoding="utf-8")
    assert leer_universo(ruta)[0] == ["1U1.DE", "74SW.PA", "NDA-FI.HE", "BRK-B"]


def test_sectores_ue_codigos_de_la_web(tmp_path):
    assert list(sectores.SECTORES_FINVIZ.items()) == _sectores_logica_js()
    assert sectores.codigo_sector("Financial Services") == "financial"
    assert sectores.codigo_sector(" Consumer  Cyclical ") == "consumercyclical"
    assert sectores.codigo_sector("") is None
    ruta = tmp_path / "indices_ue.csv"
    ruta.write_text(UNIVERSO_UE, encoding="utf-8")
    mapa, avisos = sectores.sectores(ruta)
    assert mapa == {"SAP.DE": "technology", "SAN.MC": "financial", "ENEL.MI": "utilities"}
    assert len(avisos) == 1 and avisos[0].startswith("ML.PA")   # no se usa su GICS: la web tampoco lo tiene
    assert sectores.leer_sectores(ruta) == mapa
    salida = tmp_path / "sectores_ue.csv"
    sectores_ue.escribir(mapa, salida)
    assert salida.read_text(encoding="utf-8") == (
        "TICKER|SECTOR\nENEL.MI|utilities\nSAN.MC|financial\nSAP.DE|technology\n")


def test_docs_sectores_ue_al_dia_con_el_universo(tmp_path):
    """docs/sectores_ue.csv es el que sale del universo UE (si esta copiado: va fuera de git)."""
    config = cargar_configuracion(str(CONFIG_UE), con_secretos=False)
    universo = config.ruta("universo_csv")
    if not universo.exists():
        pytest.skip(f"{universo} no esta copiado (fuera de git)")
    salida = tmp_path / "sectores_ue.csv"
    sectores_ue.escribir(sectores.sectores(universo)[0], salida)
    assert salida.read_text(encoding="utf-8") == (RAIZ / "docs" / "sectores_ue.csv").read_text(encoding="utf-8")


def test_urls_de_la_web_con_mercado():
    base = "https://ejemplo.invalid/finviz_analysis/?mercado=ue"
    assert url_lote(base, ["SAP.DE", "ITX.MC"]) == base + "&sin_cache=1&tickers=SAP.DE,ITX.MC"
    assert url_web_tickers(base, "SAP.DE") == base + "&tickers=SAP.DE"
    assert url_web_tickers("https://ejemplo.invalid/", "BRK-B") == "https://ejemplo.invalid/?tickers=BRK-B"


def test_enlace_de_ficha_por_mercado():
    assert enlace_ficha("AAPL").url == "https://finviz.com/stock?t=AAPL&p=w"
    ue = cargar_configuracion(str(CONFIG_UE), con_secretos=False).get("email.url_ficha")
    assert enlace_ficha("SAP.DE", ue).url == "https://finance.yahoo.com/quote/SAP.DE/"


def test_informe_ue_nombra_su_fuente_y_enlaza_a_yahoo(tmp_path):
    import principal
    from modulos.bd.logica import RepositorioMemoria
    from modulos.ejecucion.logica import Estado, Lote
    from modulos.informe.logica import adjunto_html, asunto, cuerpo_html, cuerpo_texto
    config = config_prueba(tmp_path, email__mercado="UE", email__fuente_ficha="Yahoo",
                           email__url_ficha="https://finance.yahoo.com/quote/{ticker}/",
                           web__url="https://ejemplo.invalid/finviz_analysis/?mercado=ue")
    for nombre in ("dir_ejecuciones", "dir_informes", "dir_logs"):
        config.ruta(nombre).mkdir(parents=True, exist_ok=True)
    repo = RepositorioMemoria([("2026-12-12", "SAP.DE", 20, 180.0), ("2026-12-19", "SAP.DE", 22, 185.0),
                               ("2026-12-12", "ITX.MC", 18, 50.0), ("2026-12-19", "ITX.MC", 17, 49.0)])
    lotes = [Lote(1, 0, "2026-12-19T12:00:00", "2026-12-19T12:20:00", 3, 2, True, False)]
    estado = Estado("2026-12-19", "2026-12-19T12:00:00", "2026-12-19T15:00:00", n_universo=3,
                    pedidos=["SAP.DE", "ITX.MC", "ML.PA"], lotes=lotes, terminada=True)
    r = principal.construir_resumen(config, repo, estado, ["SAP.DE", "ITX.MC", "ML.PA"], {},
                                    {"SAP.DE": "technology", "ITX.MC": "consumercyclical"},
                                    {"SAP.DE": "SAP SE", "ITX.MC": "Industria de Diseño Textil, S.A."})
    assert asunto(r).startswith("SOLVENCIA - UE - Puntos 2 empresas")
    assert "    ITX.MC | Consumer Cyclical | Industria de Diseño Textil, S.A. | 18,00 | 17,00" in cuerpo_texto(r)
    assert "no tienen ficha en Yahoo" in cuerpo_texto(r)
    assert "https://finance.yahoo.com/quote/SAP.DE/" in cuerpo_html(r)
    assert "finviz.com" not in cuerpo_html(r)
    assert 'href="https://ejemplo.invalid/finviz_analysis/?mercado=ue&amp;tickers=SAP.DE"' in adjunto_html(r)
