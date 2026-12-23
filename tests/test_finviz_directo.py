"""
Ficha de Finviz servida directamente al navegador (modulos/lector/finviz_directo.py),
sin Internet: conversion del HTML al formato de r.jina.ai, politica del manejador
de rutas (servir, 404, transitorio, respaldo por r.jina.ai) y ritmo.
"""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from modulos.lector.finviz_directo import (PATRON_FICHA, Ritmo, ServidorFinvizDirecto, aviso_error_destino,
                                           es_transitorio, ficha_a_markdown, url_objetivo)

RAIZ = Path(__file__).resolve().parent.parent

# Las 21 etiquetas que puntua la web (FILTROS de docs/logica.js), con valores inventados.
CAMPOS = {
    "Index": "S&amp;P 500, RUI", "Market Cap": "12.71B", "P/E": "18.89", "Forward P/E": "17.00",
    "P/S": "1.77", "EV/Sales": "2.54", "Current Ratio": "0.65", "Debt/Eq": "1.20", "LT Debt/Eq": "0.90",
    "EPS Y/Y TTM": '<span class="color-text is-negative">-13.15%</span>', "Inst Own": "87.53%",
    "Gross Margin": "41.52%", "Oper. Margin": "14.16%",
    "SMA20": '<span class="color-text is-negative">-5.03%</span>', "Shs Float": "120.39M",
    "Short Float": "7.17%",
    "52W Low": '79.12 <small class="text-2xs"><span class="color-text is-positive">32.64%</span></small>',
    "ATR (14)": "3.11", "RSI (14)": "43.54", "Rel Volume": "0.38", "Perf Half Y": "10.03%",
    "Perf 3Y": '<span class="color-text is-negative">-26.02%</span>', "Price": "105.00",
}


def html_ficha(campos=CAMPOS, sector="consumerdefensive") -> str:
    """Ficha con el marcado de finviz.com (comprobado el 22-dic-2026)."""
    filas = "".join(
        '<tr class="table-dark-row"><td class="snapshot-td2 cursor-pointer" align="left" data-boxover-html="x">'
        f'<div class="snapshot-td-label">{etiqueta}</div></td><td class="snapshot-td2" align="left" style="">'
        f'<div class="snapshot-td-content"><b>{valor}</b></div></td>\n</tr>\n'
        for etiqueta, valor in campos.items())
    return ('<html><body><div class="quote-header_categories">'
            f'<a\n    href="/screener/stocks?v=111&amp;f=sec_{sector}"\n    class="quote-header_category"\n'
            '    title="Consumer Defensive"\n>\n    Consumer Defensive\n</a>'
            '<a\n    href="/screener/stocks?v=111&amp;f=geo_usa"\n    class="quote-header_category"\n'
            '    title="USA"\n>\n    USA\n</a></div>'
            '<table class="js-snapshot-table snapshot-table2 screener_snapshot-table-body">\n'
            f"{filas}</table></body></html>")


def test_ficha_a_markdown_formato_de_jina():
    texto = ficha_a_markdown(html_ficha())
    lineas = texto.splitlines()
    assert lineas[0] == "[Consumer Defensive](https://finviz.com/screener/stocks?v=111&f=sec_consumerdefensive)"
    assert "Index**S&P 500, RUI**" in lineas
    assert "EPS Y/Y TTM**-13.15%**" in lineas
    assert "52W Low**79.12 32.64%**" in lineas      # dos numeros, como los da r.jina.ai
    assert "Price**105.00**" in lineas


def test_ficha_sin_tabla():
    assert ficha_a_markdown("<html><title>Just a moment...</title></html>") is None


@pytest.mark.skipif(shutil.which("node") is None, reason="node no esta instalado")
def test_docs_logica_lee_la_ficha_convertida():
    """Contrato con la web: el parser real de docs/logica.js reconoce las 21 etiquetas y el sector."""
    script = ("const L = require(process.argv[1]); const t = require('fs').readFileSync(0, 'utf8');"
              "const d = L.extraeDatosMarkdown(t);"
              "console.log(JSON.stringify({n: L.cuentaConocidos(d), sector: L.extraeSector(t),"
              " low: L.aNumero(d['52W Low']), eps: L.aNumero(d['EPS Y/Y TTM'])}));")
    salida = subprocess.run(["node", "-e", script, str(RAIZ / "docs" / "logica.js")],
                            input=ficha_a_markdown(html_ficha()), capture_output=True, text=True, check=True)
    r = json.loads(salida.stdout)
    assert r == {"n": 21, "sector": "consumerdefensive", "low": 32.64, "eps": -13.15}


