from modulos.lector.logica import interpretar_celdas, timeout_lote_min, url_lote

P = {"proxy_peticiones_max_por_ticker": 4, "proxy_peticiones_por_minuto": 18,
     "timeout_factor": 2, "timeout_min": 20, "timeout_max_min": 60}


def test_interpretar_celdas_y_validez():
    r = interpretar_celdas([
        ["aapl", "17.5", "0", "ok", "", "354.2"],
        ["MSFT", "-81.5", "0", "alerta", "", ""],        # dilucion -99: valida, sin precio
        ["XXX", "0", "1", "sin_datos", "timeout", ""],   # sin ficha: no se guarda
        ["YYY", "12", "0", "pendiente", "", "10"],       # dilucion pendiente: no se guarda
        ["ZZZ", "abc", "0", "ok"],                       # sin precio (pagina antigua) y sin numero
        ["", "1", "0", "ok", "", "1"],
    ])
    assert set(r) == {"AAPL", "MSFT", "XXX", "YYY", "ZZZ"}
    assert (r["AAPL"].puntos, r["AAPL"].precio, r["AAPL"].valida) == (17.5, 354.2, True)
    assert r["MSFT"].precio is None and r["MSFT"].valida
    assert not r["XXX"].valida and r["XXX"].motivo == "timeout"
    assert not r["YYY"].valida
    assert not r["ZZZ"].valida


def test_url_lote():
    assert url_lote("https://x.io/f/", ["AAPL", "BRK-B"]) == "https://x.io/f/?sin_cache=1&tickers=AAPL,BRK-B"
    assert url_lote("https://x.io/f/?a=1", ["A"]) == "https://x.io/f/?a=1&sin_cache=1&tickers=A"


def test_timeout_lote():
    assert timeout_lote_min(2, P) == 20                  # minimo
    assert round(timeout_lote_min(100, P), 1) == 44.6    # 2 * 401 / 18
    assert timeout_lote_min(500, P) == 60                # tope


def test_crear_lector_finviz_directo():
    from modulos.configuracion.logica import Config
    from modulos.lector.logica import crear_lector
    lector = crear_lector(Config({"lectura": {"lector": "playwright", "finviz_directo": True,
                                              "navegador_visible": True, "finviz_directo_intervalo_s": 2}}))
    assert (lector.visible, lector.finviz_directo, lector.intervalo_directo_s) == (True, True, 2.0)
    por_defecto = crear_lector(Config({"lectura": {"lector": "playwright"}}))
    assert (por_defecto.visible, por_defecto.finviz_directo) == (False, False)


def test_configuraciones_versionadas():
    """EE. UU. lee Finviz directo con ventana; la UE (solo Yahoo) no."""
    from modulos.configuracion.logica import cargar_configuracion
    from pathlib import Path
    raiz = Path(__file__).resolve().parent.parent
    eeuu = cargar_configuracion(str(raiz / "config" / "configuracion.yml"), con_secretos=False)
    ue = cargar_configuracion(str(raiz / "config" / "configuracion_ue.yml"), con_secretos=False)
    assert eeuu.get("lectura.finviz_directo") is True and eeuu.get("lectura.navegador_visible") is True
    assert ue.get("lectura.finviz_directo") is False and ue.get("lectura.navegador_visible") is False
