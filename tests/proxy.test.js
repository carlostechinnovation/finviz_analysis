// Tests del proxy propio (proxy/src, Cloudflare Worker), sin red: conversion
// de la ficha de Finviz al formato que lee docs/logica.js, respuesta segun lo
// que conteste Finviz y el manejador con un fetch simulado.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const L = require("../docs/logica.js");

const carga = (f) => import(pathToFileURL(path.join(__dirname, "..", "proxy", "src", f)).href);

// Las 21 etiquetas que puntua la web (FILTROS de docs/logica.js), con valores inventados
// y el marcado de finviz.com (comprobado el 2026-12-22).
const CAMPOS = {
    "Index": "S&amp;P 500, RUI", "Market Cap": "12.71B", "P/E": "18.89", "Forward P/E": "17.00",
    "P/S": "1.77", "EV/Sales": "2.54", "Current Ratio": "0.65", "Debt/Eq": "1.20", "LT Debt/Eq": "0.90",
    "EPS Y/Y TTM": "<span class=\"color-text is-negative\">-13.15%</span>", "Inst Own": "87.53%",
    "Gross Margin": "41.52%", "Oper. Margin": "14.16%",
    "SMA20": "<span class=\"color-text is-negative\">-5.03%</span>", "Shs Float": "120.39M",
    "Short Float": "7.17%",
    "52W Low": "79.12 <small class=\"text-2xs\"><span class=\"color-text is-positive\">32.64%</span></small>",
    "ATR (14)": "3.11", "RSI (14)": "43.54", "Rel Volume": "0.38", "Perf Half Y": "10.03%",
    "Perf 3Y": "<span class=\"color-text is-negative\">-26.02%</span>", "Price": "105.00"
};

function htmlFicha() {
    const filas = Object.entries(CAMPOS).map(([e, v]) =>
        "<tr class=\"table-dark-row\"><td class=\"snapshot-td2 cursor-pointer\" align=\"left\" data-boxover-html=\"x\">" +
        "<div class=\"snapshot-td-label\">" + e + "</div></td><td class=\"snapshot-td2\" align=\"left\" style=\"\">" +
        "<div class=\"snapshot-td-content\"><b>" + v + "</b></div></td>\n</tr>\n").join("");
    return "<html><body><div class=\"quote-header_categories\">" +
        "<a\n    href=\"/screener/stocks?v=111&amp;f=sec_consumerdefensive\"\n    class=\"quote-header_category\"\n" +
        "    title=\"Consumer Defensive\"\n>\n    Consumer Defensive\n</a>" +
        "<a\n    href=\"/screener/stocks?v=111&amp;f=geo_usa\"\n    class=\"quote-header_category\"\n" +
        "    title=\"USA\"\n>\n    USA\n</a></div>" +
        "<table class=\"js-snapshot-table snapshot-table2\">\n" + filas + "</table></body></html>";
}

test("proxy: fichaATexto da el formato de r.jina.ai", async () => {
    const { fichaATexto } = await carga("ficha.mjs");
    const lineas = fichaATexto(htmlFicha()).split("\n");
    assert.equal(lineas[0], "[Consumer Defensive](https://finviz.com/screener/stocks?v=111&f=sec_consumerdefensive)");
    assert.ok(lineas.includes("Index**S&P 500, RUI**"));
    assert.ok(lineas.includes("EPS Y/Y TTM**-13.15%**"));
    assert.ok(lineas.includes("52W Low**79.12 32.64%**"));
    assert.equal(fichaATexto("<html><title>Just a moment...</title></html>"), null);
});

test("proxy: docs/logica.js lee la ficha convertida (21 etiquetas, sector y numeros)", async () => {
    const { fichaATexto } = await carga("ficha.mjs");
    const texto = fichaATexto(htmlFicha());
    const datos = L.extraeDatosMarkdown(texto);
    assert.equal(L.cuentaConocidos(datos), 21);
    assert.equal(L.extraeSector(texto), "consumerdefensive");
    assert.equal(L.aNumero(datos["52W Low"]), 32.64);
    assert.equal(L.aNumero(datos["EPS Y/Y TTM"]), -13.15);
});

