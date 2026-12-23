/* =========================================================================
   Proxy propio de finviz_analysis (Cloudflare Worker): logica pura, sin red.

   La web (docs/) no puede pedir finviz.com con fetch, porque Finviz no envia
   Access-Control-Allow-Origin (CORS). Este Worker pide la ficha de un ticker
   a Finviz y devuelve SOLO lo que la web necesita, con CORS abierto: los
   enlaces de cabecera (sector, industria, pais...) y la tabla de
   fundamentales (.snapshot-table2), en el mismo formato de texto que devolvia
   r.jina.ai ("[Sector](url)" y "Etiqueta**Valor**"), para que docs/logica.js
   (extraeDatosMarkdown, extraeSector, errorDestinoProxy) no cambie. Unos 2 KB
   por empresa en vez de los ~380 KB de la pagina (diseno_informatico.md SS1;
   mejora FA-PROXY-PROPIO de mejoras.json).

   Tambien entrega a la web los datos de SEC EDGAR para la dilucion (?sec=URL),
   porque la SEC limita a r.jina.ai (HTTP 429 durante 10 minutos, comprobado el
   2026-12-23): solo dos tipos de URL (URL_SEC_PERMITIDAS), con el contacto que
   exige la SEC en el User-Agent, guardado como secreto del Worker
   (SEC_USER_AGENT), nunca en el repositorio.

   Se separa de index.mjs para probarlo con node --test (tests/proxy.test.js).
   NOTA DE CODIFICACION: ASCII puro, como docs/app.js y docs/logica.js.
   ========================================================================= */

export const URL_FICHA_FINVIZ = "https://finviz.com/quote.ashx?t=";
// Se identifica como lo que es: no se hace pasar por un navegador.
export const USER_AGENT = "finviz_analysis-proxy/1.0";
// Tickers de Finviz: letras, numeros, punto y guion (p. ej. BRK-B).
const RE_TICKER = /^[A-Z0-9.\-]{1,10}$/;

// Las unicas URL de la SEC que se piden: el mapeo ticker -> CIK y la serie
// XBRL de una etiqueta de una empresa (las de XBRL_TAGS_SHARES en docs/logica.js).
const URL_SEC_PERMITIDAS = [
    /^https:\/\/www\.sec\.gov\/files\/company_tickers\.json$/,
    /^https:\/\/data\.sec\.gov\/api\/xbrl\/companyconcept\/CIK\d{10}\/(us-gaap|dei)\/[A-Za-z]{1,120}\.json$/
];

export const CABECERAS = {
    "Access-Control-Allow-Origin": "*",
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store"
};

const RE_CATEGORIA = /<a\s+href="([^"]*)"\s+class="quote-header_category"[^>]*?title="([^"]*)"/g;
const RE_PAR = /<div class="snapshot-td-label">([\s\S]*?)<\/div>\s*<\/td>\s*<td[^>]*>\s*<div class="snapshot-td-content">([\s\S]*?)<\/div>\s*<\/td>/g;

const ENTIDADES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&nbsp;": " " };

/**
 * Ticker valido en mayusculas, o null.
 * @param {string|null} valor Parametro ?t= de la peticion.
 * @returns {string|null} Ticker.
 */
export function normalizaTicker(valor) {
    const t = String(valor || "").trim().toUpperCase();
    return RE_TICKER.test(t) ? t : null;
}

/**
 * Texto plano de un trozo de HTML, con los espacios juntados.
 * @param {string} fragmento HTML.
 * @returns {string} Texto.
 */
export function textoPlano(fragmento) {
    return String(fragmento)
        .replace(/<[^>]+>/g, " ")
        .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTIDADES[e])
        .replace(/\s+/g, " ")
        .trim();
}

/**
 * Ficha de Finviz (HTML) -> texto con el formato de r.jina.ai.
 * @param {string} html Pagina de la ficha.
 * @returns {string|null} Texto, o null si no trae la tabla de fundamentales.
 */
export function fichaATexto(html) {
    const pares = [...String(html).matchAll(RE_PAR)];
    if (!pares.length) return null;
    const lineas = [...String(html).matchAll(RE_CATEGORIA)].map(
        (m) => "[" + textoPlano(m[2]) + "](https://finviz.com" + textoPlano(m[1]).replace(/ /g, "") + ")");
    for (const m of pares) {
        const etiqueta = textoPlano(m[1]), valor = textoPlano(m[2]);
        if (etiqueta && valor) lineas.push(etiqueta + "**" + valor + "**");
    }
    return lineas.join("\n");
}

/**
 * Respuesta del Worker segun lo que contesto Finviz.
 *  - 200 con tabla: 200 con la ficha en texto.
 *  - 404 (ticker inexistente): 200 con el aviso de r.jina.ai "Target URL
 *    returned error 404", que la web ya trata como definitivo.
 *  - 200 sin tabla: 502 (la web lo pide entonces a r.jina.ai).
 *  - Cualquier otro estado (403, 429, 5xx...): el mismo, con un texto.
 * @param {number} status Estado HTTP de Finviz.
 * @param {string} html Cuerpo de Finviz.
 * @returns {{status:number, cuerpo:string}} Respuesta.
 */
export function respuestaFicha(status, html) {
    if (status === 404) return { status: 200, cuerpo: "Warning: Target URL returned error 404\n" };
    if (status !== 200) {
        const reto = String(html).slice(0, 3000).includes("Just a moment") ? " (reto de Cloudflare)" : "";
        return { status: status, cuerpo: "Finviz respondio HTTP " + status + reto };
    }
    const texto = fichaATexto(html);
    return texto === null
        ? { status: 502, cuerpo: "La pagina de Finviz no trae la tabla de fundamentales" }
        : { status: 200, cuerpo: texto };
}

/**
 * URL de la SEC si es una de las permitidas, o null.
 * @param {string|null} valor Parametro ?sec= de la peticion.
 * @returns {string|null} URL.
 */
export function urlSecPermitida(valor) {
    const url = String(valor || "");
    return URL_SEC_PERMITIDAS.some((re) => re.test(url)) ? url : null;
}

/**
 * Respuesta del Worker segun lo que contesto la SEC.
 *  - 200: el JSON tal cual.
 *  - 404 (la empresa no usa esa etiqueta XBRL): 200 con el aviso de r.jina.ai
 *    "Target URL returned error 404", que la web ya trata como definitivo.
 *  - Cualquier otro estado (403, 429, 5xx...): el mismo, con un texto.
 * @param {number} status Estado HTTP de la SEC.
 * @param {string} cuerpo Cuerpo de la SEC.
 * @returns {{status:number, cuerpo:string, json:boolean}} Respuesta.
 */
export function respuestaSec(status, cuerpo) {
    if (status === 200) return { status: 200, cuerpo: String(cuerpo), json: true };
    if (status === 404) return { status: 200, cuerpo: "Warning: Target URL returned error 404\n", json: false };
    return { status: status, cuerpo: "SEC respondio HTTP " + status, json: false };
}
