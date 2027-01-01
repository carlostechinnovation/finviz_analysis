// Tests del modo UE (docs/yahoo_ue.js y ?mercado= de docs/logica.js): lectura
// de las tres respuestas de Yahoo, indicadores con las velas, ficha con las
// etiquetas de Finviz, dilucion ajustada por splits, sectores y estimacion de
// peticiones. Respuestas sinteticas con el formato real (comprobado el
// 2026-12-13 con SAP.DE y SAN.MC): ningun test sale a Internet.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const L = require("../docs/logica.js");
const Y = require("../docs/yahoo_ue.js");

const DOCS = path.join(__dirname, "..", "docs");
const DIA_MS = 86400000;

// Pagina de estadisticas clave tal como la devuelve r.jina.ai (recortada; valores inventados).
const ESTADISTICAS =
    "Title: Empresa (EMP.DE) Valuation Measures & Financial Statistics\n\n" +
    "Markdown Content:\n" +
    "### Valuation Measures\n\n" +
    "|  | Current | 9/30/2026 | 6/30/2026 |\n" +
    "| --- | --- | --- | --- |\n" +
    "| Market Cap | 21.50B | 20.00B | 19.00B |\n" +
    "| Enterprise Value | 22.00B | 21.00B | 20.00B |\n" +
    "| Trailing P/E | 14.20 | 15.00 | 16.00 |\n" +
    "| Forward P/E | 11.50 | 12.00 | 13.00 |\n" +
    "| Price/Sales | 2.40 | 2.50 | 2.60 |\n" +
    "| Enterprise Value/Revenue | 2.10 | 2.20 | 2.30 |\n\n" +
    "### Financial Highlights\n" +
    "Profit Margin 12.00%\n" +
    "Operating Margin (ttm)18.50%\n" +
    "Revenue (ttm)10.00B\n" +
    "Gross Profit (ttm)4.00B\n" +
    "Quarterly Earnings Growth (yoy)-3.10%\n" +
    "Total Debt/Equity (mrq)45.00%\n" +
    "Current Ratio (mrq)1.60\n" +
    "Book Value Per Share (mrq)25.30\n" +
    "Shares Outstanding 5 500M\n" +
    "Float 8 450.5M\n" +
    "% Held by Institutions 1 52.10%\n" +
    "Short % of Float 4--\n" +
    "*   8 A company's float is a measure of the number of shares available for trading.\n";

// Pagina de seguimiento que Yahoo devuelve a veces en lugar de las estadisticas (SAN.MC, 2026-12-13).
const PAGINA_SEGUIMIENTO =
    "Title: https://pbs.yahoo.com/setuid\n\nURL Source: https://finance.yahoo.com/quote/SAN.MC/key-statistics/\n\n" +
    "Markdown Content:\nA 1x1 image, likely be a tacker probe\n";

/** Grafico de Yahoo con n velas diarias que suben de 100 en pasos de "paso". */
function grafico(n, paso, extra) {
    const inicio = Date.UTC(2021, 0, 4) / 1000;
    const ts = [], close = [], high = [], low = [], volume = [];
    for (let i = 0; i < n; i++) {
        ts.push(inicio + i * 86400);
        const c = 100 + i * paso;
        close.push(c); high.push(c + 1); low.push(c - 1); volume.push(1000);
    }
    return Object.assign({
        chart: { result: [{ meta: { symbol: "EMP.DE" }, timestamp: ts,
            indicators: { quote: [{ close: close, high: high, low: low, open: close.slice(), volume: volume }] } }],
            error: null }
    }, extra || {});
}

/** Respuesta de fundamentals-timeseries con las series dadas: {tipo: [[fecha, valor], ...]}. */
function respuestaSeries(series) {
    return { timeseries: { result: Object.keys(series).map(tipo => ({
        meta: { symbol: ["EMP.DE"], type: [tipo] },
        [tipo]: series[tipo].map(([fecha, val]) => ({ asOfDate: fecha, reportedValue: { raw: val, fmt: "" } }))
    })), error: null } };
}

