"""
Ficha de Finviz leida DIRECTAMENTE desde el navegador del proceso semanal, sin
pasar por el proxy r.jina.ai (mejora FA-FINVIZ-DIRECTO de mejoras.json;
diseno_informatico.md 6.2).

Por que: la web estatica (docs/) no puede pedir finviz.com con fetch, porque
Finviz no envia Access-Control-Allow-Origin (CORS), y por eso usa r.jina.ai.
Ese proxy bloquea a veces finviz.com para TODOS sus usuarios anonimos (p. ej.
el 22-dic-2026, de 19:40 a 20:40, por un abuso de terceros) y entonces no hay
ficha. Playwright si puede pedir Finviz, porque no esta sujeto a CORS: aqui
se interceptan las peticiones de la pagina a r.jina.ai/https://finviz.com/...
y se responden con la ficha descargada de Finviz, en el mismo formato
"Clave**Valor**" que devuelve r.jina.ai, para que docs/logica.js
(extraeDatosMarkdown, extraeSector, errorDestinoProxy) no cambie. Las
peticiones a la SEC siguen yendo por r.jina.ai.

Cloudflare, delante de Finviz, responde 403 ("Just a moment...") a Chromium
sin ventana (headless, que se anuncia como HeadlessChrome) y deja pasar a
Chromium con ventana: por eso el lector abre el navegador visible
(lectura.navegador_visible). No se disfraza el navegador. Si la descarga
directa falla de forma transitoria (red, timeout, 408, 429, 5xx), se devuelve
ese estado a la pagina, que reintenta como con el proxy, y el reintento vuelve
a ir directo; si falla de otro modo (reto de Cloudflare, pagina sin tabla), la
peticion sigue su camino normal hacia r.jina.ai (respaldo) y la pagina se
comporta como antes.

Todo lo que no toca Playwright (conversion del HTML y ritmo) es logica pura,
probada en tests/test_finviz_directo.py sin salir a Internet.
"""
import html
import logging
import re
import time
from dataclasses import dataclass, field

logger = logging.getLogger(__name__)

PREFIJO_PROXY = "https://r.jina.ai/"
# Patron de Playwright para las fichas de Finviz pedidas al proxy (descargaDatos en docs/app.js).
PATRON_FICHA = PREFIJO_PROXY + "https://finviz.com/**"
# Cabeceras de la respuesta simulada: la pagina esta en github.io (otro origen).
CABECERAS_RESPUESTA = {"Access-Control-Allow-Origin": "*", "Content-Type": "text/plain; charset=utf-8"}
TIMEOUT_DESCARGA_MS = 30_000

# Enlaces de cabecera de la ficha (sector, industria, pais...): docs/logica.js
# saca el sector del parametro f=sec_<codigo> de su URL (extraeSector).
_RE_CATEGORIA = re.compile(r'<a\s+href="([^"]*)"\s+class="quote-header_category"[^>]*?title="([^"]*)"', re.S)
# Celdas de la tabla de fundamentales (.snapshot-table2): etiqueta y valor.
_RE_PAR = re.compile(r'<div class="snapshot-td-label">(.*?)</div>\s*</td>\s*<td[^>]*>\s*'
                     r'<div class="snapshot-td-content">(.*?)</div>\s*</td>', re.S)
_RE_ETIQUETA_HTML = re.compile(r"<[^>]+>")
_RE_ESPACIOS = re.compile(r"\s+")


def _texto(fragmento: str) -> str:
    """Texto plano de un trozo de HTML, con los espacios juntados."""
    return _RE_ESPACIOS.sub(" ", html.unescape(_RE_ETIQUETA_HTML.sub(" ", fragmento))).strip()


def ficha_a_markdown(pagina: str) -> str | None:
    """
    Ficha de Finviz (HTML) -> texto con el formato de r.jina.ai que entiende
    docs/logica.js: una linea "[Sector](https://finviz.com/...f=sec_x)" por
    enlace de cabecera y una "Etiqueta**Valor**" por celda de la tabla.
    Devuelve None si la pagina no trae la tabla de fundamentales.
    """
    pares = _RE_PAR.findall(pagina)
    if not pares:
        return None
    lineas = [f"[{html.unescape(titulo).strip()}](https://finviz.com{html.unescape(href)})"
              for href, titulo in _RE_CATEGORIA.findall(pagina)]
    for etiqueta, valor in pares:
        etiqueta, valor = _texto(etiqueta), _texto(valor)
        if etiqueta and valor:
            lineas.append(f"{etiqueta}**{valor}**")
    return "\n".join(lineas)


