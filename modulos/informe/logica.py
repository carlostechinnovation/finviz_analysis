"""
Informe de cada ejecucion semanal (diseno_funcional.md 9.5-9.6):

  - adjunto HTML autocontenido: proyecto, periodo de la ejecucion (primera
    y ultima descarga de empresa), objetivo, los filtros (JavaScript
    embebido: buscador por ticker, "Con 16 puntos o mas", "Ocultar las que
    no tienen dato en esta ejecucion" y "Excluir sectores") y la tabla de
    DETALLE, una fila por ticker, ordenada por la diferencia semanal en
    puntos descendente y reordenable pinchando en la cabecera. Las columnas
    sin ningun dato todavia (p. ej. diff_last_12_months) no salen;
  - cuerpo del email (HTML y texto plano): el resumen ejecutivo, en
    secciones "TITULO: texto" con vinetas.

Colores de la tabla de detalle:
  - puntos >= umbral: escala de verdes, mas intensa cuantos mas puntos (del
    umbral al maximo teorico); por debajo: fondo gris claro;
  - diff_*: rojos si son negativos y verdes si son positivos, mas intensos
    cuanto mayor es |diff|, saturando en analisis.saturacion_diff_pct (el
    semanal en puntos, en analisis.aviso_salto_puntos);
  - dilucion: fondo rojo claro si hay alerta (-99 puntos);
  - empresas sin dato en esta ejecucion (se muestra el ultimo conocido): todo en gris.
"""
import datetime as dt
import math
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from html import escape
from urllib.parse import quote

import pandas as pd

from modulos.analisis.logica import (COLUMNA_CORRELACION, COLUMNA_CORRELACION_N, COLUMNA_CORRELACION_SIGNIFICATIVA,
                                     COLUMNA_DIF_PUNTOS, HORIZONTES, Correlaciones)
from modulos.espacio.logica import texto_tamano
from modulos.universo.sectores import SECTORES_FINVIZ, nombre_sector

BLANCO = (255, 255, 255)
VERDE_CLARO, VERDE_OSCURO = (226, 244, 224), (27, 122, 53)
ROJO_OSCURO = (183, 28, 28)
GRIS_CLARO = "#ececec"
ESTILO_ANTIGUA = f"background:{GRIS_CLARO};color:#555"   # empresa sin dato en esta ejecucion
# Ficha de cada empresa, enlazada desde el ticker de las tablas del cuerpo del email
# (email.url_ficha; en la UE, la de Yahoo) y nombre de la fuente en los textos (email.fuente_ficha)
URL_FICHA_FINVIZ = "https://finviz.com/stock?t={ticker}&p=w"
FUENTE_FICHA_POR_DEFECTO = "Finviz"
COLUMNA_SECTOR = "Sector"
COLUMNA_NOMBRE = "Nombre"
COLUMNA_DILUCION = "Dilución"
# Estado de la dilucion (data-dilucion de la web) -> texto; sin guardar (informes anteriores), vacio
TEXTOS_DILUCION = {"ok": "ok", "alerta": "alerta", "sin_datos": "sin datos"}
ESTILO_ALERTA = "background:#f8d7d4;color:#1a1a1a"
# Cabecera de COLUMNA_CORRELACION en el adjunto: dice lo que mide (diseno_funcional.md 9.7)
CABECERA_CORRELACION = "Correlación Δpuntos semana VS incremento_precio semana siguiente"
MARCA_SIGNIFICATIVA = "*"   # correlacion significativa tras Benjamini-Hochberg
MESES = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")


# ----------------------------------------------------------------- formatos
def _redondear(x: float, decimales: int) -> Decimal:
    return Decimal(repr(float(x))).quantize(Decimal(1).scaleb(-decimales), rounding=ROUND_HALF_UP)


def _vacio(x) -> bool:
    return x is None or (isinstance(x, float) and math.isnan(x)) or pd.isna(x)


def numero(x, decimales: int = 2) -> str:
    """17.256 -> '17,26' (coma decimal, punto de miles). Vacio si no hay dato."""
    if _vacio(x):
        return ""
    texto = f"{_redondear(x, decimales):,.{decimales}f}"
    return texto.replace(",", "_").replace(".", ",").replace("_", ".")


def porcentaje(x) -> str:
    """Siempre con 1 decimal y signo: 3.04 -> '+3,0 %', -0.04 -> '0,0 %'. Vacio si no hay dato."""
    if _vacio(x):
        return ""
    r = _redondear(x, 1)
    if r == 0:
        return "0,0 %"
    return ("+" if r > 0 else "") + numero(float(r), 1) + " %"


def duracion(segundos) -> str:
    if _vacio(segundos):
        return ""
    s = int(round(float(segundos)))
    h, resto = divmod(s, 3600)
    m, s = divmod(resto, 60)
    return f"{h} h {m:02d} min" if h else (f"{m} min {s:02d} s" if m else f"{s} s")


def fecha_corta(x) -> str:
    """'2026-11-27' (o un date/Timestamp) -> '27-nov-2026'."""
    d = pd.Timestamp(x)
    return f"{d.day:02d}-{MESES[d.month - 1]}-{d.year}"


