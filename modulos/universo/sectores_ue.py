"""
Sectores de las empresas del universo UE para la web (modo ?mercado=ue,
diseno_informatico.md 14.3).

Yahoo no da el sector en las tres peticiones de la ficha UE, asi que la web lo
lee de docs/sectores_ue.csv (TICKER|SECTOR, con los codigos de
SECTORES_FINVIZ de docs/logica.js). Este modulo lo genera desde la columna
"Sector Yahoo" del universo UE (permanentes/indices_ue.csv, copia del de
bolsa). Se lanza a mano cada vez que cambia el universo:

    python -m modulos.universo.sectores_ue
    python -m modulos.universo.sectores_ue --config config/configuracion_ue.yml --salida docs/sectores_ue.csv

Los sectores de Yahoo son los de Finviz salvo "Financial Services", que en
Finviz es "Financial".
"""
import argparse
import csv
import logging
import re
import sys
from pathlib import Path

from modulos.configuracion.logica import RAIZ, cargar_configuracion
from modulos.universo.logica import filas_universo, normalizar_ticker

logger = logging.getLogger(__name__)

RUTA_CONFIG_UE = RAIZ / "config" / "configuracion_ue.yml"
RUTA_SALIDA = RAIZ / "docs" / "sectores_ue.csv"
COLUMNA_SECTOR = "Sector Yahoo"
# Sector de Yahoo -> codigo de Finviz (f=sec_<codigo>). Los 11 de SECTORES_FINVIZ.
CODIGOS_SECTOR = {
    "Basic Materials": "basicmaterials",
    "Communication Services": "communicationservices",
    "Consumer Cyclical": "consumercyclical",
    "Consumer Defensive": "consumerdefensive",
    "Energy": "energy",
    "Financial Services": "financial",
    "Healthcare": "healthcare",
    "Industrials": "industrials",
    "Real Estate": "realestate",
    "Technology": "technology",
    "Utilities": "utilities",
}


def codigo_sector(sector_yahoo: str) -> str | None:
    """'Financial Services' -> 'financial'; None si no es uno de los 11 sectores."""
    return CODIGOS_SECTOR.get(re.sub(r"\s+", " ", str(sector_yahoo or "")).strip())


def sectores(ruta_universo: Path) -> tuple[dict, list]:
    """
    ({ticker: codigo}, [avisos]) del universo UE. Las filas sin sector
    reconocible se avisan y no se escriben: la web muestra (desconocido).
    """
    mapa, avisos = {}, []
    for f in filas_universo(ruta_universo):
        t = normalizar_ticker(f.get("Ticker"))
        if not t or str(f.get("Asset Class", "Equity")).strip().lower() != "equity":
            continue
        codigo = codigo_sector(f.get(COLUMNA_SECTOR))
        if codigo is None:
            avisos.append(f"{t}: sector de Yahoo '{f.get(COLUMNA_SECTOR, '')}' desconocido")
            continue
        mapa[t] = codigo
    return mapa, avisos


def escribir(mapa: dict, salida: Path) -> None:
    """CSV con separador '|', cabecera TICKER|SECTOR y un ticker por linea, ordenado."""
    with open(salida, "w", encoding="utf-8", newline="\n") as f:
        w = csv.writer(f, delimiter="|", lineterminator="\n")
        w.writerow(["TICKER", "SECTOR"])
        for t in sorted(mapa):
            w.writerow([t, mapa[t]])


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--config", default=str(RUTA_CONFIG_UE), help="configuracion del modo UE (rutas.universo_csv)")
    p.add_argument("--salida", default=str(RUTA_SALIDA))
    a = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    config = cargar_configuracion(a.config, con_secretos=False)
    mapa, avisos = sectores(config.ruta("universo_csv"))
    for aviso in avisos:
        logger.warning(aviso)
    escribir(mapa, Path(a.salida))
    logger.info("%d empresas en %s (%d avisos)", len(mapa), a.salida, len(avisos))
    return 0


if __name__ == "__main__":
    sys.exit(main())