test("URLs de Yahoo: grafico de 5 anios con splits, series de balance y estadisticas", () => {
    assert.equal(Y.urlGraficoYahoo("SAP.DE"),
        "https://query1.finance.yahoo.com/v8/finance/chart/SAP.DE?range=5y&interval=1d&events=div,split");
    const ahora = Date.UTC(2026, 11, 13);
    const url = Y.urlSeriesYahoo("SAP.DE", ahora);
    assert.match(url, /^https:\/\/query2\.finance\.yahoo\.com\/ws\/fundamentals-timeseries\/v1\/finance\/timeseries\/SAP\.DE\?type=/);
    for (const c of Y.CONCEPTOS_SERIES_YAHOO) {
        assert.ok(url.includes("quarterly" + c) && url.includes("annual" + c), c);
    }
    for (const t of Y.TIPOS_RESULTADOS_YAHOO) assert.ok(url.includes(t), t);
    const p1 = Number(/period1=(\d+)/.exec(url)[1]), p2 = Number(/period2=(\d+)/.exec(url)[1]);
    assert.equal(p2, ahora / 1000 + 86400);
    assert.ok(Math.abs((p2 - p1) / (365.25 * 86400) - Y.ANIOS_SERIES_YAHOO) < 0.01);
    assert.equal(Y.urlEstadisticasYahoo("ITX.MC"), "https://finance.yahoo.com/quote/ITX.MC/key-statistics/");
    assert.equal(Y.urlFichaYahoo("ITX.MC"), "https://finance.yahoo.com/quote/ITX.MC/");
});

test("errorGraficoYahoo: ticker inexistente (404 de Yahoo) y grafico correcto", () => {
    const json = L.extraeJSON('Warning: Target URL returned error 404: Not Found\n\nMarkdown Content:\n' +
        '{"chart":{"result":null,"error":{"code":"Not Found","description":"No data found, symbol may be delisted"}}}');
    assert.equal(Y.errorGraficoYahoo(json), "No data found, symbol may be delisted");
    assert.equal(Y.errorGraficoYahoo(grafico(3, 1)), null);
    assert.equal(Y.errorGraficoYahoo(null), null);
});

test("velasYahoo: en orden de fecha y sin las velas sin cierre (madrugada europea)", () => {
    const g = grafico(4, 1);
    const q = g.chart.result[0].indicators.quote[0];
    q.close[3] = null;   // la ultima sesion llega con volumen pero sin Close
    q.high[1] = null;
    const velas = Y.velasYahoo(g);
    assert.equal(velas.length, 3);
    assert.deepEqual(velas.map(v => v.close), [100, 101, 102]);
    assert.ok(isNaN(velas[1].high));
    assert.ok(velas[0].ms < velas[2].ms);
    assert.deepEqual(Y.velasYahoo({ chart: { result: null } }), []);
});

test("splitsYahoo: factor numerador/denominador y sin los splits 1x1", () => {
    const g = grafico(2, 1, {});
    g.chart.result[0].events = { splits: {
        "1": { date: 1700000000, numerator: 2, denominator: 1, splitRatio: "2:1" },
        "2": { date: 1600000000, numerator: 1, denominator: 1 },
        "3": { date: 1650000000, numerator: 1, denominator: 10 }
    } };
    assert.deepEqual(Y.splitsYahoo(g), [{ ms: 1650000000000, factor: 0.1 }, { ms: 1700000000000, factor: 2 }]);
    assert.deepEqual(Y.splitsYahoo(grafico(2, 1)), []);
});