def fecha_hora(texto: str | None) -> str:
    """'2026-11-27T23:00:10' -> '27-nov-2026 23:00'. Raya si no hay dato."""
    if not texto:
        return "—"
    d = pd.Timestamp(texto)
    return f"{fecha_corta(d)} {d:%H:%M}"


def con_signo(x) -> str:
    """Diferencia en puntos: 2 -> '+2,00', -0.25 -> '-0,25'. Vacio si no hay dato."""
    return "" if _vacio(x) else ("+" if x > 0 else "") + numero(x)


# ------------------------------------------------------------------ colores
def _mezcla(a, b, t: float) -> tuple:
    t = min(1.0, max(0.0, t))
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def _hex(rgb) -> str:
    return "#%02x%02x%02x" % rgb


def _texto_sobre(rgb) -> str:
    luminancia = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]
    return "#ffffff" if luminancia < 140 else "#1a1a1a"


def estilo_puntos(puntos, umbral: float, maximo: float) -> tuple[str, str]:
    """(estilo CSS, texto) de la celda de puntos."""
    if _vacio(puntos):
        return "", ""
    if puntos < umbral:
        return f"background:{GRIS_CLARO};color:#555", numero(puntos)
    t = (puntos - umbral) / (maximo - umbral) if maximo > umbral else 1.0
    fondo = _mezcla(VERDE_CLARO, VERDE_OSCURO, t)
    return f"background:{_hex(fondo)};color:{_texto_sobre(fondo)}", numero(puntos)


def es_antigua(fecha, fecha_ejecucion) -> bool:
    """El ultimo dato de la empresa es de una ejecucion anterior a la del informe."""
    return pd.Timestamp(fecha) < pd.Timestamp(fecha_ejecucion)


def _estilo_divergente(valor: float, saturacion: float) -> str:
    """Escala divergente: blanco en 0, verde si > 0 y rojo si < 0, a tope en |valor| >= saturacion."""
    destino = VERDE_OSCURO if valor > 0 else ROJO_OSCURO
    fondo = _mezcla(BLANCO, destino, abs(valor) / saturacion if saturacion else 1.0)
    return f"background:{_hex(fondo)};color:{_texto_sobre(fondo)}"


def estilo_diff(valor, saturacion: float) -> tuple[str, str]:
    """(estilo CSS, texto) de una celda diff_*: verde si > 0, rojo si < 0."""
    if _vacio(valor):
        return "", ""
    return _estilo_divergente(valor, saturacion), porcentaje(valor)


def estilo_dif_puntos(valor, saturacion: float) -> tuple[str, str]:
    """(estilo CSS, texto) de la diferencia semanal en puntos, con los colores de los diff_*."""
    if _vacio(valor):
        return "", ""
    return _estilo_divergente(valor, saturacion), con_signo(valor)


def estilo_correlacion(rho, significativa) -> tuple[str, str]:
    """(estilo CSS, texto) de la celda de correlacion: rho en escala rojo-blanco-verde (saturada en +-1), con * si es significativa."""
    if _vacio(rho):
        return "", ""
    marca = f" {MARCA_SIGNIFICATIVA}" if not _vacio(significativa) and bool(significativa) else ""
    return _estilo_divergente(rho, 1.0), numero(rho) + marca


def nota_correlacion(n, significativa, min_pares: int) -> str:
    """Texto emergente de la celda de correlacion: pares con dato y, si lo es, que es significativa."""
    pares = 0 if _vacio(n) else int(n)
    if pares < min_pares:
        return f"n = {pares} pares (hacen falta {min_pares})"
    if not _vacio(significativa) and bool(significativa):
        return f"n = {pares} pares; significativa tras Benjamini-Hochberg"
    return f"n = {pares} pares; no significativa tras Benjamini-Hochberg"


# ------------------------------------------------------------------ resumen
MERCADO_POR_DEFECTO = "EEUU"   # email.mercado si falta: el proceso de EE. UU. (Russell 3000)


@dataclass
class Resumen:
    """Todo lo que cuenta el informe de una ejecucion."""
    titulo: str                 # nombre del proyecto
    objetivo: str
    fecha: str
    inicio_descargas: str | None
    fin_descargas: str | None
    recuento: dict              # n_universo, n_con_puntos, n_sin_ficha, n_no_procesados
    duraciones: dict            # total_seg, lotes: {n, min, media, max, desv} en segundos
    n_bloqueos: int
    puntos: dict                # estadisticas_puntos
    movimientos: dict           # analisis.movimientos
    correlaciones: Correlaciones
    detalle: pd.DataFrame       # analisis.detalle + corr_puntos_precio
    tamano_dir: int | None
    tamano_tabla: int | None
    umbral: float
    maximo: float
    saturacion: float
    top_n: int = 10
    url_web: str = ""
    avisos: list = field(default_factory=list)
    mercado: str = MERCADO_POR_DEFECTO   # email.mercado: va en el asunto (EEUU o UE)
    url_ficha: str = URL_FICHA_FINVIZ    # email.url_ficha: plantilla con {ticker}
    fuente_ficha: str = FUENTE_FICHA_POR_DEFECTO   # email.fuente_ficha: "Finviz" o "Yahoo"
    sectores: dict = field(default_factory=dict)   # ticker -> codigo de SECTORES_FINVIZ
    nombres: dict = field(default_factory=dict)    # ticker -> nombre de la empresa (columna Name del universo)
    dilucion: dict = field(default_factory=dict)   # ticker -> clave de TEXTOS_DILUCION, de esta ejecucion
    salto: float = 5.0                             # analisis.aviso_salto_puntos
    apuestas: dict = field(default_factory=dict)   # analisis.apuestas_distintas


