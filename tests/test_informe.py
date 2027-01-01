import re

import pandas as pd
import pytest

from apoyo import config_prueba
from modulos.analisis import logica as analisis
from modulos.bd.logica import RepositorioMemoria
from modulos.ejecucion.logica import Estado, Lote
from modulos.informe.logica import (CABECERA_CORRELACION, GRIS_CLARO, _conclusion, adjunto_html, asunto, cuerpo_html,
                                    cuerpo_texto, duracion, estilo_correlacion, estilo_diff, estilo_puntos,
                                    fecha_corta, fecha_hora, nota_correlacion, numero, porcentaje)
from modulos.lector.navegador import DENTRO_DEL_ENTORNO, VARIABLE
from modulos.universo.sectores import SECTORES_FINVIZ


def test_formatos():
    assert porcentaje(3.04) == "+3,0 %"
    assert porcentaje(0.05) == "+0,1 %"        # redondeo comercial, no al par
    assert porcentaje(-0.04) == "0,0 %"
    assert porcentaje(-495) == "-495,0 %"
    assert porcentaje(1234.56) == "+1.234,6 %"
    assert porcentaje(float("nan")) == ""
    assert numero(17.255) == "17,26"
    assert duracion(3725) == "1 h 02 min" and duracion(95) == "1 min 35 s"
    assert fecha_corta("2026-11-27") == "27-nov-2026" and fecha_corta("2026-09-03") == "03-sep-2026"
    assert fecha_hora("2026-11-28T04:54:43") == "28-nov-2026 04:54" and fecha_hora(None) == "—"


def test_colores():
    estilo, texto = estilo_puntos(15.99, 16, 26.31)
    assert GRIS_CLARO in estilo and texto == "15,99"          # sin sufijo "(poco)": basta el gris
    claro, texto16 = estilo_puntos(16, 16, 26.31)
    oscuro, _ = estilo_puntos(26.31, 16, 26.31)
    assert texto16 == "16,00" and claro != oscuro and "#1b7a35" in oscuro
    verde, _ = estilo_diff(50, 100)
    rojo, _ = estilo_diff(-50, 100)
    assert verde != rojo and estilo_diff(-200, 100)[0].startswith("background:#b71c1c")
    assert estilo_diff(float("nan"), 100) == ("", "")


def test_colores_correlacion():
    """rho en rojo-blanco-verde saturado en +-1, con * si es significativa tras BH; vacia sin dato."""
    assert estilo_correlacion(0.0, False) == ("background:#ffffff;color:#1a1a1a", "0,00")
    assert estilo_correlacion(1.0, True) == ("background:#1b7a35;color:#ffffff", "1,00 *")
    assert estilo_correlacion(-1.0, False)[0].startswith("background:#b71c1c")
    assert estilo_correlacion(-0.5, float("nan"))[1] == "-0,50"            # sin BH (merge vacio): sin marca
    assert estilo_correlacion(float("nan"), None) == ("", "")
    assert estilo_correlacion(0.3, False)[0] != estilo_correlacion(0.6, False)[0]
    assert nota_correlacion(float("nan"), float("nan"), 8) == "n = 0 pares (hacen falta 8)"
    assert nota_correlacion(5, False, 8) == "n = 5 pares (hacen falta 8)"
    assert nota_correlacion(9, True, 8) == "n = 9 pares; significativa tras Benjamini-Hochberg"
    assert nota_correlacion(8, False, 8) == "n = 8 pares; no significativa tras Benjamini-Hochberg"


def _preparar(tmp_path):
    config = config_prueba(tmp_path)
    for nombre in ("dir_ejecuciones", "dir_informes", "dir_logs"):
        config.ruta(nombre).mkdir(parents=True, exist_ok=True)
    return config


