/* =========================================================================
   Proxy propio de finviz_analysis (Cloudflare Worker, plan gratuito).
   GET /?t=TICKER -> ficha de Finviz reducida a la tabla de fundamentales y
   el sector (ficha.mjs). Solo pide https://finviz.com/quote.ashx: no sirve
   de proxy para ninguna otra web. Despliegue: proxy/wrangler.toml y
   diseno_informatico.md SS1.
   NOTA DE CODIFICACION: ASCII puro.
   ========================================================================= */
import { CABECERAS, URL_FICHA_FINVIZ, USER_AGENT, normalizaTicker, respuestaFicha } from "./ficha.mjs";

export default {
    async fetch(request) {
        if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CABECERAS });
        if (request.method !== "GET") return new Response("Solo GET", { status: 405, headers: CABECERAS });
        const ticker = normalizaTicker(new URL(request.url).searchParams.get("t"));
        if (!ticker) return new Response("Usa ?t=TICKER", { status: 400, headers: CABECERAS });
        let r;
        try {
            const resp = await fetch(URL_FICHA_FINVIZ + encodeURIComponent(ticker) + "&p=d", {
                headers: { "User-Agent": USER_AGENT }, redirect: "follow"
            });
            r = respuestaFicha(resp.status, await resp.text());
        } catch (e) {
            r = { status: 503, cuerpo: "No se pudo contactar con Finviz: " + (e && e.message) };
        }
        return new Response(r.cuerpo, { status: r.status, headers: CABECERAS });
    }
};