@dataclass
class Enlace:
    """Celda de tabla con enlace: el texto plano la muestra como texto y el HTML como <a>."""
    texto: str
    url: str

    def __str__(self) -> str:
        return self.texto


class TextoIzquierda(str):
    """Celda de texto: alineada a la izquierda en las tablas del cuerpo (los numeros van a la derecha)."""


def enlace_ficha(ticker: str, plantilla: str = URL_FICHA_FINVIZ) -> Enlace:
    return Enlace(ticker, plantilla.format(ticker=quote(ticker)))


def url_web_tickers(url_web: str, tickers: str) -> str:
    """La web con ?tickers=..., respetando los parametros que ya traiga (p. ej. ?mercado=ue)."""
    return f"{url_web}{'&' if '?' in url_web else '?'}tickers={quote(tickers, safe=',-.')}"


@dataclass
class Vineta:
    """Una linea '- texto' del resumen, con una tabla opcional debajo: (cabeceras, filas)."""
    texto: str
    tabla: tuple | None = None


@dataclass
class Seccion:
    """'TITULO: texto' seguido de sus vinetas."""
    titulo: str
    texto: str = ""
    vinetas: list = field(default_factory=list)


def periodo(r: Resumen) -> str:
    """'de 27-nov-2026 23:00 a 28-nov-2026 04:54' (primera y ultima descarga de empresa)."""
    return f"de {fecha_hora(r.inicio_descargas)} a {fecha_hora(r.fin_descargas)}"


def _celda_html(c) -> str:
    if isinstance(c, Enlace):
        return f'<td><a href="{escape(c.url)}">{escape(c.texto)}</a></td>'
    clase = ' class="t"' if isinstance(c, TextoIzquierda) else ""
    return f"<td{clase}>{escape(str(c))}</td>"


def _tabla_html(cabeceras: list[str], filas: list[list]) -> str:
    th = "".join(f"<th>{escape(c)}</th>" for c in cabeceras)
    cuerpo = "".join("<tr>" + "".join(_celda_html(c) for c in f) + "</tr>" for f in filas)
    return f'<table class="resumen"><tr>{th}</tr>{cuerpo}</table>'


def _filas_movimientos(df: pd.DataFrame, r: "Resumen") -> list[list]:
    return [[enlace_ficha(m.ticker, r.url_ficha), TextoIzquierda(nombre_sector(r.sectores.get(m.ticker))),
             TextoIzquierda(r.nombres.get(m.ticker, "")), numero(m.puntos_antes), numero(m.puntos_ahora),
             con_signo(m.dif_puntos), porcentaje(m.dif_pct)]
            for m in df.itertuples()]


CABECERAS_MOVIMIENTOS = ["Ticker", COLUMNA_SECTOR, COLUMNA_NOMBRE, "Puntos antes", "Puntos ahora", "Dif. puntos",
                         "Dif.% última semana"]


def _texto_correlacion(c: Correlaciones) -> list[str]:
    """Lineas (texto plano) del estudio de correlacion."""
    if not c.suficientes:
        return [f"Datos insuficientes: hay {c.n_ejecuciones} ejecuciones semanales y cada empresa necesita "
                f"{c.min_pares} pares de semanas consecutivas ({c.min_pares + 2} ejecuciones seguidas) para "
                f"calcular su correlación."]
    p, s = c.predictiva, c.simultanea
    lineas = [
        f"Predictiva (variación de los puntos en una semana frente a la del precio la semana siguiente): "
        f"{p['n_empresas']} empresas con datos suficientes; mediana de rho de Spearman "
        f"{numero(p['mediana'])}; {numero(p['pct_positivas'], 1)} % con rho > 0; significativas "
        f"tras Benjamini-Hochberg: {p['n_signif_pos']} positivas y {p['n_signif_neg']} negativas.",
        f"Conjunta (todos los pares de todas las empresas): rho {numero(p['conjunta_rho'])}, "
        f"p = {numero(p['conjunta_p'], 4)}, n = {p['conjunta_n']}.",
        f"Simultánea (misma semana, solo de referencia: varios criterios dependen del precio): mediana "
        f"de rho {numero(s['mediana'])}; conjunta {numero(s['conjunta_rho'])} (n = {s['conjunta_n']}).",
    ]
    return lineas


def _conclusion(c: Correlaciones) -> str:
    if not c.suficientes:
        return ""
    p = c.predictiva
    if p["n_signif_pos"] == 0 and p["n_signif_neg"] == 0 and (_vacio(p["conjunta_p"]) or p["conjunta_p"] >= 0.05):
        return ("Por ahora no hay evidencia de que una subida de la puntuación vaya seguida de una subida "
                "del precio.")
    signo = "positiva" if (p["conjunta_rho"] or 0) > 0 else "negativa"
    return (f"La relación conjunta es {signo}; revisa las empresas significativas (marcadas con "
            f"{MARCA_SIGNIFICATIVA}) en la columna \"{CABECERA_CORRELACION}\" del adjunto.")