test("seriesYahoo: puntos {end, val} por tipo, sin series vacias ni valores raros", () => {
    const json = respuestaSeries({
        quarterlyStockholdersEquity: [["2026-06-30", 100], ["2026-09-30", 110]],
        annualLongTermDebt: []
    });
    json.timeseries.result[0].quarterlyStockholdersEquity.push(null, { asOfDate: "2026-12-31", reportedValue: {} });
    assert.deepEqual(Y.seriesYahoo(json), {
        quarterlyStockholdersEquity: [{ end: "2026-06-30", val: 100 }, { end: "2026-09-30", val: 110 }]
    });
    assert.deepEqual(Y.seriesYahoo(null), {});
});

test("esPaginaEstadisticasYahoo: distingue la pagina buena de la de seguimiento", () => {
    assert.equal(Y.esPaginaEstadisticasYahoo(ESTADISTICAS), true);
    assert.equal(Y.esPaginaEstadisticasYahoo(PAGINA_SEGUIMIENTO), false);
});

test("extraeEstadisticasYahoo: tabla de valoracion, valores pegados, llamadas de nota y '--'", () => {
    const e = Y.extraeEstadisticasYahoo(ESTADISTICAS);
    assert.equal(e["Market Cap"], "21.50B");                     // primera columna = actual
    assert.equal(e["Trailing P/E"], "14.20");
    assert.equal(e["Enterprise Value/Revenue"], "2.10");
    assert.equal(e["Operating Margin (ttm)"], "18.50%");
    assert.equal(e["Quarterly Earnings Growth (yoy)"], "-3.10%");
    assert.equal(e["Float"], "450.5M");                           // "Float 8 450.5M": 8 es la nota
    assert.equal(e["% Held by Institutions"], "52.10%");
    assert.equal(e["Short % of Float"], "--");                    // "4--": nota 4 y sin dato
    assert.equal(Object.keys(e).length, Y.ETIQUETAS_ESTADISTICAS_YAHOO.length);
    assert.ok(Object.keys(e).length >= Y.MIN_ESTADISTICAS_YAHOO);
    assert.deepEqual(Y.extraeEstadisticasYahoo(PAGINA_SEGUIMIENTO), {});
});

test("extraeEstadisticasYahoo: un valor de una cifra sin nota no se confunde con la nota", () => {
    const e = Y.extraeEstadisticasYahoo("Float 1.09B\nCurrent Ratio (mrq) 2\n");
    assert.equal(e["Float"], "1.09B");
    assert.equal(e["Current Ratio (mrq)"], "2");
});

test("indicadores: SMA20, RSI de Wilder, ATR, volumen relativo, rentabilidades y minimo", () => {
    const cierres = [];
    for (let i = 0; i < 30; i++) cierres.push(100 + i);
    // Media de 110..129 = 119.5; ultimo 129 -> +7.95 %
    assert.ok(Math.abs(Y.distanciaMediaPct(cierres, 20) - 100 * (129 / 119.5 - 1)) < 1e-9);
    assert.ok(isNaN(Y.distanciaMediaPct(cierres.slice(0, 5), 20)));

    assert.equal(Y.rsiWilder(cierres, 14), 100);                  // solo subidas
    assert.equal(Y.rsiWilder(new Array(20).fill(50), 14), 50);    // plano
    assert.ok(isNaN(Y.rsiWilder(cierres.slice(0, 14), 14)));
    // Alterna +2 y -1 y acaba en subida. Con alpha = 1/14, en regimen: subida media
    // 2/(2-a) y bajada media (1-a)/(2-a) -> cociente 2/(1-a) = 28/13 -> RSI = 100*28/41.
    const zigzag = [100];
    for (let i = 1; i < 400; i++) zigzag.push(zigzag[i - 1] + (i % 2 ? 2 : -1));
    assert.ok(Math.abs(Y.rsiWilder(zigzag, 14) - 100 * 28 / 41) < 1e-6);

    const velas = cierres.map(c => ({ high: c + 1, low: c - 1, close: c, volume: 1000 }));
    // Rango verdadero de cada vela: max(2, |c+1-(c-1)|, |c-1-(c-1)|) = 2
    assert.equal(Y.atrMedio(velas, 14), 2);
    velas[velas.length - 1].volume = 3000;
    // Media de las ultimas 3 (1000, 1000, 3000) = 1666.7 -> 1.8
    assert.ok(Math.abs(Y.volumenRelativo(velas, 3) - 1.8) < 1e-9);

    assert.ok(Math.abs(Y.rentabilidadSesionesPct(cierres, 10) - 100 * (129 / 119 - 1)) < 1e-9);
    assert.ok(isNaN(Y.rentabilidadSesionesPct(cierres, 30)));
    const m = Y.minimoSesiones(velas, 5);                         // lows 124..128
    assert.equal(m.minimo, 124);
    assert.ok(Math.abs(m.pct - 100 * (129 / 124 - 1)) < 1e-9);
});