def _resumen(tmp_path):
    import principal
    config = _preparar(tmp_path)
    repo = RepositorioMemoria([("2026-11-21", "AAA", 20, 10), ("2026-11-28", "AAA", 22, 11),
                               ("2026-11-21", "BBB", 18, 10), ("2026-11-28", "BBB", 12, 9),
                               ("2026-11-21", "CCC", 20, 5), ("2026-11-28", "CCC", 17, 5)])
    lotes = [Lote(1, 0, "2026-11-28T00:01:00", "2026-11-28T00:21:00", 2, 2, True, False),
             Lote(2, 0, "2026-11-28T00:21:00", "2026-11-28T00:51:00", 2, 1, True, True)]
    estado = Estado("2026-11-28", "2026-11-28T00:01:00", "2026-11-29T23:59:00", n_universo=4,
                    pedidos=["AAA", "BBB", "CCC", "DDD"], lotes=lotes, terminada=True)
    return principal.construir_resumen(config, repo, estado, ["AAA", "BBB", "CCC", "DDD"], {},
                                       {"AAA": "technology", "BBB": "realestate"},   # CCC: sin sector
                                       {"AAA": "ALPHA HOLDINGS INC", "BBB": "beta & Co"})   # CCC: sin nombre


def test_apuestas_distintas_solo_con_dato(tmp_path):
    r = _resumen(tmp_path)
    assert r.apuestas["distintas"] is None and "apuestas distintas" not in cuerpo_html(r)
    r.apuestas = {"semanas": 30, "min_semanas": 26, "n": 80, "distintas": 11.7}
    assert "80 de las empresas solventes equivalen a unas 12 apuestas distintas" in cuerpo_html(r)
    assert "12 apuestas distintas" in cuerpo_texto(r)


def test_adjunto_html(tmp_path):
    r = _resumen(tmp_path)
    html = adjunto_html(r)
    assert "<h1>PROYECTO: finviz_analysis</h1>" in html
    assert "<b>EJECUCIÓN:</b> de 28-nov-2026 00:01 a 28-nov-2026 00:51</p>" in html
    assert "<b>OBJETIVO:</b> Prueba</p>" in html
    assert "Puntos: gris si &lt; 16; escala de verdes &gt;= 16. Máximo teórico: 26,31" in html
    assert "Diferenciales (diff): variación en % del último dato" in html
    assert (f"{CABECERA_CORRELACION}: rho de Spearman, con todo el histórico de cada empresa, entre la variación "
            "SEMANAL de los puntos y la del precio la SEMANA SIGUIENTE. Colores rojo (negativa), blanco (0) y verde "
            "(positiva); * = significativa tras Benjamini-Hochberg. Requiere al menos 8 pares de semanas "
            "consecutivas (10 ejecuciones seguidas); al pasar el ratón se ve cuántos tiene.") in html
    cab = re.findall(r'<th data-tipo="\w+"[^>]*><button type="button">(.*?)</button></th>', html)
    # con 2 ejecuciones y sin la dilucion en el estado, las columnas sin ningun dato no salen y la leyenda las dice
    assert cab == ["ticker", "Sector", "Nombre", "puntos_solvencia", "fecha", "diff_last_week_puntos", "diff_last_week"]
    assert ("Columnas que aún no salen, por no tener ningún dato: Dilución; diff_last_month; diff_last_3_months; "
            f"diff_last_6_months; diff_last_9_months; diff_last_12_months; {CABECERA_CORRELACION}.") in html
    assert re.findall(r'aria-sort="(\w+)"><button type="button">(\w+)<', html) == [("descending", "diff_last_week_puntos")]
    orden = re.findall(r'\?tickers=([A-Z]+)"', html)
    assert orden == ["AAA", "CCC", "BBB"]                 # +2, -3 y -6 puntos
    assert re.search(r'data-v="2\.0" style="[^"]+">\+2,00<', html)
    assert 'data-v="-6.0" style="background:#b71c1c;color:#ffffff">-6,00<' in html   # satura en 5 puntos
    assert "+10,0 %" in html and "-33,3 %" in html and ">12,00<" in html and "(poco)" not in html
    # nombre tal cual, con el completo en el texto emergente; vacio si el universo no lo trae
    assert '<td class="nombre" title="ALPHA HOLDINGS INC">ALPHA HOLDINGS INC</td>' in html
    assert '<td class="nombre" title="beta &amp; Co">beta &amp; Co</td>' in html
    assert '<td class="nombre" title=""></td>' in html and "text-overflow:ellipsis" in html
    assert 'style=""' not in html and html.count('data-v=""') == 1                  # solo el sector desconocido


