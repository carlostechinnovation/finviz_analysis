/* =========================================================================
   Proxy propio de finviz_analysis (Cloudflare Worker): datos de Yahoo para el
   modo UE de la web (?mercado=ue; mejora FA-UE-PROXY de mejoras.json). Logica
   pura, sin red.

   Solo se piden las tres direcciones que usa docs/yahoo_ue.js por empresa:
   grafico, series de balance y estadisticas clave. Los dos JSON pasan tal
   cual. La pagina de estadisticas (~930 KB) se reduce a sus tablas en el
   formato de texto de r.jina.ai ("| Etiqueta | Valor |", ~2 KB), para que
   extraeEstadisticasYahoo y esPaginaEstadisticasYahoo no cambien.
   Tests: tests/proxy.test.js. NOTA DE CODIFICACION: ASCII puro.
   ========================================================================= */
import { textoPlano } from "./ficha.mjs";

// Ticker de Yahoo tal como lo deja encodeURIComponent (SAP.DE, ITX.MC, BRK-B).
const TICKER = "[A-Z0-9.\\-]{1,12}";
const RE_GRAFICO = new RegExp("^https://query1\\.finance\\.yahoo\\.com/v8/finance/chart/" + TICKER +
    "\\?range=5y&interval=1d&events=div,split$");
const RE_SERIES = new RegExp("^https://query2\\.finance\\.yahoo\\.com/ws/fundamentals-timeseries/v1/finance/timeseries/" +
    TICKER + "\\?type=[A-Za-z,]{1,2000}&period1=\\d{9,11}&period2=\\d{9,11}$");
const RE_ESTADISTICAS = new RegExp("^https://finance\\.yahoo\\.com/quote/" + TICKER + "/key-statistics/$");

const TITULO_ESTADISTICAS = "Valuation Measures";
const RE_CELDA = /<td[^>]*>([\s\S]*?)<\/td>/g;

/**
 * URL de Yahoo si es una de las tres permitidas, o null.
 * @param {string|null} valor Parametro ?yahoo= de la peticion.
 * @returns {string|null} URL.
 */
export function urlYahooPermitida(valor) {
    const url = String(valor || "");
    return [RE_GRAFICO, RE_SERIES, RE_ESTADISTICAS].some((re) => re.test(url)) ? url : null;
}

/**
 * Pagina de estadisticas clave (HTML) -> texto con el formato de r.jina.ai:
 * la etiqueta y el primer valor (el actual) de cada fila de sus tablas. Se
 * recorre con indexOf, no con una expresion regular sobre toda la pagina: el
 * plan gratuito limita la CPU de cada peticion.
 * @param {string} html Pagina de Yahoo.
 * @returns {string|null} Texto, o null si no trae filas de estadisticas.
 */
export function estadisticasATexto(html) {
    const pagina = String(html);
    const lineas = [];
    let desde = pagina.indexOf("<table");
    while (desde !== -1) {
        const finTabla = pagina.indexOf("</table>", desde);
        if (finTabla === -1) break;
        for (const fila of pagina.slice(desde, finTabla).split("</tr>")) {
            const celdas = [...fila.matchAll(RE_CELDA)].slice(0, 2).map((m) => textoPlano(m[1]));
            if (celdas.length === 2 && celdas[0] && celdas[1]) lineas.push("| " + celdas[0] + " | " + celdas[1] + " |");
        }
        desde = pagina.indexOf("<table", finTabla);
    }
    if (!lineas.some((l) => l.startsWith("| Market Cap |"))) return null;
    return TITULO_ESTADISTICAS + "\n" + lineas.join("\n");
}

/**
 * Respuesta del Worker segun lo que contesto Yahoo.
 *  - 200: el JSON tal cual, o las estadisticas en texto. Sin tablas (pagina de
 *    seguimiento o de consentimiento): 502, y la web reintenta.
 *  - 404 (ticker desconocido): 200 con el aviso de r.jina.ai "Target URL
 *    returned error 404" y el cuerpo de un JSON, donde Yahoo explica el error.
 *  - Cualquier otro estado (403, 429, 5xx...): el mismo, con un texto.
 * @param {string} url URL permitida que se pidio.
 * @param {number} status Estado HTTP de Yahoo.
 * @param {string} cuerpo Cuerpo de Yahoo.
 * @returns {{status:number, cuerpo:string, json:boolean}} Respuesta.
 */
export function respuestaYahoo(url, status, cuerpo) {
    const esPagina = RE_ESTADISTICAS.test(url);
    if (status === 404) {
        const detalle = esPagina ? "" : "\nMarkdown Content:\n" + cuerpo;
        return { status: 200, cuerpo: "Warning: Target URL returned error 404\n" + detalle, json: false };
    }
    if (status !== 200) return { status: status, cuerpo: "Yahoo respondio HTTP " + status, json: false };
    if (!esPagina) return { status: 200, cuerpo: String(cuerpo), json: true };
    const texto = estadisticasATexto(cuerpo);
    return texto === null
        ? { status: 502, cuerpo: "La pagina de Yahoo no trae las estadisticas clave", json: false }
        : { status: 200, cuerpo: texto, json: false };
}