test("LT Debt/Eq: ultimo balance, con respaldo de concepto, y negativo con fondos propios negativos", () => {
    const s = Y.seriesYahoo(respuestaSeries({
        quarterlyLongTermDebtAndCapitalLeaseObligation: [["2026-06-30", 50], ["2026-09-30", 60]],
        annualLongTermDebtAndCapitalLeaseObligation: [["2025-12-31", 40]],
        quarterlyStockholdersEquity: [["2026-09-30", 200]]
    }));
    assert.equal(Y.deudaLargoPlazoSobreFondos(s), 0.3);
    const respaldo = Y.seriesYahoo(respuestaSeries({
        annualLongTermDebt: [["2025-12-31", 30]], annualCommonStockEquity: [["2025-12-31", -60]]
    }));
    assert.equal(Y.deudaLargoPlazoSobreFondos(respaldo), -0.5);
    assert.ok(isNaN(Y.deudaLargoPlazoSobreFondos({})));
});

test("Gross Margin: beneficio bruto / ingresos; sin dato en bancos (bruto = ingresos)", () => {
    assert.equal(Y.margenBrutoPct({ "Gross Profit (ttm)": "4.00B", "Revenue (ttm)": "10.00B" }), 40);
    assert.ok(isNaN(Y.margenBrutoPct({ "Gross Profit (ttm)": "49.63B", "Revenue (ttm)": "49.63B" })));
    assert.ok(isNaN(Y.margenBrutoPct({ "Gross Profit (ttm)": "--", "Revenue (ttm)": "10.00B" })));
});

test("fichaYahoo: etiquetas de Finviz que puntua logica.js, con Short Float N/A (0 puntos)", () => {
    const series = Y.seriesYahoo(respuestaSeries({
        quarterlyLongTermDebtAndCapitalLeaseObligation: [["2026-09-30", 2e9]],
        quarterlyStockholdersEquity: [["2026-09-30", 10e9]]
    }));
    const velas = Y.velasYahoo(grafico(800, 0.1));
    const datos = Y.fichaYahoo(velas, series, Y.extraeEstadisticasYahoo(ESTADISTICAS));
    assert.equal(datos["Debt/Eq"], "0.45");                       // 45 % de Yahoo -> 0.45
    assert.equal(datos["LT Debt/Eq"], "0.20");
    assert.equal(datos["Gross Margin"], "40.00%");
    assert.equal(datos["EPS Y/Y TTM"], "-3.10%");
    assert.equal(datos["Price"], String(velas[velas.length - 1].close));
    assert.equal(datos["Short Float"], undefined);
    assert.match(datos["52W Low"], /^\d+\.\d\d \d+\.\d\d%$/);
    // Todas las etiquetas de los filtros salvo Short Float son reconocibles
    assert.equal(L.cuentaConocidos(datos), L.ORDEN.length - 1);
    for (const codigo of L.ORDEN) {
        const ev = L.evaluaFiltro(datos, codigo);
        if (codigo === "sh_short_u10") {
            assert.equal(ev.estado, "na");
            assert.equal(L.puntosCasilla(codigo, ev), 0);
        } else {
            assert.notEqual(ev.estado, "na", codigo + ": " + ev.texto);
        }
    }
    assert.equal(L.textoPrecio(datos), datos["Price"]);
});

