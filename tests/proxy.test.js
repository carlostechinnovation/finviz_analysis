// Tests del proxy propio (proxy/src, Cloudflare Worker), sin red: conversion
// de la ficha de Finviz al formato que lee docs/logica.js, respuesta segun lo
// que conteste Finviz y el manejador con un fetch simulado.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const L = require("../docs/logica.js");
const Y = require("../docs/yahoo_ue.js");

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
    assert.equal(L.usaProxyPropio(new URLSearchParams("tickers=AAPL")), true);
    assert.equal(L.usaProxyPropio(new URLSearchParams("tickers=AAPL&" + L.PARAM_SIN_PROXY_PROPIO)), false);
    assert.equal(L.usaProxyPropio(new URLSearchParams("mercado=ue")), true);          // tambien Yahoo
    const url = Y.urlEstadisticasYahoo("SAP.DE");
    assert.equal(L.urlProxyPropioYahoo(url), L.URL_PROXY_PROPIO + "?yahoo=" + encodeURIComponent(url));
});

test("logica: el proxy propio va a una ficha por segundo como mucho y minutosEstimados admite su ritmo", () => {
    assert.ok(L.PROXY_PROPIO_MAX_POR_MINUTO <= 60);
    assert.equal(L.minutosEstimados(100, 60), 2);
    assert.equal(L.minutosEstimados(100), Math.ceil(100 / L.PROXY_MAX_POR_MINUTO));   // por defecto, r.jina.ai
});

test("creaLimitador: con separacion espera un tiempo aleatorio entre una tarea y la siguiente", async () => {
    const valores = [0, 1, 0.5];                     // aleatorio(): minimo, maximo y punto medio
    let i = 0;
    const cola = L.creaLimitador(100, 1000, 1, null, { minMs: 40, maxMs: 120, aleatorio: () => valores[i++ % 3] });
    const fines = [], inicios = [];
    const tarea = () => cola.encola(async () => {
        inicios.push(Date.now());
        await new Promise(r => setTimeout(r, 5));
        fines.push(Date.now());
    });
    await Promise.all([tarea(), tarea(), tarea(), tarea()]);
    const esperas = [1, 2, 3].map(k => inicios[k] - fines[k - 1]);
    assert.ok(esperas[0] >= 38 && esperas[0] < 100, "minima: " + esperas[0]);       // 40 ms
    assert.ok(esperas[1] >= 118, "maxima: " + esperas[1]);                          // 120 ms
    assert.ok(esperas[2] >= 78 && esperas[2] < 140, "media: " + esperas[2]);        // 80 ms
});

test("logica: el proxy propio va de uno en uno, con 0,8-2 s de espera, y estima su tiempo", () => {
    assert.equal(L.PROXY_PROPIO_MAX_SIMULTANEAS, 1);
    assert.deepEqual([L.PROXY_PROPIO_ESPERA_MIN_MS, L.PROXY_PROPIO_ESPERA_MAX_MS], [800, 2000]);
    // 9 empresas: 9 fichas + 9..27 SEC + mapeo = 19..37 peticiones.
    assert.deepEqual(L.minutosProxyPropio(L.peticionesEstimadas(9, 9)), { min: 1, max: 2 });
    // Un lote de 100 del proceso semanal: 201..401 peticiones -> 5..17 min.
    assert.deepEqual(L.minutosProxyPropio(L.peticionesEstimadas(100, 100)), { min: 5, max: 17 });
    const sec = "https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/dei/EntityCommonStockSharesOutstanding.json";
    assert.equal(L.urlProxyPropioSEC(sec), L.URL_PROXY_PROPIO + "?sec=" + encodeURIComponent(sec));
});