def test_adjunto_columnas_con_algun_dato(tmp_path):
    """Basta una empresa con dato para que salga la columna; las demas celdas van vacias, sin atributos."""
    r = _resumen(tmp_path)
    r.detalle["diff_last_month"] = [float("nan"), 12.5, float("nan")]
    html = adjunto_html(r)
    assert '<button type="button">diff_last_month</button>' in html and "+12,5 %" in html
    assert html.count('<td class="n"></td>') == 2
    assert "no tener ningún dato: Dilución; diff_last_3_months;" in html


def test_adjunto_dilucion(tmp_path):
    """Estado de la dilucion de esta ejecucion; vacio en las empresas con un dato anterior."""
    r = _con_antigua(_resumen(tmp_path))
    r.dilucion = {"AAA": "sin_datos", "BBB": "alerta", "CCC": "ok"}
    html = adjunto_html(r)
    assert '<th data-tipo="texto"><button type="button">Dilución</button></th>' in html
    fila = {t: re.search(rf'<tr data-ticker="{t}".*?</tr>', html).group(0) for t in ("AAA", "BBB", "CCC")}
    assert "<td>sin datos</td>" in fila["AAA"]
    assert '<td style="background:#f8d7d4;color:#1a1a1a">alerta</td>' in fila["BBB"]
    assert "<td></td>" in fila["CCC"] and "<td>ok</td>" not in fila["CCC"]
    assert "crecen un 20 % o más en un año (−99 puntos)" in html


def test_adjunto_correlacion_coloreada(tmp_path):
    """Celda de correlacion: color segun rho, * si es significativa y n de pares en el texto emergente."""
    r = _resumen(tmp_path)
    r.detalle["corr_puntos_precio"] = [0.8, float("nan"), -0.5]          # AAA, CCC, BBB (orden del detalle)
    r.detalle["corr_n"] = [9, 3, 8]
    r.detalle["corr_significativa"] = [True, float("nan"), False]
    html = adjunto_html(r)
    assert re.search(r'<td class="n" data-v="0\.8" style="background:#[0-9a-f]{6};color:#ffffff" '
                     r'title="n = 9 pares; significativa tras Benjamini-Hochberg">0,80 \*</td>', html)
    assert re.search(r'<td class="n" data-v="-0\.5" style="background:#[0-9a-f]{6};color:#\w+" '
                     r'title="n = 8 pares; no significativa tras Benjamini-Hochberg">-0,50</td>', html)
    assert '<td class="n" title="n = 3 pares (hacen falta 8)"></td>' in html
    assert html.count('<th data-tipo="numero" class="larga">') == 1   # la cabecera de la correlacion se parte


def test_adjunto_filtros_y_scroll(tmp_path):
    html = adjunto_html(_resumen(tmp_path))
    assert '<input id="buscar"' in html and "<script>" in html and "indexOf(q)===0" in html
    assert "Buscar ticker o nombre: " in html
    assert re.findall(r'<tr data-ticker="([A-Z]+)" data-nombre="([^"]*)" data-sector="(\w*)" data-solvente="([01])" data-antigua="0">',
                      html) == [("AAA", "ALPHA HOLDINGS INC", "technology", "1"), ("CCC", "", "", "1"),
                                ("BBB", "BETA &amp; CO", "realestate", "0")]
    assert "<td>Technology</td>" in html and "<td>Real Estate</td>" in html and '<td data-v="">(desconocido)</td>' in html
    # "Con 16 puntos o mas" marcada de partida; los sectores, los 11 de la web y sin marcar
    assert re.search(r'<input id="solo_solventes" type="checkbox" value="16" autocomplete="off" checked> '
                     r"Con 16 puntos o más</label>", html)
    casillas = html[html.index('<fieldset id="sectoresExcluidos"'):html.index("</fieldset>")]
    assert "<legend>Excluir sectores</legend>" in casillas and "checked" not in casillas
    assert re.findall(r'value="(\w+)"', casillas) == list(SECTORES_FINVIZ)
    assert '<div class="marco"><table id="detalle">' in html and "white-space:nowrap" in html


def _con_antigua(r):
    """CCC pasa a tener su ultimo dato (17 puntos, solvente) en la ejecucion anterior."""
    r.detalle["fecha"] = pd.to_datetime(r.detalle["fecha"])
    r.detalle.loc[r.detalle["ticker"] == "CCC", "fecha"] = pd.Timestamp("2026-11-21")
    return r


