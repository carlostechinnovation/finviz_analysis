/* =========================================================================
   Proxy propio de finviz_analysis (Cloudflare Worker, plan gratuito).
     GET /?t=TICKER  -> ficha de Finviz reducida a la tabla de fundamentales
                        y el sector (ficha.mjs);
     GET /?sec=URL   -> JSON de SEC EDGAR, solo para las URL de
                        URL_SEC_PERMITIDAS (ficha.mjs), con el contacto del
                        secreto SEC_USER_AGENT (wrangler secret put);
     GET /?yahoo=URL -> datos de Yahoo del modo UE, solo para las tres
                        direcciones de urlYahooPermitida (yahoo.mjs).
   No sirve de proxy para ninguna otra web. Despliegue: proxy/wrangler.toml y
   diseno_informatico.md SS1.
   NOTA DE CODIFICACION: ASCII puro.
   ========================================================================= */
import { CABECERAS, URL_FICHA_FINVIZ, USER_AGENT, normalizaTicker, respuestaFicha,
         respuestaSec, urlSecPermitida } from "./ficha.mjs";
import { respuestaYahoo, urlYahooPermitida } from "./yahoo.mjs";

const CABECERAS_JSON = { ...CABECERAS, "Content-Type": "application/json; charset=utf-8" };

/**
 * Responde con el texto y las cabeceras CORS.
 * @param {{status:number, cuerpo:string, json?:boolean}} r Respuesta.
 * @returns {Response} Respuesta HTTP.
 */
function responde(r) {
    return new Response(r.cuerpo, { status: r.status, headers: r.json ? CABECERAS_JSON : CABECERAS });
}

/**
 * Ficha de Finviz de un ticker.
 * @param {string} ticker Ticker validado.
 * @returns {Promise<Response>} Respuesta.
 */
async function ficha(ticker) {
    try {
        const resp = await fetch(URL_FICHA_FINVIZ + encodeURIComponent(ticker) + "&p=d", {
            headers: { "User-Agent": USER_AGENT }, redirect: "follow"
        });
        return responde(respuestaFicha(resp.status, await resp.text()));
    } catch (e) {
        return responde({ status: 503, cuerpo: "No se pudo contactar con Finviz: " + (e && e.message) });
    }
}

/**
 * JSON de SEC EDGAR de una URL permitida.
 * @param {string} url URL validada.
 * @param {Object} env Entorno del Worker (secreto SEC_USER_AGENT).
 * @returns {Promise<Response>} Respuesta.
 */
async function sec(url, env) {
    const contacto = env && env.SEC_USER_AGENT;
    if (!contacto) return responde({ status: 500, cuerpo: "Falta el secreto SEC_USER_AGENT del Worker" });
    try {
        const resp = await fetch(url, { headers: { "User-Agent": contacto, "Accept": "application/json" } });
        return responde(respuestaSec(resp.status, await resp.text()));
    } catch (e) {
        return responde({ status: 503, cuerpo: "No se pudo contactar con la SEC: " + (e && e.message) });
    }
}

/**
 * Grafico, series o estadisticas clave de Yahoo de una URL permitida.
 * @param {string} url URL validada.
 * @returns {Promise<Response>} Respuesta.
 */
async function yahoo(url) {
    try {
        const resp = await fetch(url, { headers: { "User-Agent": USER_AGENT }, redirect: "follow" });
        return responde(respuestaYahoo(url, resp.status, await resp.text()));
    } catch (e) {
        return responde({ status: 503, cuerpo: "No se pudo contactar con Yahoo: " + (e && e.message) });
    }
}

export default {
    async fetch(request, env) {
        if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CABECERAS });
        if (request.method !== "GET") return responde({ status: 405, cuerpo: "Solo GET" });
        const parametros = new URL(request.url).searchParams;
        if (parametros.has("sec")) {
            const url = urlSecPermitida(parametros.get("sec"));
            return url ? sec(url, env) : responde({ status: 400, cuerpo: "URL de la SEC no permitida" });
        }
        if (parametros.has("yahoo")) {
            const url = urlYahooPermitida(parametros.get("yahoo"));
            return url ? yahoo(url) : responde({ status: 400, cuerpo: "URL de Yahoo no permitida" });
        }
        const ticker = normalizaTicker(parametros.get("t"));
        return ticker ? ficha(ticker) : responde({ status: 400, cuerpo: "Usa ?t=TICKER, ?sec=URL o ?yahoo=URL" });
    }
};
