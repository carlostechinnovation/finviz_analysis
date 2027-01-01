"""
Universo de empresas (rutas.universo_csv):
  - EE. UU.: la cartera del ETF iShares IWV (Russell 3000), en
    permanentes/russell3000_bruto.csv, tal como se descarga de la web del ETF
    (diseno_funcional.md 9.1; mismo fichero y mismos filtros que bolsa);
  - UE (config/configuracion_ue.yml): permanentes/indices_ue.csv, copia del de
    bolsa, con el mismo formato (cabecera "Fund Holdings as of", linea en
    blanco y tabla con Ticker, Name, Asset Class, Exchange...) y tickers de
    Yahoo (SAP.DE, ITX.MC); diseno_funcional.md 10.1.

Se queda solo con acciones cotizadas, un ticker por fila: fuera futuros,
efectivo, valores sin mercado ("NO MARKET", "Non-Nms"), CVR, escrow, derechos
y tickers repetidos.
"""
import csv
import logging
import re
from pathlib import Path

logger = logging.getLogger(__name__)

# EE. UU.: empieza por letra (la cartera del IWV trae codigos internos numericos que no cotizan).
# Con sufijo de bolsa de Yahoo (UE), tambien por digito: 1U1.DE, 74SW.PA
_TICKER_VALIDO = re.compile(r"^(?:[A-Z][A-Z0-9.\-]{0,9}|[A-Z0-9][A-Z0-9\-]{0,9}\.[A-Z]{2})$")
_SIN_MERCADO = re.compile(r"NO MARKET|Non-Nms", re.I)
_NO_ACCION = re.compile(r"\bCVR\s*$|\bESCROW\b|\bRIGHTS\b", re.I)
_CLASE = re.compile(r"\bCLASS ([A-Z])\s*$")


def filas_universo(ruta: Path) -> list[dict]:
    """Filas del CSV desde la cabecera 'Ticker' (iShares antepone datos del fondo)."""
    with open(ruta, encoding="utf-8-sig", newline="") as f:
        lineas = f.read().splitlines()
    inicio = next((i for i, ln in enumerate(lineas) if ln.lstrip('"').startswith("Ticker")), 0)
    return list(csv.DictReader(lineas[inicio:]))


def normalizar_ticker(ticker: str) -> str:
    """'BRK B' (iShares) -> 'BRK-B' (Finviz)."""
    return re.sub(r"\s+", "-", str(ticker or "").strip().upper())


def alias_clase(ticker: str, nombre: str) -> str | None:
    """
    iShares quita el guion de algunas clases (BFB, HEIA) y Finviz lo necesita
    (BF-B, HEI-A). Si el nombre acaba en "CLASS X" y el ticker en X devuelve el
    simbolo con guion; si no, None. Solo se usa en la repesca: META "CLASS A"
    acaba en A y no es una clase partida, por eso no se aplica de entrada.
    """
    m = _CLASE.search(str(nombre or "").upper())
    if m and len(ticker) > 1 and ticker.endswith(m.group(1)) and "-" not in ticker:
        return f"{ticker[:-1]}-{m.group(1)}"
    return None


def empresas_universo(ruta: Path) -> list[tuple[str, dict]]:
    """
    [(ticker, fila del CSV)] de las acciones cotizadas, una por ticker y en el
    orden del CSV. Lanza FileNotFoundError si falta el fichero.
    """
    ruta = Path(ruta)
    if not ruta.exists():
        raise FileNotFoundError(
            f"No existe {ruta}: en EE. UU., descarga la cartera de iShares IWV ('Detailed Holdings "
            f"and Analytics', CSV); en la UE, copia permanentes/indices_ue.csv de bolsa. Guardala con "
            f"ese nombre (diseno_informatico.md 10.2)")
    filas = filas_universo(ruta)
    empresas, vistos = [], set()
    for f in filas:
        t = normalizar_ticker(f.get("Ticker"))
        if not _TICKER_VALIDO.match(t) or t in vistos:
            continue
        if "Asset Class" in f and str(f["Asset Class"]).strip().lower() != "equity":
            continue
        if _SIN_MERCADO.search(str(f.get("Exchange", ""))):
            continue
        if _NO_ACCION.search(str(f.get("Name", ""))):
            continue
        vistos.add(t)
        empresas.append((t, f))
    logger.debug("%s: %d empresas de %d filas", ruta.name, len(empresas), len(filas))
    return empresas


def leer_universo(ruta: Path) -> tuple[list[str], dict]:
    """
    Devuelve (tickers en el orden del CSV, alias de repesca {ticker: alias}).
    Lanza FileNotFoundError si falta el fichero.
    """
    empresas = empresas_universo(ruta)
    candidatos = {t: alias_clase(t, f.get("Name")) for t, f in empresas}
    logger.info("Universo: %d tickers de %s", len(empresas), Path(ruta).name)
    return [t for t, _ in empresas], {t: a for t, a in candidatos.items() if a}


def con_alias_clase(mapa: dict, empresas: list[tuple[str, dict]]) -> dict:
    """
    Anade a {ticker: valor} el simbolo con guion de las clases partidas (BFB ->
    BF-B), con el mismo valor: es el ticker con el que se guardan en la tabla si
    entraron por la repesca. Lo usan el sector y el nombre del informe.
    """
    for ticker, fila in empresas:
        alias = alias_clase(ticker, fila.get("Name"))
        if alias and ticker in mapa:
            mapa.setdefault(alias, mapa[ticker])
    return mapa


def leer_nombres(ruta: Path) -> dict:
    """
    {ticker: nombre de la empresa} (columna "Name" del universo) para el
    informe (diseno_funcional.md 9.5): tal cual viene, en EE. UU. en
    mayusculas y abreviado por iShares ("APPLE INC"). Sin nombre, no entra.
    """
    empresas = empresas_universo(ruta)
    nombres = {t: re.sub(r"\s+", " ", str(f.get("Name") or "")).strip() for t, f in empresas}
    return con_alias_clase({t: n for t, n in nombres.items() if n}, empresas)