def test_adjunto_empresas_sin_dato_en_esta_ejecucion(tmp_path):
    """Van en gris, con aviso en la fecha, ocultas de partida y aparte en el recuento."""
    html = adjunto_html(_resumen(tmp_path))
    assert "<h3>DETALLE (3 empresas con dato en esta ejecución)</h3>" in html and 'data-antigua="1">' not in html
    html = adjunto_html(_con_antigua(_resumen(tmp_path)))
    assert "<h3>DETALLE (2 empresas con dato en esta ejecución y 1 con un dato anterior)</h3>" in html
    assert re.search(r'<input id="ocultar_antiguas" type="checkbox" autocomplete="off" checked> '
                     r"Ocultar las que no tienen dato en esta ejecución \(1\)</label>", html)
    fila = re.search(r'<tr data-ticker="CCC"[^>]*data-antigua="1">.*?</tr>', html).group(0)
    assert f'style="background:{GRIS_CLARO};color:#555">17,00<' in fila          # solvente, pero sin verde
    assert f'style="background:{GRIS_CLARO};color:#555">-15,0 %<' in fila
    assert '<td title="Sin dato en esta ejecución: es el último conocido">2026-11-21</td>' in fila


def test_adjunto_oculta_antiguas_en_el_navegador(tmp_path, monkeypatch):
    playwright = pytest.importorskip("playwright.sync_api")
    monkeypatch.setenv(VARIABLE, DENTRO_DEL_ENTORNO)
    ruta = tmp_path / "adjunto.html"
    ruta.write_text(adjunto_html(_con_antigua(_resumen(tmp_path))), encoding="utf-8")
    with playwright.sync_playwright() as pw:
        try:
            navegador = pw.chromium.launch(headless=True)
        except playwright.Error:
            pytest.skip("Chromium no esta instalado")
        pagina = navegador.new_page()
        pagina.goto(ruta.as_uri())
        assert pagina.inner_text("#cuenta") == ("1 de 3 empresas (ocultas: 1 sin dato en esta ejecución, "
                                                "1 por tener menos de 16 puntos)")
        pagina.uncheck("#ocultar_antiguas")
        assert pagina.inner_text("#cuenta") == "2 de 3 empresas (ocultas: 1 por tener menos de 16 puntos)"
        navegador.close()


def test_adjunto_filtros_en_el_navegador(tmp_path, monkeypatch):
    """Los filtros se suman y el contador dice cuantas empresas oculta cada uno."""
    playwright = pytest.importorskip("playwright.sync_api")
    monkeypatch.setenv(VARIABLE, DENTRO_DEL_ENTORNO)   # el Chromium del entorno conda, como en produccion
    ruta = tmp_path / "adjunto.html"
    ruta.write_text(adjunto_html(_resumen(tmp_path)), encoding="utf-8")
    with playwright.sync_playwright() as pw:
        try:
            navegador = pw.chromium.launch(headless=True)
        except playwright.Error:
            pytest.skip("Chromium no esta instalado")
        pagina = navegador.new_page()
        pagina.goto(ruta.as_uri())

        def estado():
            visibles = pagina.eval_on_selector_all(
                "#detalle tbody tr", "fs => fs.filter(f => f.offsetParent).map(f => f.dataset.ticker)")
            return visibles, pagina.inner_text("#cuenta")

        assert estado() == (["AAA", "CCC"], "2 de 3 empresas (ocultas: 1 por tener menos de 16 puntos)")
        pagina.check('#sectoresExcluidos input[value="technology"]')   # CCC, sin sector, no se oculta
        assert estado() == (["CCC"], "1 de 3 empresas (ocultas: 1 por tener menos de 16 puntos, "
                                     "1 por sector excluido)")
        pagina.uncheck("#solo_solventes")
        assert estado() == (["CCC", "BBB"], "2 de 3 empresas (ocultas: 1 por sector excluido)")
        pagina.uncheck('#sectoresExcluidos input[value="technology"]')
        assert estado() == (["AAA", "CCC", "BBB"], "3 de 3 empresas")
        pagina.fill("#buscar", "bb")
        assert estado() == (["BBB"], "1 de 3 empresas")
        pagina.fill("#buscar", "eta &")                    # el nombre: contiene, sin distinguir mayusculas
        assert estado() == (["BBB"], "1 de 3 empresas")
        pagina.fill("#buscar", "a")                        # ticker AAA y nombre "beta & Co"; CCC no
        assert estado() == (["AAA", "BBB"], "2 de 3 empresas")
        pagina.fill("#buscar", "bb")
        pagina.check("#solo_solventes")
        assert estado() == ([], "0 de 3 empresas (ocultas: 1 por tener menos de 16 puntos)")
        navegador.close()