test("fichaYahoo: sin velas ni estadisticas no inventa datos", () => {
    assert.deepEqual(Y.fichaYahoo([], {}, {}), {});
});

test("dilucion: un split 2x1 no es dilucion; una emision del 25 % si", () => {
    const series = Y.seriesYahoo(respuestaSeries({
        quarterlyOrdinarySharesNumber: [["2025-09-30", 100e6], ["2026-09-30", 200e6]]
    }));
    const hoy = Date.UTC(2026, 11, 13);
    const sinAjuste = Y.dilucionYahoo(series, [], hoy);
    assert.equal(Math.round(sinAjuste.pct), 100);
    assert.ok(L.hayAlertaDilucion(sinAjuste));                    // sin el split: falso positivo
    const split = [{ ms: Date.UTC(2026, 2, 1), factor: 2 }];
    assert.equal(Y.accionesAjustadas(series, split)[0].val, 200e6);
    const ajustada = Y.dilucionYahoo(series, split, hoy);
    assert.equal(Math.round(ajustada.pct), 0);
    assert.ok(!L.hayAlertaDilucion(ajustada));

    const emision = Y.seriesYahoo(respuestaSeries({
        annualOrdinarySharesNumber: [["2024-12-31", 80e6], ["2025-12-31", 100e6]]
    }));
    const d = Y.dilucionYahoo(emision, [], hoy);
    assert.equal(Math.round(d.pct), 25);
    assert.ok(L.hayAlertaDilucion(d));
});

test("dilucion: respaldo con ShareIssued y sin datos -> null (sin_datos)", () => {
    const series = Y.seriesYahoo(respuestaSeries({ annualShareIssued: [["2024-12-31", 100], ["2025-12-31", 101]] }));
    assert.equal(Math.round(Y.dilucionYahoo(series, [], Date.UTC(2026, 11, 13)).pct), 1);
    assert.equal(Y.dilucionYahoo({}, [], Date.UTC(2026, 11, 13)), null);
    assert.equal(L.estadoDilucion(null), "sin_datos");
});

test("peticionesEstimadasYahoo: 3 por ficha y 2 por dilucion solo si la ficha esta en cache", () => {
    assert.deepEqual(Y.peticionesEstimadasYahoo(10, 10), { min: 30, max: 30 });
    assert.deepEqual(Y.peticionesEstimadasYahoo(0, 4), { min: 8, max: 8 });
    assert.deepEqual(Y.peticionesEstimadasYahoo(0, 0), { min: 0, max: 0 });
});

test("parseaSectoresUE y docs/sectores_ue.csv: solo codigos de SECTORES_FINVIZ", () => {
    assert.deepEqual(Y.parseaSectoresUE("TICKER|SECTOR\nsap.de|Technology\nmal\n\nITX.MC|consumercyclical\n"),
        { "SAP.DE": "technology", "ITX.MC": "consumercyclical" });
    const mapa = Y.parseaSectoresUE(fs.readFileSync(path.join(DOCS, Y.FICHERO_SECTORES_UE), "utf8"));
    const validos = new Set(L.SECTORES_FINVIZ.map(s => s.codigo));
    assert.ok(Object.keys(mapa).length > 1000, "el universo UE tiene unas 1.500 empresas");
    for (const t of Object.keys(mapa)) {
        assert.match(t, /^[A-Z0-9-]+\.(DE|PA|MC|MI|VI|AS|BR|LS|IR|HE|AT|TL|RG|VS)$/, t);
        assert.ok(validos.has(mapa[t]), t + ": " + mapa[t]);
    }
});

test("parseaMercado: eeuu por defecto, ue, mayusculas y valores desconocidos", () => {
    assert.deepEqual(L.parseaMercado(null), { mercado: L.MERCADO_EEUU, desconocido: null });
    assert.deepEqual(L.parseaMercado(" UE "), { mercado: L.MERCADO_UE, desconocido: null });
    assert.deepEqual(L.parseaMercado("eeuu"), { mercado: L.MERCADO_EEUU, desconocido: null });
    assert.deepEqual(L.parseaMercado("asia"), { mercado: L.MERCADO_EEUU, desconocido: "asia" });
});