def _vinetas_movimientos(r: "Resumen", umbral: str) -> list[Vineta]:
    """
    Top y bottom de la ultima ejecucion frente a la penultima, solo entre las
    empresas con puntos >= umbral en la ultima, cada uno con su tabla debajo.
    """
    mv, n = r.movimientos, r.top_n
    if len(mv["fechas"]) != 2:
        return [Vineta(f"Top {n}: Hace falta una segunda ejecución para comparar."),
                Vineta(f"Bottom {n}: Hace falta una segunda ejecución para comparar.")]
    cab = CABECERAS_MOVIMIENTOS
    entre = f"de {fecha_corta(mv['fechas'][0])} a {fecha_corta(mv['fechas'][1])}"
    vinetas = []
    for nombre, clave, que, ninguna in (
            ("Top", "suben", f"más suben y que ahora tienen >={umbral} puntos", "Ninguna sube."),
            ("Bottom", "bajan", f"más bajan y que continúan con >={umbral} puntos", "Ninguna baja.")):
        df = mv[clave]
        vinetas.append(Vineta(f"{nombre} {len(df)} que {que} ({entre}):",
                              (cab, _filas_movimientos(df, r)))
                       if len(df) else Vineta(f"{nombre} {n} que {que}: {ninguna}"))
    return vinetas


def _vinetas_cruces_y_saltos(r: "Resumen", umbral: str) -> list[Vineta]:
    """
    Empresas que cruzan el umbral entre las dos ultimas ejecuciones (todas) y
    saltos de r.salto puntos o mas de cualquier empresa (los top_n mayores),
    con el estado de la dilucion, que es la causa mas habitual.
    """
    mv = r.movimientos
    if len(mv["fechas"]) != 2:
        return []   # ya lo dicen el top y el bottom
    vinetas = []
    for clave, que in (("entran", f"Entran en >={umbral} puntos"), ("salen", f"Salen de >={umbral} puntos")):
        df = mv[clave]
        vinetas.append(Vineta(f"{que} ({len(df)}):", (CABECERAS_MOVIMIENTOS, _filas_movimientos(df, r)))
                       if len(df) else Vineta(f"{que}: ninguna."))
    saltos, que = mv["saltos"], f"Saltos de {numero(r.salto, 0)} puntos o más, conviene revisarlos"
    if not len(saltos):
        return [*vinetas, Vineta(f"{que}: ninguno.")]
    primeros = saltos.head(r.top_n)
    cuantos = f"{len(saltos)}; se ven los {len(primeros)} mayores" if len(saltos) > len(primeros) else len(saltos)
    filas = [[*fila, TextoIzquierda(TEXTOS_DILUCION.get(r.dilucion.get(t), ""))]
             for t, fila in zip(primeros["ticker"], _filas_movimientos(primeros, r))]
    return [*vinetas, Vineta(f"{que} ({cuantos}):", ([*CABECERAS_MOVIMIENTOS, COLUMNA_DILUCION], filas))]


def campos_encabezado(r: Resumen) -> list[tuple[str, str]]:
    """Encabezado al principio del cuerpo del email (HTML y texto): Proyecto y Objetivo, como (etiqueta, valor)."""
    return [("Proyecto", r.titulo), ("Objetivo", r.objetivo)]


def _vinetas_apuestas(r: "Resumen") -> list[Vineta]:
    """Solo cuando hay semanas suficientes: hasta entonces no se dice nada."""
    a = r.apuestas
    if not a or a["distintas"] is None:
        return []
    return [Vineta(f"Por cómo se mueven sus precios ({a['semanas']} semanas), {a['n']} de las empresas solventes "
                   f"equivalen a unas {numero(a['distintas'], 0)} apuestas distintas.")]


