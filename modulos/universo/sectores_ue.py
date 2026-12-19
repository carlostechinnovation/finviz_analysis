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

La traduccion al codigo de Finviz es la de modulos/universo/sectores.py. Las
filas sin sector reconocible se avisan y no se escriben: la web muestra
(desconocido).
"""
import argparse
import csv
import logging
import sys
from pathlib import Path

from modulos.configuracion.logica import RAIZ, cargar_configuracion
from modulos.universo.sectores import sectores

logger = logging.getLogger(__name__)

RUTA_CONFIG_UE = RAIZ / "config" / "configuracion_ue.yml"
RUTA_SALIDA = RAIZ / "docs" / "sectores_ue.csv"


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