test("proxy: solo deja pedir a la SEC el mapeo CIK y las series companyconcept", async () => {
    const { urlSecPermitida, respuestaSec } = await carga("ficha.mjs");
    for (const bien of ["https://www.sec.gov/files/company_tickers.json",
                        "https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/us-gaap/CommonStockSharesOutstanding.json",
                        "https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/dei/EntityCommonStockSharesOutstanding.json"]) {
        assert.equal(urlSecPermitida(bien), bien);
    }
    for (const mal of [null, "", "https://www.sec.gov/files/company_tickers.json?x=1",
                       "https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json",
                       "https://evil.com/https://www.sec.gov/files/company_tickers.json",
                       "https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/us-gaap/../x.json",
                       "https://finviz.com/quote.ashx?t=AAPL"]) {
        assert.equal(urlSecPermitida(mal), null, String(mal));
    }
    assert.deepEqual(respuestaSec(200, "{\"a\":1}"), { status: 200, cuerpo: "{\"a\":1}", json: true });
    assert.equal(L.errorDestinoProxy(respuestaSec(404, "").cuerpo), 404);   // etiqueta XBRL que la empresa no usa
    assert.equal(respuestaSec(429, "").status, 429);
});

test("proxy: el manejador de la SEC usa el secreto SEC_USER_AGENT y nunca lo devuelve", async (t) => {
    const { default: worker } = await carga("index.mjs");
    const original = globalThis.fetch;
    t.after(() => { globalThis.fetch = original; });
    const pedidas = [];
    globalThis.fetch = async (url, opciones) => {
        pedidas.push([url, opciones.headers["User-Agent"]]);
        return { status: 200, text: async () => "{\"units\":{\"shares\":[]}}" };
    };
    const sec = "https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/dei/EntityCommonStockSharesOutstanding.json";
    const peticion = () => new Request("https://x.workers.dev/?sec=" + encodeURIComponent(sec));

    const sinSecreto = await worker.fetch(peticion(), {});
    assert.equal(sinSecreto.status, 500);
    assert.equal(pedidas.length, 0);

    const r = await worker.fetch(peticion(), { SEC_USER_AGENT: "Prueba prueba@ejemplo.invalid" });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("Content-Type"), "application/json; charset=utf-8");
    assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
    assert.ok(!(await r.text()).includes("ejemplo.invalid"));
    assert.deepEqual(pedidas, [[sec, "Prueba prueba@ejemplo.invalid"]]);

    const mala = await worker.fetch(new Request("https://x.workers.dev/?sec=" + encodeURIComponent("https://evil.com/x.json")),
                                    { SEC_USER_AGENT: "x" });
    assert.equal(mala.status, 400);
    assert.equal(pedidas.length, 1);
});

// Pagina de estadisticas clave con el marcado de Yahoo (comprobado el 2026-12-23), valores inventados.
const HTML_ESTADISTICAS = "<html><title>Empresa Valuation Measures &amp; Financial Statistics</title><table><thead><tr>" +
    "<th></th><th>Current</th></tr></thead><tbody>" +
    "<tr class=\"yf-1\"><td class=\"yf-1\">Market Cap</td> <td class=\"yf-1\">21.50B </td><td>20.00B</td></tr>" +
    "<tr><td>Trailing P/E</td><td>14.20</td><td>15.00</td></tr>" +
    "<tr><td>Forward P/E</td><td>11.50</td></tr><tr><td>Price/Sales</td><td>2.40</td></tr></tbody></table>" +
    "<section><table><tr><td>Operating Margin  (ttm)</td><td>18.50%</td></tr>" +
    "<tr><td>Current Ratio  (mrq)</td><td>--</td></tr></table></section>" +
    "<table><tr><td>Float <sup>8</sup></td><td>450.5M</td></tr>" +
    "<tr><td>Short % of Float <sup>4</sup></td><td>--</td></tr></table></html>";

