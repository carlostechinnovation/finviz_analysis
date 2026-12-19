"""
Sector de cada empresa del universo, con los 11 sectores de Finviz: los mismos
codigos y nombres que SECTORES_FINVIZ de docs/logica.js (filtro "Excluir
sectores" de la web; diseno_funcional.md 7.9 y 9.5).

  - EE. UU.: columna "Sector" (GICS) de la cartera del IWV, traducida;
  - UE: columna "Sector Yahoo" de indices_ue.csv, la misma que publica
    docs/sectores_ue.csv (modulos/universo/sectores_ue.py).
"""
import logging
import re
from pathlib import Path

from modulos.universo.logica import alias_clase, empresas_universo

logger = logging.getLogger(__name__)

COLUMNA_GICS, COLUMNA_YAHOO = "Sector", "Sector Yahoo"
# Codigo de Finviz (f=sec_<codigo>) -> nombre visible, en el orden de la web
SECTORES_FINVIZ = {
    "basicmaterials": "Basic Materials",
    "communicationservices": "Communication Services",
    "consumercyclical": "Consumer Cyclical",
    "consumerdefensive": "Consumer Defensive",
    "energy": "Energy",
    "financial": "Financial",
    "healthcare": "Healthcare",
    "industrials": "Industrials",
    "realestate": "Real Estate",
    "technology": "Technology",
    "utilities": "Utilities",
}
SECTOR_DESCONOCIDO = "(desconocido)"   # el mismo texto que la web

# Nombre de sector (en minusculas) -> codigo de Finviz
_CODIGOS = {
    **{nombre.lower(): codigo for codigo, nombre in SECTORES_FINVIZ.items()},
    # GICS, con los nombres de la cartera del IWV (misma traduccion que bolsa)
    "materials": "basicmaterials",
    "communication": "communicationservices",
    "consumer discretionary": "consumercyclical",
    "consumer staples": "consumerdefensive",
    "financials": "financial",
    "health care": "healthcare",
    "information technology": "technology",
    # Yahoo: los nombres de Finviz salvo este
    "financial services": "financial",
}


def codigo_sector(sector: str | None) -> str | None:
    """'Financials' (GICS) o 'Financial Services' (Yahoo) -> 'financial'; None si no se reconoce."""
    return _CODIGOS.get(re.sub(r"\s+", " ", str(sector or "")).strip().lower())


def nombre_sector(codigo: str | None) -> str:
    """'realestate' -> 'Real Estate'; '(desconocido)' si falta o no es uno de los 11."""
    return SECTORES_FINVIZ.get(codigo, SECTOR_DESCONOCIDO)


def sectores(ruta_universo: Path) -> tuple[dict, list]:
    """
    ({ticker: codigo}, [avisos]) del universo. Manda la columna "Sector Yahoo"
    si el fichero la trae (UE) y, si no, "Sector" (GICS, EE. UU.). Las
    empresas sin sector reconocible no entran en el mapa y dejan un aviso.
    """
    mapa, avisos = {}, []
    for ticker, fila in empresas_universo(ruta_universo):
        columna = COLUMNA_YAHOO if COLUMNA_YAHOO in fila else COLUMNA_GICS
        codigo = codigo_sector(fila.get(columna))
        if codigo is None:
            avisos.append(f"{ticker}: sector '{fila.get(columna) or ''}' ({columna}) desconocido")
        else:
            mapa[ticker] = codigo
    return mapa, avisos


def leer_sectores(ruta_universo: Path) -> dict:
    """
    {ticker: codigo} para el informe. Incluye el simbolo con guion de las
    clases partidas (BFB y BF-B), que es con el que se guardan en la tabla si
    entraron por la repesca.
    """
    mapa, avisos = sectores(ruta_universo)
    for aviso in avisos:
        logger.warning(aviso)
    for ticker, fila in empresas_universo(ruta_universo):
        alias = alias_clase(ticker, fila.get("Name"))
        if alias and ticker in mapa:
            mapa.setdefault(alias, mapa[ticker])
    return mapa