def secciones_resumen(r: Resumen) -> list[Seccion]:
    """Secciones del resumen ejecutivo tras el encabezado, en el orden del email (diseno_funcional.md 9.6)."""
    rc, du, pu = r.recuento, r.duraciones, r.puntos
    umbral = numero(r.umbral, 0)
    lotes = du["lotes"]
    empresas = (f"total={rc['n_universo']} donde {rc['n_con_puntos']} tienen puntos y {rc['n_sin_ficha']} "
                f"no tienen ficha en {r.fuente_ficha}")
    if rc["n_no_procesados"]:
        empresas += f"; {rc['n_no_procesados']} no se llegaron a pedir"
    correlacion = _texto_correlacion(r.correlaciones)
    if _conclusion(r.correlaciones):
        correlacion.append(_conclusion(r.correlaciones))
    secciones = [
        Seccion("EJECUCIÓN", vinetas=[
            Vineta(f"Periodo: {periodo(r)}"),
            Vineta(f"Duración total ({lotes['n']} lotes): {duracion(du['total_seg']) or '—'}."),
            Vineta(f"Estadísticas de lotes: mínima {duracion(lotes['min']) or '—'}, media "
                   f"{duracion(lotes['media']) or '—'}, máxima {duracion(lotes['max']) or '—'}, desviación "
                   f"típica {duracion(lotes['desv']) or '—'}."),
            Vineta(f"Bloqueos del proxy: {r.n_bloqueos}"),
        ]),
        Seccion("EMPRESAS", empresas + "."),
        Seccion("PUNTUACIONES", vinetas=[
            Vineta("Detalle: ver HTML adjunto."),
            Vineta(f"En la última ejecución (sólo empresas >= {umbral} puntos): Mínimo {numero(pu['min'])}, "
                   f"media {numero(pu['media'])}, máximo {numero(pu['max'])}, desviación típica "
                   f"{numero(pu['desv'])} ({pu['n_umbral']} empresas tienen >={umbral} puntos, de "
                   f"{pu['n_total']} empresas disponibles)."),
            Vineta(f"Hay {pu['n_umbral']} empresas (de {pu['n_total']}) que tienen >= {umbral} puntos. "
                   f"--> Sólo nos interesan éstas, que son solventes. El resto no las miro ya."),
            *_vinetas_apuestas(r),
            *_vinetas_movimientos(r, umbral),
            *_vinetas_cruces_y_saltos(r, umbral),
        ]),
        Seccion('CORRELACIÓN "PUNTUACIÓN VS PRECIO"', vinetas=[Vineta(t) for t in correlacion]),
        Seccion("ESPACIO EN DISCO", vinetas=[
            Vineta(f"Carpeta de datos del proceso: {texto_tamano(r.tamano_dir)}"),
            Vineta(f"Tabla en MariaDB (datos + índices, estimación de InnoDB): {texto_tamano(r.tamano_tabla)}."),
        ]),
    ]
    if r.avisos:
        secciones.insert(0, Seccion("AVISOS", vinetas=[Vineta(a) for a in r.avisos]))
    return secciones


CSS = """
body{font-family:Segoe UI,Arial,sans-serif;color:#1a1a1a;background:#ffffff;margin:16px}
h1{font-size:20px;margin:0 0 6px}
h3{font-size:15px;margin:18px 0 6px}p{margin:4px 0;font-size:13px}
ul{margin:2px 0 10px;padding-left:22px;font-size:13px}li{margin:2px 0}
table{border-collapse:collapse;font-size:12px}th,td{border:1px solid #d0d0d0;padding:3px 7px}
th{background:#f3f3f3;text-align:left;position:sticky;top:0}td.n{text-align:right;white-space:nowrap}
table.resumen{margin:4px 0 6px}table.resumen td{text-align:right}table.resumen td:first-child,table.resumen td.t{text-align:left}
.nota{color:#555;font-size:12px}
.encabezado{line-height:1.5;margin:0 0 12px}
.filtro{margin:8px 0;font-size:13px}#buscar{font-size:13px;padding:3px 6px;width:12em}
fieldset.filtro{border:1px solid #d0d0d0}fieldset.filtro label{display:inline-block;margin:3px 15px 3px 0;white-space:nowrap}
.marco{overflow:auto;max-height:80vh;max-width:100%;border:1px solid #d0d0d0}
#detalle th,#detalle td{white-space:nowrap;padding:2px 5px;font-size:12px}
#detalle th button{all:unset;cursor:pointer}#detalle th button:hover{text-decoration:underline}
#detalle th button:focus-visible{outline:2px solid #1a1a1a}
#detalle tr[data-antigua="1"] td{color:#555;font-style:italic}
#detalle td.nombre{max-width:220px;overflow:hidden;text-overflow:ellipsis}
#detalle th.larga{white-space:normal;min-width:170px;max-width:230px}
#detalle th button::after{content:"\\2195";margin-left:4px;color:#767676}
#detalle th[aria-sort=ascending] button::after{content:"\\25B2";color:#1a1a1a}
#detalle th[aria-sort=descending] button::after{content:"\\25BC";color:#1a1a1a}
"""


def _html_vineta(v: Vineta) -> str:
    return f"<li>{escape(v.texto)}" + (_tabla_html(*v.tabla) if v.tabla else "") + "</li>"


def cuerpo_html(r: Resumen) -> str:
    partes = ['<p class="encabezado">' + "<br>".join(f"<b>{escape(e)}:</b> {escape(v)}" for e, v in campos_encabezado(r))
              + "</p>"]
    for s in secciones_resumen(r):
        partes.append(f"<p><b>{escape(s.titulo)}:</b> {escape(s.texto)}</p>")
        if s.vinetas:
            partes.append("<ul>" + "".join(_html_vineta(v) for v in s.vinetas) + "</ul>")
    return (f"<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><title>{escape(asunto(r))}</title>"
            f"<style>{CSS}</style></head><body>{''.join(partes)}</body></html>")


def cuerpo_texto(r: Resumen) -> str:
    salida = [*(f"{e}: {v}" for e, v in campos_encabezado(r)), ""]
    for s in secciones_resumen(r):
        salida.append(f"{s.titulo}: {s.texto}".rstrip())
        for v in s.vinetas:
            salida.append(f"- {v.texto}")
            if v.tabla:
                salida.append("    " + " | ".join(v.tabla[0]))
                salida.extend("    " + " | ".join(str(c) for c in f) for f in v.tabla[1])
        salida.append("")
    return "\n".join(salida).rstrip() + "\n"