def test_adjunto_orden_en_el_navegador(tmp_path, monkeypatch):
    """Pinchar en la cabecera ordena y, otra vez, invierte; sin dato al final y empates por ticker."""
    puntos = "diff_last_week_puntos"
    playwright = pytest.importorskip("playwright.sync_api")
    monkeypatch.setenv(VARIABLE, DENTRO_DEL_ENTORNO)
    r = _resumen(tmp_path)
    nan = float("nan")
    r.detalle = pd.DataFrame(
        [("CCC", 9.0, "2026-11-28", 1234.5), ("AAA", 17.001, "2026-11-28", 10.0), ("DDD", -99.0, "2026-11-21", -5.0),
         ("EEE", 17.004, "2026-11-28", -20.0), ("BBB", 100.0, "2026-11-28", nan)],
        columns=["ticker", "puntos_solvencia", "fecha", "diff_last_week"])
    for h in analisis.HORIZONTES:
        if h != "diff_last_week":
            r.detalle[h] = nan
    r.detalle[puntos] = [5.0, 3.0, -1.0, -2.0, nan]
    r.detalle[analisis.COLUMNA_CORRELACION] = [nan, nan, nan, 0.5, nan]
    r.dilucion = {"AAA": "ok", "CCC": "alerta", "DDD": "ok", "EEE": "sin_datos"}             # DDD: dato anterior
    r.sectores = {"AAA": "technology", "BBB": "energy", "DDD": "technology", "EEE": "utilities"}   # CCC: sin sector
    r.nombres = {"AAA": "zeta", "BBB": "Alfa", "CCC": "beta", "EEE": "Beta"}                 # DDD: sin nombre
    ruta = tmp_path / "adjunto.html"
    ruta.write_text(adjunto_html(r), encoding="utf-8")
    with playwright.sync_playwright() as pw:
        try:
            navegador = pw.chromium.launch(headless=True)
        except playwright.Error:
            pytest.skip("Chromium no esta instalado")
        pagina = navegador.new_page()
        pagina.goto(ruta.as_uri())
        pagina.uncheck("#solo_solventes")
        pagina.uncheck("#ocultar_antiguas")                                    # DDD es de la ejecucion anterior

        def orden(columna=None):
            if columna:
                pagina.click(f'#detalle th button:text-is("{columna}")')
            tickers = pagina.eval_on_selector_all(
                "#detalle tbody tr", "fs => fs.filter(f => f.offsetParent).map(f => f.dataset.ticker[0]).join('')")
            marcas = pagina.eval_on_selector_all(
                "#detalle th[aria-sort]", "ts => ts.map(t => [t.textContent, t.getAttribute('aria-sort')])")
            return tickers, *marcas

        assert orden() == ("CADEB", [puntos, "descending"])                    # el orden de partida
        assert orden(puntos) == ("EDACB", [puntos, "ascending"])
        assert orden("diff_last_week") == ("CADEB", ["diff_last_week", "descending"])
        assert orden("diff_last_week") == ("EDACB", ["diff_last_week", "ascending"])
        assert orden("Dilución") == ("CAEBD", ["Dilución", "ascending"])       # alerta, ok, sin datos y vacias
        assert orden("puntos_solvencia") == ("BEACD", ["puntos_solvencia", "descending"])   # 17,004 > 17,001
        assert orden("puntos_solvencia") == ("DCAEB", ["puntos_solvencia", "ascending"])
        assert orden("ticker") == ("ABCDE", ["ticker", "ascending"])
        assert orden("ticker") == ("EDCBA", ["ticker", "descending"])
        assert orden("Sector") == ("BADEC", ["Sector", "ascending"])           # desconocido al final
        assert orden("Sector") == ("EADBC", ["Sector", "descending"])
        assert orden("fecha") == ("ABCED", ["fecha", "descending"])
        assert orden("Nombre") == ("BCEAD", ["Nombre", "ascending"])           # sin mayusculas; empate por ticker
        assert orden("Nombre") == ("ACEBD", ["Nombre", "descending"])          # sin nombre al final
        assert orden(CABECERA_CORRELACION) == ("EABCD", [CABECERA_CORRELACION, "descending"])   # vacias al final
        pagina.check("#solo_solventes")                                        # los filtros respetan el orden
        assert orden("puntos_solvencia") == ("BEA", ["puntos_solvencia", "descending"])
        navegador.close()


