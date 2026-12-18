"""
Division en sentencias del SQL que crea la tabla (no necesita MariaDB).
"""
from modulos.bd.logica import RUTA_SQL_CREAR, dividir_sentencias


def test_crear_solvencia_son_dos_sentencias_completas():
    sentencias = dividir_sentencias(RUTA_SQL_CREAR.read_text(encoding="utf-8"))
    assert len(sentencias) == 2
    assert sentencias[0].startswith("CREATE SCHEMA")
    assert sentencias[1].startswith("CREATE TABLE") and "ENGINE=InnoDB" in sentencias[1]
    for s in sentencias:
        assert s.count("'") % 2 == 0 and s.count("(") == s.count(")")


def test_punto_y_coma_dentro_de_un_comment_no_corta():
    sql = "-- nota; con punto y coma\nCREATE TABLE t (\n  a INT COMMENT 'uno; dos',\n  b INT\n);  \nSELECT 1;\n"
    assert dividir_sentencias(sql) == ["CREATE TABLE t (\n  a INT COMMENT 'uno; dos',\n  b INT\n)", "SELECT 1"]
