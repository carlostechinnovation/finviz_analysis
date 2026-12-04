"""
Progreso visible de actualizar_entorno.py: pasos numerados con su duración,
una línea cada 30 s mientras conda o pip trabajan y el solver libmamba si
está instalado.

Por qué: con el solver classic de conda, 'Solving environment' puede estar
muchos minutos sin escribir nada, y la sección pip de entorno.yml igual
(conda solo enseña la salida de pip al terminar); parecía colgado
(2026-12-04). libmamba resuelve lo mismo mucho antes.

Fichero IDÉNTICO en bolsa (soporte/entorno/progreso.py) y finviz_analysis
(modulos/entorno/progreso.py); los dos proyectos son independientes. Solo
biblioteca estándar: actualizar_entorno.py lo importa desde el Python 'base'.
"""
import codecs
import locale
import subprocess
import sys
import threading
import time

INTERVALO_LATIDO = 30          # segundos entre dos líneas de "sigue trabajando"
PREFIJO = "[entorno]"


def avisar(texto: str = "") -> None:
    print(f"{PREFIJO} {texto}" if texto else "", flush=True)


def duracion(segundos: float) -> str:
    """'45 s', '3 min 05 s', '1 h 02 min'."""
    s = int(round(segundos))
    if s < 60:
        return f"{s} s"
    if s < 3600:
        return f"{s // 60} min {s % 60:02d} s"
    return f"{s // 3600} h {(s % 3600) // 60:02d} min"


def solver_elegido(conda: str, pedido: str | None = None) -> tuple[str | None, str]:
    """
    Solver para 'conda env create/update' y el motivo, para mostrarlo:
    libmamba si conda lo ofrece (conda >= 22.11 con conda-libmamba-solver),
    salvo que se pida classic. None = el de la configuración de conda.
    """
    ayuda = subprocess.run([conda, "env", "update", "--help"],
                           capture_output=True, text=True).stdout or ""
    admite_opcion = "--solver" in ayuda
    if pedido == "classic":
        return ("classic" if admite_opcion else None), "pedido con --solver classic"
    if admite_opcion and "libmamba" in ayuda:
        return "libmamba", "instalado; resuelve mucho antes que el classic"
    if pedido == "libmamba":
        avisar("AVISO: se pidió libmamba pero este conda no lo ofrece; sigo con el de por defecto.")
    return None, "libmamba no disponible: se usa el de la configuración de conda (suele tardar)"


def opciones_conda(solver: str | None, detalle: bool) -> list[str]:
    """Opciones para 'conda env create/update': solver y, con detalle, el registro de conda (-v)."""
    return (["--solver", solver] if solver else []) + (["-v"] if detalle else [])


def ejecutar(cmd: list[str], que: str, env: dict | None = None,
             salida: list[str] | None = None) -> int:
    """
    Lanza cmd con su salida en pantalla y, mientras dura, escribe cada
    INTERVALO_LATIDO segundos la hora y el tiempo que lleva. Con 'salida' (una
    lista), además guarda en ella lo que escribe la orden, para mirarlo
    después (p. ej. paquetes corruptos en la caché de conda).
    """
    avisar("$ " + subprocess.list2cmdline([str(c) for c in cmd]))
    inicio = time.monotonic()
    fin = threading.Event()

    def latir():
        while not fin.wait(INTERVALO_LATIDO):
            print(f"\n{PREFIJO} {time.strftime('%H:%M:%S')} {que} sigue trabajando "
                  f"({duracion(time.monotonic() - inicio)})...", flush=True)

    hilo = threading.Thread(target=latir, daemon=True)
    hilo.start()
    try:
        if salida is None:
            codigo = subprocess.run(cmd, env=env).returncode
        else:
            codigo = _ejecutar_copiando(cmd, env, salida)
    finally:
        fin.set()
        hilo.join()
    avisar(f"{que}: terminado en {duracion(time.monotonic() - inicio)} (código {codigo})")
    return codigo


def _ejecutar_copiando(cmd: list[str], env: dict | None, salida: list[str]) -> int:
    """Como subprocess.run, pero copia la salida a pantalla a medida que llega y la guarda."""
    decodificador = codecs.getincrementaldecoder(locale.getpreferredencoding(False))(errors="replace")
    proceso = subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    while True:
        trozo = proceso.stdout.read1(4096)
        if not trozo:
            break
        texto = decodificador.decode(trozo)
        salida.append(texto)
        sys.stdout.write(texto)
        sys.stdout.flush()
    return proceso.wait()


class Pasos:
    """Pasos numerados ('Paso 2/4 (14:02:10): ...') con su duración y un resumen al final."""

    def __init__(self, total: int):
        self.total, self.hechos, self._actual = total, [], None

    def empezar(self, titulo: str) -> None:
        self._cerrar()
        self._actual = (titulo, time.monotonic())
        print(flush=True)
        avisar(f"Paso {len(self.hechos) + 1}/{self.total} ({time.strftime('%H:%M:%S')}): {titulo}")

    def _cerrar(self) -> None:
        if self._actual:
            titulo, inicio = self._actual
            self.hechos.append((titulo, time.monotonic() - inicio))
            self._actual = None

    def resumen(self) -> None:
        self._cerrar()
        print(flush=True)
        avisar("Duración de cada paso:")
        for i, (titulo, segundos) in enumerate(self.hechos, 1):
            print(f"    {i}. {titulo}: {duracion(segundos)}", flush=True)
        avisar(f"Total: {duracion(sum(s for _, s in self.hechos))}")