def test_cuerpo_resumen(tmp_path):
    r = _resumen(tmp_path)
    texto = cuerpo_texto(r)
    assert texto.startswith("Proyecto: finviz_analysis\nObjetivo: Prueba\n\nEJECUCIÓN:\n")   # sin lineas de "="
    assert "- Periodo: de 28-nov-2026 00:01 a 28-nov-2026 00:51\n" in texto
    assert "- Duración total (2 lotes): 50 min 00 s.\n" in texto
    assert "- Estadísticas de lotes: mínima 20 min 00 s, media 25 min 00 s, máxima 30 min 00 s" in texto
    assert "- Bloqueos del proxy: 1\n" in texto
    assert "EMPRESAS: total=4 donde 3 tienen puntos y 1 no tienen ficha en Finviz.\n" in texto
    assert "PUNTUACIONES:\n- Detalle: ver HTML adjunto.\n- En la última ejecución (sólo empresas >= 16 puntos): Mínimo" in texto
    # estadisticas solo de las solventes (AAA 22 y CCC 17; BBB 12 no cuenta)
    assert ("- En la última ejecución (sólo empresas >= 16 puntos): Mínimo 17,00, media 19,50, máximo 22,00, "
            "desviación típica 3,54 (2 empresas tienen >=16 puntos, de 3 empresas disponibles).\n") in texto
    assert ("- Hay 2 empresas (de 3) que tienen >= 16 puntos. --> Sólo nos interesan éstas, que son solventes. "
            "El resto no las miro ya.\n") in texto
    assert "- Top 1 que más suben y que ahora tienen >=16 puntos (de 21-nov-2026 a 28-nov-2026):\n" in texto
    assert "    Ticker | Sector | Nombre | Puntos antes | Puntos ahora | Dif. puntos | Dif.% última semana\n" in texto
    assert "    AAA | Technology | ALPHA HOLDINGS INC | 20,00 | 22,00 | +2,00 | +10,0 %" in texto
    # BBB baja mas (-6) pero se queda en 12: fuera del bottom
    assert "- Bottom 1 que más bajan y que continúan con >=16 puntos (de 21-nov-2026 a 28-nov-2026):\n" in texto
    assert "    CCC | (desconocido) |  | 20,00 | 17,00 | -3,00 | -15,0 %" in texto
    assert "    BBB |" not in texto[texto.index("- Bottom 1"):texto.index("- Entran en")]
    # BBB cae de 16 y, con -6, es el unico salto; la dilucion va vacia si el estado no la trae
    assert "- Entran en >=16 puntos: ninguna.\n- Salen de >=16 puntos (1):\n    Ticker | Sector" in texto
    assert "- Saltos de 5 puntos o más, conviene revisarlos (1):\n" in texto
    assert texto.count("    BBB | Real Estate | beta & Co | 18,00 | 12,00 | -6,00 | -33,3 %") == 2
    assert 'CORRELACIÓN "PUNTUACIÓN VS PRECIO":\n- Datos insuficientes' in texto
    assert "ESPACIO EN DISCO:\n- Carpeta de datos del proceso: " in texto
    assert "- Tabla en MariaDB (datos + índices, estimación de InnoDB): " in texto
    html = cuerpo_html(r)
    assert asunto(r) == "SOLVENCIA - EEUU - Puntos 3 empresas (28-nov-2026)"
    assert f"<title>{asunto(r)}</title>" in html and "<h1>PROYECTO:" not in html   # el h1 es del adjunto
    assert html.index('<p class="encabezado"><b>Proyecto:</b> finviz_analysis<br><b>Objetivo:</b> Prueba</p>'
                      ) < html.index("EJECUCIÓN:")
    assert "=" * 3 not in html and "monospace" not in html
    assert "<li>Top 1 que más suben y que ahora tienen &gt;=16 puntos (de 21-nov-2026 a 28-nov-2026):<table" in html
    # el ticker de las tablas enlaza a su ficha en Finviz; el texto plano lo deja como texto
    assert '<td><a href="https://finviz.com/stock?t=AAA&amp;p=w">AAA</a></td>' in html
    assert '<td><a href="https://finviz.com/stock?t=CCC&amp;p=w">CCC</a></td>' in html
    assert '<td class="t">Technology</td>' in html and "<th>Dif.% última semana</th>" in html
    assert '<td class="t">ALPHA HOLDINGS INC</td>' in html and "<th>Nombre</th>" in html
    assert isinstance(r.detalle, pd.DataFrame) and analisis.COLUMNA_CORRELACION in r.detalle


