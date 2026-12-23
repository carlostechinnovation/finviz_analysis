"""
Prueba de humo CON RED. Es la unica que sale a Internet y esta ACTIVA por
defecto: si la fuente de datos falla, pytest tiene que fallar. Para
desactivarla (p. ej. sin conexion): FINVIZ_TEST_RED=0. Para probar una web
local antes de publicarla: FINVIZ_TEST_RED_URL=http://localhost:8000/.

Comprobaciones con los tickers de lectura.tickers_comprobacion de EE. UU. y,
las dos primeras, tambien con los de la UE (config/configuracion_ue.yml):
  - el proxy propio (proxy/, Cloudflare Worker) devuelve la ficha de Finviz
    (en la UE, las estadisticas clave de Yahoo);
  - la web, abierta como la abre el proceso semanal, da puntos, precio y
    dilucion de todos, con todas las fichas y todas las peticiones a SEC
    EDGAR (en la UE, a Yahoo) servidas por el proxy propio (la dilucion es obligatoria: falla si
    queda "sin_datos", porque los tickers de comprobacion siempre la tienen);
  - el respaldo por r.jina.ai (?sin_proxy_propio) tambien. Falla mientras
    r.jina.ai bloquee finviz.com (p. ej. el 22-dic-2026): la web seguiria
    funcionando con el proxy propio, pero sin respaldo.
"""
import os
import re
import urllib.request
from pathlib import Path
from urllib.parse import quote

import pytest

from modulos.configuracion.logica import cargar_configuracion
from modulos.lector.logica import crear_lector, timeout_lote_min, url_lote

pytestmark = pytest.mark.skipif(os.environ.get("FINVIZ_TEST_RED") == "0",
                                reason="prueba con red desactivada (FINVIZ_TEST_RED=0)")

RAIZ = Path(__file__).resolve().parent.parent


def url_proxy_propio() -> str:
    """URL_PROXY_PROPIO de docs/logica.js: una sola fuente para la web y la prueba."""
    m = re.search(r'const URL_PROXY_PROPIO = "([^"]+)";', (RAIZ / "docs" / "logica.js").read_text(encoding="utf-8"))
    assert m, "docs/logica.js no define URL_PROXY_PROPIO"
    return m.group(1)


@pytest.fixture(scope="module")
def config():
    return cargar_configuracion(con_secretos=False)


@pytest.fixture(scope="module")
def config_ue():
    return cargar_configuracion(RAIZ / "config" / "configuracion_ue.yml", con_secretos=False)


@pytest.fixture(scope="module")
def web(config):
    return os.environ.get("FINVIZ_TEST_RED_URL") or config.exigir("web.url")


def _leer(config, url):
    tickers = list(config.get("lectura.tickers_comprobacion"))
    lectura = crear_lector(config).leer(url_lote(url, tickers),
                                        timeout_lote_min(len(tickers), config.get("lectura")))
    return tickers, lectura


def _exigir_completa(tickers, lectura):
    detalle = {t: (p.puntos, p.precio, p.dilucion, p.motivo) for t, p in lectura.puntuaciones.items()}
    log = lectura.log_pagina[-3000:]
    assert lectura.terminada, f"La pagina no termino a tiempo. {detalle}\n{log}"
    assert not lectura.bloqueo_proxy, f"r.jina.ai bloqueo un dominio.\n{log}"
    validas = {p.ticker for p in lectura.validas() if p.precio is not None}
    assert validas == set(tickers), f"Sin datos completos: {detalle}\n{log}"


def test_proxy_propio_da_la_ficha(config):
    for ticker in config.get("lectura.tickers_comprobacion"):
        peticion = urllib.request.Request(url_proxy_propio() + "?t=" + ticker,
                                          headers={"User-Agent": "finviz_analysis-test_red/1.0"})
        with urllib.request.urlopen(peticion, timeout=60) as r:
            cuerpo = r.read().decode("utf-8")
            assert r.status == 200 and r.headers.get("Access-Control-Allow-Origin") == "*"
        assert "Market Cap**" in cuerpo and "f=sec_" in cuerpo, cuerpo[:500]


def test_web_con_el_proxy_propio(config, web):
    tickers, lectura = _leer(config, web)
    _exigir_completa(tickers, lectura)
    for t in tickers:
        assert f"[{t}] [OK]" in lectura.log_pagina and "(proxy propio)" in lectura.log_pagina, \
            f"{t} no llego por el proxy propio:\n{lectura.log_pagina[-3000:]}"
    assert "se pide a r.jina.ai" not in lectura.log_pagina, lectura.log_pagina[-3000:]
    sin_dilucion = {t: (p.dilucion, p.motivo) for t, p in lectura.puntuaciones.items()
                    if p.dilucion not in ("ok", "alerta")}
    assert not sin_dilucion, f"Sin dilucion de SEC EDGAR: {sin_dilucion}\n{lectura.log_pagina[-3000:]}"


def test_proxy_propio_da_las_estadisticas_de_yahoo(config_ue):
    for ticker in config_ue.get("lectura.tickers_comprobacion"):
        objetivo = f"https://finance.yahoo.com/quote/{ticker}/key-statistics/"
        peticion = urllib.request.Request(url_proxy_propio() + "?yahoo=" + quote(objetivo, safe=""),
                                          headers={"User-Agent": "finviz_analysis-test_red/1.0"})
        with urllib.request.urlopen(peticion, timeout=60) as r:
            cuerpo = r.read().decode("utf-8")
            assert r.status == 200 and r.headers.get("Access-Control-Allow-Origin") == "*"
        assert cuerpo.startswith("Valuation Measures") and "| Market Cap |" in cuerpo, cuerpo[:500]


def test_web_ue_con_el_proxy_propio(config_ue):
    local = os.environ.get("FINVIZ_TEST_RED_URL")
    web_ue = local.rstrip("/") + "/?mercado=ue" if local else config_ue.exigir("web.url")
    tickers, lectura = _leer(config_ue, web_ue)
    _exigir_completa(tickers, lectura)
    assert "se pide a r.jina.ai" not in lectura.log_pagina, lectura.log_pagina[-3000:]
    assert {p.dilucion for p in lectura.puntuaciones.values()} <= {"ok", "alerta"}, lectura.log_pagina[-3000:]


def test_respaldo_por_jina(config, web):
    tickers, lectura = _leer(config, web + ("&" if "?" in web else "?") + "sin_proxy_propio=1")
    _exigir_completa(tickers, lectura)
