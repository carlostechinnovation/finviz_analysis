"""
Tests de modulos/entorno/progreso.py (pasos, latido y solver de actualizar_entorno.py).
No llaman a conda.
"""
import sys
from pathlib import Path

import pytest

from modulos.entorno import progreso

_DIR_PROYECTO = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("segundos, texto", [(5, "5 s"), (185, "3 min 05 s"), (3720, "1 h 02 min")])
def test_duracion(segundos, texto):
    assert progreso.duracion(segundos) == texto


def test_mientras_dura_la_orden_escribe_que_sigue_trabajando(monkeypatch, capsys):
    monkeypatch.setattr(progreso, "INTERVALO_LATIDO", 0.2)
    codigo = progreso.ejecutar([sys.executable, "-c", "import time; time.sleep(0.9)"], "orden de prueba")
    salida = capsys.readouterr().out
    assert codigo == 0
    assert "orden de prueba sigue trabajando" in salida
    assert "orden de prueba: terminado en" in salida


def test_con_salida_la_ensena_y_la_guarda(capsys):
    """crear_env la necesita para detectar paquetes corruptos en la cache de conda."""
    guardada: list[str] = []
    codigo = progreso.ejecutar([sys.executable, "-c", "print('CondaVerificationError'); raise SystemExit(3)"],
                               "orden de prueba", salida=guardada)
    assert codigo == 3
    assert "CondaVerificationError" in "".join(guardada)
    assert "CondaVerificationError" in capsys.readouterr().out


def test_pasos_numerados_y_resumen_con_duraciones(capsys):
    pasos = progreso.Pasos(2)
    pasos.empezar("uno")
    pasos.empezar("dos")
    pasos.resumen()
    salida = capsys.readouterr().out
    assert "Paso 1/2" in salida and "Paso 2/2" in salida
    assert "1. uno:" in salida and "2. dos:" in salida and "Total:" in salida


@pytest.mark.parametrize("ayuda, pedido, esperado", [
    ("--solver {classic,libmamba}", None, "libmamba"),
    ("--solver {classic,libmamba}", "classic", "classic"),
    ("--solver {classic}", None, None),
    ("sin la opcion", "libmamba", None),
])
def test_solver_libmamba_si_conda_lo_ofrece(monkeypatch, ayuda, pedido, esperado):
    class _Hecho:
        stdout = ayuda
    monkeypatch.setattr(progreso.subprocess, "run", lambda *a, **k: _Hecho())
    assert progreso.solver_elegido("conda", pedido)[0] == esperado


def test_opciones_conda():
    assert progreso.opciones_conda("libmamba", False) == ["--solver", "libmamba"]
    assert progreso.opciones_conda(None, True) == ["-v"]


def test_misma_copia_que_bolsa():
    """bolsa lleva el mismo fichero (soporte/entorno/progreso.py)."""
    otra = _DIR_PROYECTO.parent / "bolsa" / "soporte" / "entorno" / "progreso.py"
    if not otra.exists():
        pytest.skip("bolsa no esta en esta maquina")
    leer = lambda p: p.read_text(encoding="utf-8").replace("\r\n", "\n")  # noqa: E731
    assert leer(otra) == leer(Path(progreso.__file__))
