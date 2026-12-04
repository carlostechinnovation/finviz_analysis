"""
Crea o actualiza el entorno conda 'finvizanalysis' del proceso semanal
(diseno_informatico.md 9) y deja todo listo para la tarea programada:

  1. conda env create / conda env update con entorno.yml;
  2. Chromium de Playwright DENTRO del entorno (modulos/lector/navegador.py),
     para que lo encuentre tambien el usuario SYSTEM de la tarea programada;
  3. comprueba que cada dependencia se importa y que Chromium arranca;
  4. guarda la ruta del Python del entorno en config/python_exe.txt, que lee
     _python_env.bat.

Progreso (modulos/entorno/progreso.py, el mismo fichero que en bolsa): pasos
numerados con su duracion, una linea cada 30 s mientras conda o pip trabajan
(con el solver classic, 'Solving environment' estaba muchos minutos sin
escribir nada) y el solver libmamba si esta instalado.

Termina con codigo 1 si algo falla. Se ejecuta con el Python 'base' de conda:

    python actualizar_entorno.py                   # crea o actualiza
    python actualizar_entorno.py --detalle         # ademas, registro de conda (-v)
    python actualizar_entorno.py --solver classic  # sin libmamba
"""
import argparse
import shutil
import subprocess
import sys
from pathlib import Path

from modulos.entorno.progreso import Pasos, avisar, ejecutar, opciones_conda, solver_elegido
from modulos.lector.navegador import variables_de_entorno

NOMBRE_ENV = "finvizanalysis"
RAIZ = Path(__file__).resolve().parent
ENTORNO_YML = RAIZ / "entorno.yml"
FICHERO_PYTHON = RAIZ / "config" / "python_exe.txt"
MODULOS = ["numpy", "scipy", "pandas", "yaml", "sqlalchemy", "pymysql", "playwright", "pytest"]
PRUEBA_CHROMIUM = ("from playwright.sync_api import sync_playwright\n"
                   "with sync_playwright() as p:\n"
                   "    b = p.chromium.launch(headless=True); b.close()\n")


def buscar_conda() -> str:
    """Ruta de conda: el PATH o las rutas habituales de Anaconda/Miniconda en Windows."""
    en_path = shutil.which("conda")
    if en_path:
        return en_path
    casa = Path.home()
    for c in (casa / "anaconda3" / "Scripts" / "conda.exe", casa / "miniconda3" / "Scripts" / "conda.exe",
              Path(r"C:\ProgramData\anaconda3\Scripts\conda.exe"),
              Path(r"C:\ProgramData\miniconda3\Scripts\conda.exe")):
        if c.exists():
            return str(c)
    sys.exit("[entorno] ERROR: no encuentro 'conda'. Abre 'Anaconda Prompt' y repite.")


def python_del_entorno(conda: str) -> Path | None:
    """Python del entorno si existe (busca su carpeta en 'conda env list')."""
    salida = subprocess.run([conda, "env", "list"], capture_output=True, text=True).stdout
    for linea in salida.splitlines():
        partes = linea.split()
        if partes and partes[0] == NOMBRE_ENV:
            exe = Path(partes[-1]) / "python.exe"
            return exe if exe.exists() else None
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=f"Crea o actualiza el entorno conda {NOMBRE_ENV}")
    parser.add_argument("--detalle", action="store_true", help="registro detallado de conda (-v)")
    parser.add_argument("--solver", choices=["libmamba", "classic"],
                        help="solver de conda (por defecto libmamba si esta instalado)")
    args = parser.parse_args(argv)

    pasos = Pasos(4)
    pasos.empezar("localizar conda y el entorno")
    conda = buscar_conda()
    python = python_del_entorno(conda)
    orden = "update" if python else "create"
    solver, motivo = solver_elegido(conda, args.solver)
    avisar(f"conda  : {conda}")
    avisar(f"Solver : {solver or 'el de la configuracion de conda'} ({motivo})")
    avisar(f"Entorno: {python.parent if python else 'no existe todavia: se crea'}")

    pasos.empezar(f"conda env {orden} {NOMBRE_ENV} (resolver, descargar e instalar)")
    avisar("'Solving environment' y la seccion pip pueden estar un rato sin escribir nada;\n"
           "  cada 30 s sale una linea con lo que lleva.")
    if ejecutar([conda, "env", orden, "-f", str(ENTORNO_YML), *opciones_conda(solver, args.detalle)],
                f"conda env {orden}") != 0:
        print("[entorno] AVISO: conda devolvio error; se comprueba igualmente el resultado")
    python = python_del_entorno(conda)
    if python is None:
        print(f"[entorno] ERROR: no existe el entorno '{NOMBRE_ENV}' tras conda env {orden}")
        pasos.resumen()
        return 1

    entorno = variables_de_entorno()
    pasos.empezar("Chromium de Playwright dentro del entorno")
    ejecutar([str(python), "-m", "playwright", "install", "chromium"], "playwright install chromium",
             env=entorno)

    pasos.empezar("comprobar que cada dependencia se importa y que Chromium arranca")
    fallos = []
    for m in MODULOS:
        ok = subprocess.run([str(python), "-c", f"import {m}"], capture_output=True).returncode == 0
        print(f"[entorno]   import {m}: {'OK' if ok else 'FALLA'}", flush=True)
        if not ok:
            fallos.append(m)
    arranca = subprocess.run([str(python), "-c", PRUEBA_CHROMIUM], env=entorno,
                             capture_output=True).returncode == 0
    print(f"[entorno]   Chromium arranca: {'OK' if arranca else 'FALLA'}", flush=True)
    if not arranca:
        fallos.append("Chromium (no arranca)")
    FICHERO_PYTHON.parent.mkdir(exist_ok=True)
    FICHERO_PYTHON.write_text(str(python), encoding="utf-8")
    pasos.resumen()
    if fallos:
        print("[entorno] ERROR: fallan " + ", ".join(fallos))
        return 1
    print(f"[entorno] OK: {python}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