def test_cuerpo_saltos_con_dilucion_y_recorte(tmp_path):
    r = _resumen(tmp_path)
    r.dilucion = {"BBB": "alerta"}
    assert "| -6,00 | -33,3 % | alerta\n" in cuerpo_texto(r) and "<th>Dilución</th>" in cuerpo_html(r)
    r.top_n = 1
    r.movimientos["saltos"] = pd.concat([r.movimientos["saltos"]] * 3, ignore_index=True)
    texto = cuerpo_texto(r)
    assert "conviene revisarlos (3; se ven los 1 mayores):\n" in texto and texto.count("| alerta\n") == 1
    r.movimientos["saltos"] = r.movimientos["saltos"].head(0)
    assert "- Saltos de 5 puntos o más, conviene revisarlos: ninguno.\n" in cuerpo_texto(r)


def test_resumen_primera_ejecucion(tmp_path):
    """Con una sola ejecucion, Top y Bottom dicen que falta una segunda."""
    import principal
    config = _preparar(tmp_path)
    repo = RepositorioMemoria([("2026-11-27", "AAA", 20, 10)])
    lotes = [Lote(1, 0, "2026-11-27T23:00:10", "2026-11-28T04:54:43", 1, 1, False, False)]
    estado = Estado("2026-11-27", "2026-11-27T23:00:00", "2026-11-28T21:00:00", n_universo=1,
                    pedidos=["AAA"], lotes=lotes, terminada=True)
    texto = cuerpo_texto(principal.construir_resumen(config, repo, estado, ["AAA"], {}, {}))
    assert "- Top 10: Hace falta una segunda ejecución para comparar.\n" in texto
    assert "- Bottom 10: Hace falta una segunda ejecución para comparar.\n" in texto
    assert "- Periodo: de 27-nov-2026 23:00 a 28-nov-2026 04:54\n" in texto
    assert "Entran en" not in texto and "Saltos de" not in texto


def test_asuntos_llevan_el_mercado(tmp_path):
    """Informe y aviso de fallo dicen el mercado: EEUU si falta email.mercado y el configurado si lo hay (UE)."""
    import principal
    from modulos.informe.logica import asunto_error
    assert principal.mercado(config_prueba(tmp_path)) == "EEUU"
    config_ue = config_prueba(tmp_path, email__mercado="UE")
    assert principal.mercado(config_ue) == "UE"
    assert asunto_error("EEUU") == "SOLVENCIA - EEUU - ERROR en el proceso de solvencia"
    assert asunto_error("UE") == "SOLVENCIA - UE - ERROR en el proceso de solvencia"
    r = _resumen(tmp_path)
    r.mercado = "UE"
    assert asunto(r) == "SOLVENCIA - UE - Puntos 3 empresas (28-nov-2026)"


def test_conclusion_nombra_la_columna_del_adjunto(tmp_path):
    """Si hay significativas, el email remite a la columna con su nombre visible y su marca."""
    c = _resumen(tmp_path).correlaciones
    c.predictiva = {"n_empresas": 5, "n_signif_pos": 1, "n_signif_neg": 0, "conjunta_rho": 0.2, "conjunta_p": 0.01}
    assert _conclusion(c) == ("La relación conjunta es positiva; revisa las empresas significativas (marcadas "
                              f"con *) en la columna \"{CABECERA_CORRELACION}\" del adjunto.")