test("proxy: respuestaFicha segun lo que conteste Finviz", async () => {
    const { respuestaFicha } = await carga("ficha.mjs");
    const ok = respuestaFicha(200, htmlFicha());
    assert.equal(ok.status, 200);
    assert.ok(ok.cuerpo.includes("Market Cap**12.71B**"));
    const noExiste = respuestaFicha(404, "Not found");
    assert.equal(noExiste.status, 200);
    assert.equal(L.errorDestinoProxy(noExiste.cuerpo), 404);          // la web lo da por definitivo
    assert.equal(respuestaFicha(200, "<html>otra</html>").status, 502);
    assert.deepEqual(respuestaFicha(403, "<title>Just a moment...</title>"),
                     { status: 403, cuerpo: "Finviz respondio HTTP 403 (reto de Cloudflare)" });
    assert.equal(respuestaFicha(429, "").status, 429);
});

test("proxy: normalizaTicker", async () => {
    const { normalizaTicker } = await carga("ficha.mjs");
    assert.equal(normalizaTicker(" brk-b "), "BRK-B");
    assert.equal(normalizaTicker("SAP.DE"), "SAP.DE");
    for (const malo of [null, "", "../etc", "A B", "https://x.com", "ABCDEFGHIJK"]) {
        assert.equal(normalizaTicker(malo), null, String(malo));
    }
});

test("proxy: el manejador solo pide fichas de Finviz y responde con CORS", async (t) => {
    const { default: worker } = await carga("index.mjs");
    const pedidas = [];
    const original = globalThis.fetch;
    t.after(() => { globalThis.fetch = original; });
    globalThis.fetch = async (url, opciones) => {
        pedidas.push([url, opciones.headers["User-Agent"]]);
        return { status: 200, text: async () => htmlFicha() };
    };
    const r = await worker.fetch(new Request("https://x.workers.dev/?t=clx"));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
    assert.ok((await r.text()).includes("P/E**18.89**"));
    assert.deepEqual(pedidas, [["https://finviz.com/quote.ashx?t=CLX&p=d", "finviz_analysis-proxy/1.0"]]);

    assert.equal((await worker.fetch(new Request("https://x.workers.dev/?t=../etc"))).status, 400);
    assert.equal((await worker.fetch(new Request("https://x.workers.dev/?t=A", { method: "POST" }))).status, 405);
    assert.equal(pedidas.length, 1);                                    // los rechazados no salen a Finviz

    globalThis.fetch = async () => { throw new Error("sin red"); };
    assert.equal((await worker.fetch(new Request("https://x.workers.dev/?t=A"))).status, 503);
});

test("logica: URL del proxy propio y cuando se usa", () => {
    assert.ok(L.URL_PROXY_PROPIO.startsWith("https://") && L.URL_PROXY_PROPIO.endsWith(".workers.dev/"));
    assert.equal(L.urlProxyPropio("BRK-B"), L.URL_PROXY_PROPIO + "?t=BRK-B");
    assert.equal(L.usaProxyPropio(new URLSearchParams("tickers=AAPL"), false), true);
    assert.equal(L.usaProxyPropio(new URLSearchParams("tickers=AAPL&" + L.PARAM_SIN_PROXY_PROPIO), false), false);
    assert.equal(L.usaProxyPropio(new URLSearchParams("mercado=ue"), true), false);   // la UE no usa Finviz
});

test("logica: el proxy propio va a una ficha por segundo como mucho y minutosEstimados admite su ritmo", () => {
    assert.ok(L.PROXY_PROPIO_MAX_POR_MINUTO <= 60);
    assert.equal(L.minutosEstimados(100, 60), 2);
    assert.equal(L.minutosEstimados(100), Math.ceil(100 / L.PROXY_MAX_POR_MINUTO));   // por defecto, r.jina.ai
});