def aviso_error_destino(status: int) -> str:
    """
    Respuesta con la que r.jina.ai avisa de que la web de destino fallo
    (errorDestinoProxy en docs/logica.js): la pagina explica el error igual que
    si hubiera pasado por el proxy. Finviz responde 404 a un ticker inexistente.
    """
    return f"Warning: Target URL returned error {status}\n"


# Estado con el que se avisa a la pagina de un fallo de red o timeout directo:
# un 5xx, que esReintentable (docs/logica.js) considera transitorio.
STATUS_FALLO_RED = 503


def es_transitorio(status: int) -> bool:
    """
    Mismo criterio que esReintentable de docs/logica.js: 408, 429 y 5xx se
    devuelven a la pagina, que reintenta (y el reintento vuelve a ir directo);
    un 429 ademas para su cola PROXY_PAUSA_429_MS.
    """
    return status in (408, 429) or status >= 500


def url_objetivo(url_proxy: str) -> str:
    """URL de Finviz que la pagina pedia al proxy."""
    return url_proxy[len(PREFIJO_PROXY):] if url_proxy.startswith(PREFIJO_PROXY) else url_proxy


@dataclass
class Ritmo:
    """Separacion minima entre dos descargas directas (cortesia con Finviz)."""
    intervalo_s: float
    reloj: object = time.monotonic
    dormir: object = time.sleep
    _ultima: float | None = None

    def esperar(self) -> None:
        ahora = self.reloj()
        if self._ultima is not None:
            falta = self.intervalo_s - (ahora - self._ultima)
            if falta > 0:
                self.dormir(falta)
                ahora += falta
        self._ultima = ahora


@dataclass
class Recuento:
    directas: int = 0           # fichas servidas desde Finviz
    no_existe: int = 0          # Finviz respondio 404 (ticker inexistente)
    transitorios: int = 0       # red, timeout, 408, 429 o 5xx: devueltos a la pagina para que reintente
    al_proxy: int = 0           # fallo no transitorio: la peticion siguio hacia r.jina.ai
    motivos: dict = field(default_factory=dict)   # motivo del envio al proxy -> veces

    def resumen(self) -> str:
        texto = (f"Finviz directo: {self.directas} ficha(s) servidas, {self.no_existe} ticker(s) inexistentes, "
                 f"{self.transitorios} fallo(s) transitorios, {self.al_proxy} al proxy r.jina.ai")
        if self.motivos:
            texto += " (" + "; ".join(f"{m}: {n}" for m, n in self.motivos.items()) + ")"
        return texto


class ServidorFinvizDirecto:
    """
    Manejador de page.route/context.route para PATRON_FICHA: descarga la ficha
    con el contexto del navegador (sus cookies y su User-Agent) y la entrega a
    la pagina; si falla, deja que la peticion siga hacia r.jina.ai.
    """

    def __init__(self, contexto, ritmo: Ritmo):
        self.contexto = contexto
        self.ritmo = ritmo
        self.recuento = Recuento()

    def _al_proxy(self, route, motivo: str) -> None:
        self.recuento.al_proxy += 1
        self.recuento.motivos[motivo] = self.recuento.motivos.get(motivo, 0) + 1
        route.continue_()

    def _transitorio(self, route, objetivo: str, status: int, motivo: str) -> None:
        self.recuento.transitorios += 1
        logger.warning("Finviz directo: %s -> %s; la pagina lo reintentara", objetivo, motivo)
        route.fulfill(status=status, body=f"Finviz directo: {motivo}", headers=CABECERAS_RESPUESTA)

    def __call__(self, route, request) -> None:
        objetivo = url_objetivo(request.url)
        self.ritmo.esperar()
        try:
            resp = self.contexto.request.get(objetivo, timeout=TIMEOUT_DESCARGA_MS)
            status, cuerpo = resp.status, resp.text()
        except Exception as e:  # red o timeout
            self._transitorio(route, objetivo, STATUS_FALLO_RED, f"{type(e).__name__}: {str(e)[:120]}")
            return
        if status == 404:
            self.recuento.no_existe += 1
            route.fulfill(status=200, body=aviso_error_destino(404), headers=CABECERAS_RESPUESTA)
            return
        if es_transitorio(status):
            self._transitorio(route, objetivo, status, f"HTTP {status}")
            return
        texto = ficha_a_markdown(cuerpo) if status == 200 else None
        if texto is None:
            if status != 200:
                motivo = f"HTTP {status}" + (" reto de Cloudflare" if "Just a moment" in cuerpo[:3000] else "")
            else:
                motivo = "sin tabla de fundamentales"
            logger.warning("Finviz directo: %s -> %s; se pide a r.jina.ai", objetivo, motivo)
            self._al_proxy(route, motivo)
            return
        self.recuento.directas += 1
        route.fulfill(status=200, body=texto, headers=CABECERAS_RESPUESTA)