def asunto(r: Resumen) -> str:
    """Asunto del informe: lleva el mercado (EEUU o UE) para que se sepa de que universo es."""
    return f"SOLVENCIA - {r.mercado} - Puntos {r.recuento['n_con_puntos']} empresas ({fecha_corta(r.fecha)})"


def asunto_error(mercado: str) -> str:
    """Asunto del aviso de fallo, con el mismo prefijo y el mismo mercado que el informe."""
    return f"SOLVENCIA - {mercado} - ERROR en el proceso de solvencia"


def nombre_adjunto(r: Resumen) -> str:
    return f"finviz_analysis_solvencia_{r.fecha}.html"


# Filtros del adjunto, que se suman: ticker que empieza por lo escrito o nombre
# que lo contiene (sin distinguir mayusculas), casilla "Con N puntos o mas", casilla
# que oculta las empresas sin dato en esta ejecucion y, como en la web, una
# casilla por sector que oculta sus empresas (las de sector desconocido no se
# ocultan nunca). El contador dice cuantas de las buscadas oculta cada filtro,
# para que no parezca que faltan.
JS_FILTROS = """
(function(){
  var caja=document.getElementById('buscar'),cuenta=document.getElementById('cuenta');
  var solventes=document.getElementById('solo_solventes'),sectores=document.getElementById('sectoresExcluidos');
  var antiguas=document.getElementById('ocultar_antiguas');
  var filas=document.querySelectorAll('#detalle tbody tr');
  function filtra(){
    var q=caja.value.trim().toUpperCase(),n=0,viejas=0,pocos=0,porSector=0,excluidos={};
    var marcadas=sectores.querySelectorAll('input:checked');
    for(var j=0;j<marcadas.length;j++)excluidos[marcadas[j].value]=true;
    for(var i=0;i<filas.length;i++){
      var f=filas[i],ver=f.getAttribute('data-ticker').indexOf(q)===0||f.getAttribute('data-nombre').indexOf(q)!==-1;
      if(ver&&antiguas.checked&&f.getAttribute('data-antigua')==='1'){ver=false;viejas++;}
      else if(ver&&solventes.checked&&f.getAttribute('data-solvente')!=='1'){ver=false;pocos++;}
      else if(ver&&excluidos[f.getAttribute('data-sector')]===true){ver=false;porSector++;}
      f.style.display=ver?'':'none';if(ver)n++;
    }
    var ocultas=[];
    if(viejas)ocultas.push(viejas+' sin dato en esta ejecuci\u00f3n');
    if(pocos)ocultas.push(pocos+' por tener menos de '+solventes.value+' puntos');
    if(porSector)ocultas.push(porSector+' por sector excluido');
    cuenta.textContent=n+' de '+filas.length+' empresas'+(ocultas.length?' (ocultas: '+ocultas.join(', ')+')':'');
  }
  caja.addEventListener('input',filtra);solventes.addEventListener('change',filtra);
  antiguas.addEventListener('change',filtra);
  sectores.addEventListener('change',filtra);filtra();
})();
"""


# Orden de la tabla al pinchar en la cabecera. La primera vez, los numeros y la
# fecha van de mayor a menor y los textos de la A a la Z; pinchar otra vez
# invierte el orden. Los textos se comparan sin distinguir mayusculas. Las celdas sin dato van siempre al final y los empates, por
# ticker (las dos reglas de analisis.detalle). Las celdas con data-v se ordenan
# por ese valor (el numero sin redondear, vacio si no hay dato) y el resto por su texto.
JS_ORDEN = """
(function(){
  var cabeceras=document.querySelectorAll('#detalle thead th'),cuerpo=document.querySelector('#detalle tbody');
  function ordena(th){
    var col=th.cellIndex,tipo=th.getAttribute('data-tipo'),actual=th.getAttribute('aria-sort');
    var baja=actual?actual==='ascending':tipo!=='texto';
    var lista=Array.prototype.map.call(cuerpo.rows,function(f){
      var c=f.cells[col],v=c.getAttribute('data-v');
      if(v===null)v=c.textContent;
      return {fila:f,ticker:f.getAttribute('data-ticker'),valor:v===''?null:(tipo==='numero'?parseFloat(v):(tipo==='texto'?v.toUpperCase():v))};
    });
    lista.sort(function(a,b){
      if(a.valor!==b.valor){
        if(a.valor===null)return 1;
        if(b.valor===null)return -1;
        return (a.valor<b.valor?-1:1)*(baja?-1:1);
      }
      return a.ticker<b.ticker?-1:(a.ticker>b.ticker?1:0);
    });
    var trozo=document.createDocumentFragment();
    lista.forEach(function(x){trozo.appendChild(x.fila);});
    cuerpo.appendChild(trozo);
    for(var i=0;i<cabeceras.length;i++)cabeceras[i].removeAttribute('aria-sort');
    th.setAttribute('aria-sort',baja?'descending':'ascending');
  }
  Array.prototype.forEach.call(cabeceras,function(th){
    th.querySelector('button').addEventListener('click',function(){ordena(th);});
  });
})();
"""
COLUMNA_ORDEN_INICIAL = COLUMNA_DIF_PUNTOS   # el orden en que llega analisis.detalle