@pytest.mark.skipif(shutil.which("node") is None, reason="node no esta instalado")
def test_docs_logica_lee_el_aviso_de_404():
    script = ("const L = require(process.argv[1]);"
              "console.log(L.errorDestinoProxy(require('fs').readFileSync(0, 'utf8')));")
    salida = subprocess.run(["node", "-e", script, str(RAIZ / "docs" / "logica.js")],
                            input=aviso_error_destino(404), capture_output=True, text=True, check=True)
    assert salida.stdout.strip() == "404"


def test_url_objetivo_y_patron():
    assert url_objetivo("https://r.jina.ai/https://finviz.com/quote.ashx?t=AAPL&p=d") == \
        "https://finviz.com/quote.ashx?t=AAPL&p=d"
    assert PATRON_FICHA == "https://r.jina.ai/https://finviz.com/**"


def test_es_transitorio_como_esReintentable():
    assert [s for s in (200, 403, 404, 408, 429, 500, 503) if es_transitorio(s)] == [408, 429, 500, 503]


def test_ritmo_separa_las_descargas():
    t = [100.0]
    dormidos = []
    ritmo = Ritmo(1.0, reloj=lambda: t[0], dormir=dormidos.append)
    ritmo.esperar()              # la primera no espera
    t[0] += 0.3
    ritmo.esperar()              # faltan 0,7 s
    t[0] += 5
    ritmo.esperar()              # ya paso el intervalo
    assert dormidos == [pytest.approx(0.7)]


# --- Manejador de rutas con dobles de Playwright ---------------------------------

class RespuestaFalsa:
    def __init__(self, status, cuerpo):
        self.status, self._cuerpo = status, cuerpo

    def text(self):
        return self._cuerpo


class ContextoFalso:
    def __init__(self, respuesta=None, excepcion=None):
        self.respuesta, self.excepcion, self.pedidas = respuesta, excepcion, []
        self.request = self

    def get(self, url, timeout):
        self.pedidas.append(url)
        if self.excepcion:
            raise self.excepcion
        return self.respuesta


class RutaFalsa:
    def __init__(self):
        self.servida = None
        self.continuada = False

    def fulfill(self, status, body, headers):
        self.servida = (status, body, headers)

    def continue_(self):
        self.continuada = True


class PeticionFalsa:
    url = "https://r.jina.ai/https://finviz.com/quote.ashx?t=CLX&p=d"


def _servir(contexto):
    servidor = ServidorFinvizDirecto(contexto, Ritmo(0, dormir=lambda s: None))
    ruta = RutaFalsa()
    servidor(ruta, PeticionFalsa())
    return servidor, ruta


def test_manejador_sirve_la_ficha():
    contexto = ContextoFalso(RespuestaFalsa(200, html_ficha()))
    servidor, ruta = _servir(contexto)
    assert contexto.pedidas == ["https://finviz.com/quote.ashx?t=CLX&p=d"]
    status, cuerpo, cabeceras = ruta.servida
    assert status == 200 and "Market Cap**12.71B**" in cuerpo
    assert cabeceras["Access-Control-Allow-Origin"] == "*"     # la pagina esta en github.io
    assert servidor.recuento.directas == 1 and not ruta.continuada


def test_manejador_ticker_inexistente():
    servidor, ruta = _servir(ContextoFalso(RespuestaFalsa(404, "Not found")))
    assert ruta.servida[0] == 200 and ruta.servida[1] == aviso_error_destino(404)
    assert servidor.recuento.no_existe == 1


@pytest.mark.parametrize("contexto, status", [
    (ContextoFalso(RespuestaFalsa(429, "")), 429),
    (ContextoFalso(RespuestaFalsa(502, "")), 502),
    (ContextoFalso(excepcion=TimeoutError("30000ms")), 503),
])
def test_manejador_transitorio_vuelve_a_la_pagina(contexto, status):
    servidor, ruta = _servir(contexto)
    assert ruta.servida[0] == status and not ruta.continuada
    assert servidor.recuento.transitorios == 1


@pytest.mark.parametrize("respuesta, motivo", [
    (RespuestaFalsa(403, "<title>Just a moment...</title>"), "HTTP 403 reto de Cloudflare"),
    (RespuestaFalsa(200, "<html>otra pagina</html>"), "sin tabla de fundamentales"),
])
def test_manejador_respaldo_por_el_proxy(respuesta, motivo):
    servidor, ruta = _servir(ContextoFalso(respuesta))
    assert ruta.continuada and ruta.servida is None
    assert servidor.recuento.al_proxy == 1 and servidor.recuento.motivos == {motivo: 1}
    assert "1 al proxy r.jina.ai" in servidor.recuento.resumen()
