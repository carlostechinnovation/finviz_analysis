from modulos.universo.logica import alias_clase, leer_nombres, leer_universo, normalizar_ticker
from modulos.universo.sectores import codigo_sector, leer_sectores, nombre_sector

CSV = '''iShares Russell 3000 ETF
Fund Holdings as of,"Oct 15, 2026"

Ticker,Name,Sector,Asset Class,Market Value,Weight (%),Notional Value,Quantity,Price,Location,Exchange,Currency,FX Rate,Market Currency,Accrual Date
"NVDA","NVIDIA","IT","Equity","1","6.84","1","1","217.23","United States","NASDAQ","USD","1.00","USD","-"
"BRK B","BERKSHIRE HATHAWAY INC CLASS B","Fin","Equity","1","1","1","1","1","United States","NYSE","USD","1.00","USD","-"
"BFB","BROWN FORMAN CORP CLASS B","Cons","Equity","1","1","1","1","1","United States","NYSE","USD","1.00","USD","-"
"NVDA","NVIDIA","IT","Equity","1","6.84","1","1","217.23","United States","NASDAQ","USD","1.00","USD","-"
"GTXI","GTXI INC - CVR","HC","Equity","0","0","0","0","0","United States","NASDAQ","USD","1.00","USD","-"
"-","VERDERA","En","Equity","0","0","0","0","0","United States","NASDAQ","USD","1.00","USD","-"
"HOLX","HOLOGIC INC","HC","Equity","1","0","1","1","0.01","United States","NO MARKET (E.G. UNLISTED)","USD","1.00","USD","-"
"UWMC-R-W","UWM HOLDINGS RIGHTS WHEN ISSUED EX","Fin","Equity","1","0","1","1","0","United States","NYSE","USD","1.00","USD","-"
"ESZ6","S&P500 EMINI DEC 26","Cash","Futures","0","0","1","1","1","-","Index","USD","1.00","USD","-"
"CVI","CVR ENERGY INC","En","Equity","1","0","1","1","1","United States","NYSE","USD","1.00","USD","-"

The content contained herein is owned or licensed by BlackRock
'''


def test_leer_universo_filtra_como_bolsa(tmp_path):
    ruta = tmp_path / "russell3000_bruto.csv"
    ruta.write_text(CSV, encoding="utf-8")
    tickers, alias = leer_universo(ruta)
    assert tickers == ["NVDA", "BRK-B", "BFB", "CVI"]
    assert alias == {"BFB": "BF-B"}


def test_normalizar_y_alias():
    assert normalizar_ticker(" brk b ") == "BRK-B"
    assert alias_clase("HEIA", "HEICO CORP CLASS A") == "HEI-A"
    assert alias_clase("BRK-B", "BERKSHIRE CLASS B") is None
    assert alias_clase("NVDA", "NVIDIA") is None


def test_universo_ausente(tmp_path):
    import pytest
    with pytest.raises(FileNotFoundError, match="medallion_comun"):
        leer_universo(tmp_path / "no.csv")


def test_sectores_gics_traducidos_a_finviz(tmp_path):
    """Los 11 nombres de sector de la cartera del IWV -> los 11 de Finviz (misma traduccion que bolsa)."""
    gics = {"Materials": "Basic Materials", "Communication": "Communication Services",
            "Consumer Discretionary": "Consumer Cyclical", "Consumer Staples": "Consumer Defensive",
            "Energy": "Energy", "Financials": "Financial", "Health Care": "Healthcare",
            "Industrials": "Industrials", "Real Estate": "Real Estate",
            "Information Technology": "Technology", "Utilities": "Utilities"}
    assert {g: nombre_sector(codigo_sector(g)) for g in gics} == gics
    assert codigo_sector("Cash and/or Derivatives") is None and nombre_sector(None) == "(desconocido)"
    ruta = tmp_path / "russell3000_bruto.csv"
    ruta.write_text(CSV.replace('"IT"', '"Information Technology"').replace('"Cons"', '"Consumer Staples"')
                    .replace('"En"', '"Energy"'), encoding="utf-8")
    # BFB se guarda como BF-B si entro por la repesca; BRK-B ("Fin") no se reconoce y se queda fuera
    assert leer_sectores(ruta) == {"NVDA": "technology", "BFB": "consumerdefensive",
                                   "BF-B": "consumerdefensive", "CVI": "energy"}


def test_nombres_del_universo(tmp_path):
    """Columna Name tal cual, solo de las acciones que quedan, y tambien con el simbolo de la repesca (BF-B)."""
    ruta = tmp_path / "russell3000_bruto.csv"
    ruta.write_text(CSV.replace('"CVR ENERGY INC"', '"  CVR   ENERGY INC "'), encoding="utf-8")
    assert leer_nombres(ruta) == {"NVDA": "NVIDIA", "BRK-B": "BERKSHIRE HATHAWAY INC CLASS B",
                                  "BFB": "BROWN FORMAN CORP CLASS B", "BF-B": "BROWN FORMAN CORP CLASS B",
                                  "CVI": "CVR ENERGY INC"}