test("index.html y app.js: yahoo_ue.js entre logica.js y app.js, y fuente elegida por ?mercado=", () => {
    const html = fs.readFileSync(path.join(DOCS, "index.html"), "utf8");
    const i = (s) => html.indexOf('<script src="' + s + '"></script>');
    assert.ok(i("logica.js") >= 0 && i("logica.js") < i("yahoo_ue.js") && i("yahoo_ue.js") < i("app.js"));
    assert.match(html, /id="mercado"/);
    const app = fs.readFileSync(path.join(DOCS, "app.js"), "utf8");
    assert.match(app, /const FUENTE = esMercadoUE \? FUENTE_YAHOO_UE : FUENTE_FINVIZ;/);
    assert.match(app, /descargaFicha: descargaFichaYahoo,/);
    assert.match(app, /compruebaDilucion: compruebaDilucionYahoo,/);
    assert.match(app, /prefijoCache: MERCADO_UE \+ "\|",/);
    // Las marcas data-* de la fila de puntos son las mismas en los dos mercados (interfaz publica)
    assert.equal((app.match(/function celdaPuntos\(/g) || []).length, 1);
});

test("cuentaEstadisticasConDato: una pagina casi sin datos (ML.PA) no llega al minimo sin las series", () => {
    assert.equal(Y.cuentaEstadisticasConDato(Y.extraeEstadisticasYahoo(ESTADISTICAS)),
                 Y.ETIQUETAS_ESTADISTICAS_YAHOO.length - 1);           // todas menos Short Float
    const michelin = "| Market Cap | 21.37B |\n| Trailing P/E | 14.26 |\n| Forward P/E | -- |\n" +
        "Operating Margin (ttm)--\nRevenue (ttm)--\nGross Profit (ttm)--\nTotal Debt/Equity (mrq)--\n" +
        "Current Ratio (mrq)--\nBook Value Per Share (mrq)--\nFloat 8--\n% Held by Institutions 1--\n";
    const est = Y.extraeEstadisticasYahoo(michelin);
    assert.ok(Object.keys(est).length >= Y.MIN_ESTADISTICAS_YAHOO);   // el formato es bueno...
    assert.equal(Y.cuentaEstadisticasConDato(est), 2);                // ...pero solo 2 con dato
    assert.ok(Y.cuentaEstadisticasConDato(est) < Y.MIN_FUNDAMENTALES_YAHOO);
    const app = fs.readFileSync(path.join(DOCS, "app.js"), "utf8");
    assert.match(app, /conDato < MIN_FUNDAMENTALES_YAHOO/);
});

// Cuentas de una empresa que Yahoo publica en las series y no en la pagina (ITX.MC, 2026-12-23); valores inventados.
const SERIES_COMPLETAS = {
    trailingOperatingRevenue: [["2025-07-31", 900], ["2026-07-31", 1000]],
    trailingGrossProfit: [["2026-07-31", 580]],
    trailingOperatingIncome: [["2025-07-31", 500], ["2026-07-31", 200]],
    quarterlyNetIncomeCommonStockholders: [["2025-07-31", 100], ["2026-04-30", 90], ["2026-07-31", 107]],
    quarterlyTotalDebt: [["2026-07-31", 60]], annualTotalDebt: [["2026-01-31", 50]],
    quarterlyStockholdersEquity: [["2026-07-31", 200]],
    quarterlyCurrentAssets: [["2026-07-31", 150]], quarterlyCurrentLiabilities: [["2026-07-31", 100]],
    quarterlyOrdinarySharesNumber: [["2026-07-31", 50]]
};

test("completaEstadisticasYahoo: calcula con las series lo que la pagina deja en '--'", () => {
    const est = { "Market Cap": "184.28B", "Trailing P/E": "27.92", "Forward P/E": "25.17", "Price/Sales": "4.35",
        "Enterprise Value/Revenue": "4.22", "Operating Margin (ttm)": "--", "Revenue (ttm)": "--",
        "Gross Profit (ttm)": "--", "Quarterly Earnings Growth (yoy)": "--", "Total Debt/Equity (mrq)": "--",
        "Current Ratio (mrq)": "--", "Book Value Per Share (mrq)": "--", "% Held by Institutions": "--", "Float": "--" };
    const r = Y.completaEstadisticasYahoo(est, Y.seriesYahoo(respuestaSeries(SERIES_COMPLETAS)));
    assert.equal(r.est["Operating Margin (ttm)"], "20.00%");       // la fecha mas reciente, no la de 2025
    assert.equal(r.est["Quarterly Earnings Growth (yoy)"], "7.00%");
    assert.equal(r.est["Total Debt/Equity (mrq)"], "30.00%");
    assert.equal(r.est["Current Ratio (mrq)"], "1.50");
    assert.equal(r.est["Book Value Per Share (mrq)"], "4.00");
    assert.equal(Y.margenBrutoPct(r.est).toFixed(2), "58.00");
    assert.equal(r.est["Float"], "--");                            // no hay serie: sigue sin dato
    assert.equal(r.calculadas.length, 7);
    assert.equal(est["Current Ratio (mrq)"], "--");                // no toca la entrada
    assert.ok(Y.cuentaEstadisticasConDato(est) < Y.MIN_FUNDAMENTALES_YAHOO);
    assert.ok(Y.cuentaEstadisticasConDato(r.est) >= Y.MIN_FUNDAMENTALES_YAHOO);
});

test("completaEstadisticasYahoo: lo que publica Yahoo manda, y sin series no inventa", () => {
    const est = Y.extraeEstadisticasYahoo(ESTADISTICAS);
    const r = Y.completaEstadisticasYahoo(est, Y.seriesYahoo(respuestaSeries(SERIES_COMPLETAS)));
    assert.deepEqual(r, { est: est, calculadas: [] });
    assert.deepEqual(Y.completaEstadisticasYahoo({ "Float": "--" }, {}), { est: { "Float": "--" }, calculadas: [] });
});

test("completaEstadisticasYahoo: un banco (sin pasivo corriente) sigue sin Debt/Equity", () => {
    const banco = Object.assign({}, SERIES_COMPLETAS);
    delete banco.quarterlyCurrentAssets;
    delete banco.quarterlyCurrentLiabilities;
    const r = Y.completaEstadisticasYahoo({ "Total Debt/Equity (mrq)": "--" }, Y.seriesYahoo(respuestaSeries(banco)));
    assert.equal(r.est["Total Debt/Equity (mrq)"], "--");
    assert.equal(r.est["Current Ratio (mrq)"], undefined);
    assert.equal(r.est["Book Value Per Share (mrq)"], "4.00");
});

test("series: cocientes en la misma fecha y crecimiento solo sobre un beneficio positivo", () => {
    const s = Y.seriesYahoo(respuestaSeries({
        quarterlyCurrentAssets: [["2026-06-30", 300], ["2026-09-30", 999]], annualCurrentLiabilities: [["2026-06-30", 200]],
        quarterlyNetIncomeCommonStockholders: [["2025-09-30", -5], ["2026-09-30", 10]]
    }));
    assert.equal(Y.cocienteMismaFecha(s, ["quarterlyCurrentAssets"], ["annualCurrentLiabilities"]), 1.5);
    assert.ok(isNaN(Y.cocienteMismaFecha(s, ["quarterlyCurrentAssets"], ["noExiste"])));
    assert.ok(isNaN(Y.crecimientoBeneficioPct(s)));
    assert.ok(isNaN(Y.crecimientoBeneficioPct({})));
});