def _cabecera_ordenable(columna: str, tipo: str) -> str:
    """Celda de cabecera con su boton de ordenar; tipo: "texto", "fecha" o "numero" (ver JS_ORDEN)."""
    orden = ' aria-sort="descending"' if columna == COLUMNA_ORDEN_INICIAL else ""
    larga = ' class="larga"' if len(columna) > 30 else ""   # se parte en varias lineas: no ensancha la columna
    return f'<th data-tipo="{tipo}"{larga}{orden}><button type="button">{escape(columna)}</button></th>'


def _celda_numero(valor, texto: str, estilo: str = "", nota: str = "") -> str:
    """
    Celda numerica: muestra el texto redondeado y guarda en data-v el valor
    con el que se ordena. Sin dato no lleva data-v (JS_ORDEN la toma por vacia
    por su texto) ni style: con miles de celdas vacias, se nota en el tamano.
    """
    exacto = "" if _vacio(valor) else f' data-v="{round(float(valor), 6)!r}"'
    aspecto = f' style="{estilo}"' if estilo else ""
    titulo = f' title="{escape(nota)}"' if nota else ""
    return f'<td class="n"{exacto}{aspecto}{titulo}>{escape(texto)}</td>'


def _con_dato(detalle: pd.DataFrame, columna: str) -> bool:
    return columna in detalle and bool(detalle[columna].notna().any())


def _filtros_html(umbral: str, n_antiguas: int) -> str:
    """Controles de los filtros. autocomplete=off: al recargar, el navegador vuelve a los valores de partida."""
    casillas = "".join(f'<label><input type="checkbox" value="{codigo}" autocomplete="off"> {escape(nombre)}</label>'
                       for codigo, nombre in SECTORES_FINVIZ.items())
    return ('<div class="filtro"><label for="buscar">Buscar ticker o nombre: </label>'
            '<input id="buscar" type="search" autocomplete="off" placeholder="p. ej. AAPL o apple"></div>'
            f'<div class="filtro"><label><input id="solo_solventes" type="checkbox" value="{umbral}" '
            f'autocomplete="off" checked> Con {umbral} puntos o más</label></div>'
            '<div class="filtro"><label><input id="ocultar_antiguas" type="checkbox" autocomplete="off" checked> '
            f'Ocultar las que no tienen dato en esta ejecución ({n_antiguas})</label></div>'
            f'<fieldset id="sectoresExcluidos" class="filtro"><legend>Excluir sectores</legend>{casillas}</fieldset>'
            '<p id="cuenta" class="nota"></p>')