test("proxy: docs/yahoo_ue.js lee las estadisticas clave convertidas por el Worker", async () => {
    const { estadisticasATexto } = await carga("yahoo.mjs");
    const texto = estadisticasATexto(HTML_ESTADISTICAS);
    assert.equal(Y.esPaginaEstadisticasYahoo(texto), true);
    assert.deepEqual(Y.extraeEstadisticasYahoo(texto), {
        "Market Cap": "21.50B", "Trailing P/E": "14.20", "Forward P/E": "11.50", "Price/Sales": "2.40",
        "Operating Margin (ttm)": "18.50%", "Current Ratio (mrq)": "--", "Float": "450.5M", "Short % of Float": "--"
    });
    assert.equal(estadisticasATexto("<html><title>Yahoo consent</title><table><tr><td>a</td><td>b</td></tr></table>"), null);
    assert.equal(estadisticasATexto("<table><tr><td>Market Cap</td><td>1B</td>"), null);     // pagina cortada
});

test("proxy: solo deja pedir a Yahoo las tres direcciones que construye docs/yahoo_ue.js", async () => {
    const { urlYahooPermitida } = await carga("yahoo.mjs");
    for (const t of ["SAP.DE", "ITX.MC", "BRK-B"]) {
        for (const url of [Y.urlGraficoYahoo(t), Y.urlSeriesYahoo(t, Date.UTC(2026, 11, 23)), Y.urlEstadisticasYahoo(t)]) {
            assert.equal(urlYahooPermitida(url), url);
        }
    }
    for (const mal of [null, "", "https://finance.yahoo.com/quote/SAP.DE/", Y.urlGraficoYahoo("SAP.DE") + "&x=1",
                       "https://finance.yahoo.com/quote/../x/key-statistics/",
                       "https://evil.com/" + Y.urlEstadisticasYahoo("SAP.DE"),
                       "https://finance.yahoo.com.evil.com/quote/SAP.DE/key-statistics/"]) {
        assert.equal(urlYahooPermitida(mal), null, String(mal));
    }
});

test("proxy: respuestaYahoo segun lo que conteste Yahoo", async () => {
    const { respuestaYahoo } = await carga("yahoo.mjs");
    const grafico = Y.urlGraficoYahoo("X.DE"), pagina = Y.urlEstadisticasYahoo("X.DE");
    assert.deepEqual(respuestaYahoo(grafico, 200, "{\"a\":1}"), { status: 200, cuerpo: "{\"a\":1}", json: true });
    assert.equal(respuestaYahoo(pagina, 200, "<html>consent</html>").status, 502);
    assert.equal(respuestaYahoo(pagina, 200, HTML_ESTADISTICAS).status, 200);
    assert.equal(respuestaYahoo(pagina, 429, "").status, 429);
    const noExiste = respuestaYahoo(grafico, 404,
        "{\"chart\":{\"result\":null,\"error\":{\"description\":\"No data found\"}}}");
    assert.equal(noExiste.status, 200);
    assert.equal(L.errorDestinoProxy(noExiste.cuerpo), 404);
    assert.equal(Y.errorGraficoYahoo(L.extraeJSON(noExiste.cuerpo)), "No data found");
});

test("proxy: el manejador de Yahoo responde con CORS y rechaza otras URL sin pedirlas", async (t) => {
    const { default: worker } = await carga("index.mjs");
    const original = globalThis.fetch;
    t.after(() => { globalThis.fetch = original; });
    const pedidas = [];
    globalThis.fetch = async (url, opciones) => {
        pedidas.push([url, opciones.headers["User-Agent"]]);
        return { status: 200, text: async () => HTML_ESTADISTICAS };
    };
    const pide = (url) => worker.fetch(new Request("https://x.workers.dev/?yahoo=" + encodeURIComponent(url)), {});
    const r = await pide(Y.urlEstadisticasYahoo("SAP.DE"));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
    assert.ok((await r.text()).includes("| Market Cap | 21.50B |"));
    assert.deepEqual(pedidas, [[Y.urlEstadisticasYahoo("SAP.DE"), "finviz_analysis-proxy/1.0"]]);
    assert.equal((await pide("https://finance.yahoo.com/")).status, 400);
    assert.equal(pedidas.length, 1);
    globalThis.fetch = async () => { throw new Error("sin red"); };
    assert.equal((await pide(Y.urlEstadisticasYahoo("SAP.DE"))).status, 503);
});
