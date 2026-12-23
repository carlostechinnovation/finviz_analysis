"""
Prueba de humo CON RED: abre la web publicada (web.url) con los tickers de
lectura.tickers_comprobacion y exige que todos tengan ficha, precio y dilucion
resuelta. Es la unica prueba que sale a Internet, y esta ACTIVA por defecto: si
la fuente de datos falla (Finviz, la SEC o r.jina.ai), pytest tiene que fallar.
Para desactivarla (p. ej. sin conexion): FINVIZ_TEST_RED=0.

Dos caminos:
  - el del proceso semanal (configuracion.yml): fichas de Finviz pedidas
    directamente por Chromium con ventana, la SEC por r.jina.ai;
  - el de una persona en su navegador: todo por r.jina.ai. Falla mientras
    r.jina.ai bloquee finviz.com (p. ej. el 22-dic-2026), y es lo que debe
    hacer: la web publicada no funciona en ese rato.

Tarda de 1 a 2 minutos por camino (cupo de 18 peticiones/minuto de la pagina).
"""
import os

import pytest

from modulos.configuracion.logica import cargar_configuracion
from modulos.lector.logica import LectorPlaywright, crear_lector, timeout_lote_min, url_lote

pytestmark = pytest.mark.skipif(os.environ.get("FINVIZ_TEST_RED") == "0",
                                reason="prueba con red desactivada (FINVIZ_TEST_RED=0)")


@pytest.fixture(scope="module")
def config():
    return cargar_configuracion(con_secretos=False)


def _leer(config, lector):
    tickers = list(config.get("lectura.tickers_comprobacion"))
    lectura = lector.leer(url_lote(config.exigir("web.url"), tickers),
                          timeout_lote_min(len(tickers), config.get("lectura")))
    return tickers, lectura


def _exigir_completa(tickers, lectura):
    detalle = {t: (p.puntos, p.precio, p.dilucion, p.motivo) for t, p in lectura.puntuaciones.items()}
    assert lectura.terminada, f"La pagina no termino a tiempo. {detalle}\n{lectura.log_pagina[-3000:]}"
    assert not lectura.bloqueo_proxy, f"r.jina.ai bloqueo un dominio.\n{lectura.log_pagina[-3000:]}"
    validas = {p.ticker for p in lectura.validas() if p.precio is not None}
    assert validas == set(tickers), f"Sin datos completos: {detalle}\n{lectura.log_pagina[-3000:]}"


def test_camino_del_proceso_semanal(config):
    """Finviz directo (Chromium con ventana) + SEC por r.jina.ai: lo que hace la tarea programada."""
    assert config.get("lectura.finviz_directo") and config.get("lectura.navegador_visible")
    tickers, lectura = _leer(config, crear_lector(config))
    recuento = lectura.finviz_directo
    assert recuento is not None
    assert recuento.directas >= len(tickers) and recuento.al_proxy == 0, recuento.resumen()
    _exigir_completa(tickers, lectura)


def test_camino_de_la_web_publica(config):
    """Todo por r.jina.ai, como en el navegador de una persona."""
    tickers, lectura = _leer(config, LectorPlaywright(visible=False, finviz_directo=False))
    _exigir_completa(tickers, lectura)