def adjunto_html(r: Resumen) -> str:
    """Pagina autocontenida con la tabla de DETALLE, sus filtros y su cabecera ordenable."""
    # Las columnas sin ningun dato no salen; la diferencia semanal en puntos, siempre: es el orden inicial
    horizontes = [h for h in HORIZONTES if _con_dato(r.detalle, h)]
    con_dilucion = any(t in r.dilucion for t in r.detalle["ticker"])
    con_correlacion = _con_dato(r.detalle, COLUMNA_CORRELACION)
    columnas = {"ticker": "texto", COLUMNA_SECTOR: "texto", COLUMNA_NOMBRE: "texto", "puntos_solvencia": "numero",
                **({COLUMNA_DILUCION: "texto"} if con_dilucion else {}), "fecha": "fecha",
                COLUMNA_DIF_PUNTOS: "numero", **dict.fromkeys(horizontes, "numero"),
                **({CABECERA_CORRELACION: "numero"} if con_correlacion else {})}
    sin_columna = [*([] if con_dilucion else [COLUMNA_DILUCION]), *(h for h in HORIZONTES if h not in horizontes),
                   *([] if con_correlacion else [CABECERA_CORRELACION])]
    filas, n_antiguas = [], 0
    for fila in r.detalle.itertuples(index=False):
        d = fila._asdict()
        enlace = (f'<a href="{escape(url_web_tickers(r.url_web, d["ticker"]))}">{escape(d["ticker"])}</a>'
                  if r.url_web else escape(d["ticker"]))
        estilo, texto = estilo_puntos(d["puntos_solvencia"], r.umbral, r.maximo)
        antigua = es_antigua(d["fecha"], r.fecha)
        n_antiguas += antigua
        if antigua and texto:
            estilo = ESTILO_ANTIGUA
        nota_fecha = ' title="Sin dato en esta ejecución: es el último conocido"' if antigua else ""
        sector = r.sectores.get(d["ticker"])
        solvente = not _vacio(d["puntos_solvencia"]) and d["puntos_solvencia"] >= r.umbral
        sin_sector = "" if sector in SECTORES_FINVIZ else ' data-v=""'   # al ordenar, como las celdas sin dato
        nombre = r.nombres.get(d["ticker"], "")
        celdas = [f"<td>{enlace}</td>", f"<td{sin_sector}>{escape(nombre_sector(sector))}</td>",
                  f'<td class="nombre" title="{escape(nombre)}">{escape(nombre)}</td>',
                  _celda_numero(d["puntos_solvencia"], texto, estilo)]
        if con_dilucion:   # el estado es de esta ejecucion: no se le pone a un dato anterior
            dilucion = None if antigua else r.dilucion.get(d["ticker"])
            aspecto = f' style="{ESTILO_ALERTA}"' if dilucion == "alerta" else ""
            celdas.append(f"<td{aspecto}>{TEXTOS_DILUCION.get(dilucion, '')}</td>")
        celdas.append(f"<td{nota_fecha}>{pd.Timestamp(d['fecha']):%Y-%m-%d}</td>")
        for columna, (estilo, texto) in (
                (COLUMNA_DIF_PUNTOS, estilo_dif_puntos(d[COLUMNA_DIF_PUNTOS], r.salto)),
                *((h, estilo_diff(d[h], r.saturacion)) for h in horizontes)):
            if antigua and texto:
                estilo = ESTILO_ANTIGUA
            celdas.append(_celda_numero(d[columna], texto, estilo))
        if con_correlacion:
            correlacion, significativa = d.get(COLUMNA_CORRELACION), d.get(COLUMNA_CORRELACION_SIGNIFICATIVA)
            estilo, texto = estilo_correlacion(correlacion, significativa)
            celdas.append(_celda_numero(correlacion, texto, estilo, nota_correlacion(
                d.get(COLUMNA_CORRELACION_N), significativa, r.correlaciones.min_pares)))
        filas.append(f'<tr data-ticker="{escape(str(d["ticker"]).upper())}" data-nombre="{escape(nombre.upper())}" '
                     f'data-sector="{sector or ""}" data-solvente="{int(solvente)}" data-antigua="{int(antigua)}">'
                     + "".join(celdas) + "</tr>")
    th = "".join(_cabecera_ordenable(c, tipo) for c, tipo in columnas.items())
    umbral = numero(r.umbral, 0)
    empresas = f"{len(r.detalle) - n_antiguas} empresas con dato en esta ejecución"
    if n_antiguas:
        empresas += f" y {n_antiguas} con un dato anterior"
    leyenda = [
        f"Puntos: gris si < {umbral}; escala de verdes >= {umbral}. Máximo teórico: {numero(r.maximo)}",
        "Diferenciales (diff): variación en % del último dato de cada empresa frente al de hace una semana, "
        f"1, 3, 6, 9 y 12 meses. El semanal va también en puntos ({COLUMNA_DIF_PUNTOS}), porque el % se dispara "
        "con notas cercanas a 0. Colores rojo a verde.",
        "En gris y cursiva: empresas sin dato en esta ejecución. Se muestra el último conocido, con su fecha, y sus "
        "diferenciales son los de entonces.",
        *([f"{COLUMNA_DILUCION}: \"alerta\" = las acciones en circulación crecen un 20 % o más en un año (−99 puntos); "
           "\"sin datos\" = no se pudo comprobar."] if con_dilucion else []),
        *([f"Columnas que aún no salen, por no tener ningún dato: {'; '.join(sin_columna)}."] if sin_columna else []),
        f"{CABECERA_CORRELACION}: rho de Spearman, con todo el histórico de cada empresa, entre la variación "
        "SEMANAL de los puntos y la del precio la SEMANA SIGUIENTE. Colores rojo (negativa), blanco (0) y verde "
        f"(positiva); {MARCA_SIGNIFICATIVA} = significativa tras Benjamini-Hochberg. Requiere al menos "
        f"{r.correlaciones.min_pares} pares de semanas consecutivas ({r.correlaciones.min_pares + 2} ejecuciones "
        "seguidas); al pasar el ratón se ve cuántos tiene.",
    ]
    return (f"<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\">"
            f"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
            f"<title>{escape(asunto(r))}</title><style>{CSS}</style></head><body>"
            f"<h1>PROYECTO: {escape(r.titulo)}</h1>"
            f"<p><b>EJECUCIÓN:</b> {escape(periodo(r))}</p>"
            f"<p><b>OBJETIVO:</b> {escape(r.objetivo)}</p>"
            f"<h3>DETALLE ({empresas})</h3>"
            + "".join(f'<p class="nota">{escape(t)}</p>' for t in leyenda) +
            _filtros_html(umbral, n_antiguas) +
            # marco con scroll: cada empresa ocupa una sola linea aunque la ventana sea estrecha
            f'<div class="marco"><table id="detalle"><thead><tr>{th}</tr></thead>'
            f'<tbody>{"".join(filas)}</tbody></table></div>'
            f"<script>{JS_FILTROS}{JS_ORDEN}</script></body></html>")


def duraciones(lotes: list, inicio: str | None, fin: str | None) -> dict:
    from modulos.analisis.logica import estadisticas
    total = None
    if inicio and fin:
        total = (dt.datetime.fromisoformat(fin) - dt.datetime.fromisoformat(inicio)).total_seconds()
    return {"total_seg": total, "lotes": estadisticas(l.duracion_seg for l in lotes)}
