// Tests unitarios de la logica pura (docs/logica.js), sin DOM ni red.
// Se ejecutan con el test runner incorporado en Node (node --test), sin
// dependencias externas, en linea con el resto del proyecto (JS estatico
// sin build system).
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
    aNumero, compara, buscaValor, buscaDescripcion,
    extraeDatosMarkdown, cuentaConocidos, extraeJSON, ultimoDatoPorFecha, calculaDilucion,
    esFactorDeSplit, ajustaPorSplits, calculaDilucionConSplits,
    normaliza, limpia, ALIAS,
    creaLimitador, esReintentable, errorDestinoProxy, interpretaErrorProxy, esBusquedaFinviz,
    minutosEstimados, SELECTOR_FICHA_FINVIZ, esSinContenidoSelector,
    PROXY_MAX_POR_MINUTO
} = require("../docs/logica.js");

test("normaliza: pasa a minusculas y quita todo lo que no sea alfanumerico", () => {
    assert.equal(normaliza("EPS Y/Y TTM"), "epsyyttm");
    assert.equal(normaliza("52-Week High"), "52weekhigh");
});

test("limpia: colapsa espacios y recorta bordes", () => {
    assert.equal(limpia("  Market   Cap \n"), "Market Cap");
});

test("aNumero: formatos habituales de Finviz", () => {
    assert.equal(aNumero("1,234.5"), 1234.5);
    assert.equal(aNumero("12.34%"), 12.34);
    assert.equal(aNumero("+3.2%"), 3.2);
    assert.equal(aNumero("-3.2%"), -3.2);
    assert.equal(aNumero("3.45T", true), 3.45e12);
    assert.equal(aNumero("200M", true), 200e6);
    assert.equal(aNumero("1.5K", true), 1500);
    // Sin escala=true no debe aplicar el multiplicador de sufijo
    assert.equal(Number.isNaN(aNumero("200M", false)), false);
    assert.equal(aNumero("200M", false), 200); // se queda con la parte numerica
});

test("aNumero: valores no disponibles devuelven NaN", () => {
    assert.ok(Number.isNaN(aNumero("-")));
    assert.ok(Number.isNaN(aNumero("N/A")));
    assert.ok(Number.isNaN(aNumero(undefined)));
    assert.ok(Number.isNaN(aNumero(null)));
    assert.ok(Number.isNaN(aNumero("")));
});

test("aNumero: campos combinados 'a / b' se quedan con el primero", () => {
    assert.equal(aNumero("0.61% / 1.20"), 0.61);
});

test("aNumero: campos con dos numeros separados por espacio se quedan con el ultimo (caso 52W Low de r.jina.ai)", () => {
    assert.equal(aNumero("48.93 72.74%"), 72.74);
});

test("compara: los cuatro operadores soportados", () => {
    assert.equal(compara(5, ">", 3), true);
    assert.equal(compara(5, ">", 5), false);
    assert.equal(compara(5, ">=", 5), true);
    assert.equal(compara(5, "<", 3), false);
    assert.equal(compara(5, "<=", 5), true);
});

test("compara: operador desconocido devuelve null", () => {
    assert.equal(compara(5, "!=", 3), null);
});

test("buscaValor: coincidencia directa, por alias y normalizada", () => {
    const datos = { "Fwd P/E": "12.3", "shsoutstand": "14.21M" };
    assert.equal(buscaValor(datos, "Fwd P/E"), "12.3");
    assert.equal(buscaValor(datos, "Forward P/E"), "12.3"); // via ALIAS
    assert.equal(buscaValor({ "Shs Outstand": "14.21M" }, "Shs  outstand"), "14.21M"); // via normaliza()
    assert.equal(buscaValor({}, "Lo que sea"), undefined);
});

test("buscaDescripcion: mismo comportamiento que buscaValor pero con cadena vacia por defecto", () => {
    const desc = { "Fwd P/E": "Precio sobre beneficio futuro" };
    assert.equal(buscaDescripcion(desc, "Fwd P/E"), "Precio sobre beneficio futuro");
    assert.equal(buscaDescripcion(desc, "Forward P/E"), "Precio sobre beneficio futuro");
    assert.equal(buscaDescripcion(desc, "Inexistente"), "");
});

test("ALIAS cubre EPS Y/Y TTM y 52W Low usados por el filtro anti-dilucion", () => {
    assert.ok(ALIAS["EPS Y/Y TTM"].includes("EPS Y/Y"));
    assert.ok(ALIAS["52W Low"].includes("52-Week Low"));
});

test("extraeDatosMarkdown: pares Clave**Valor**, con y sin enlaces markdown", () => {
    const texto = "Market Cap**19.61M**P/E**-**[Fwd P/E](url)[**6.60**](url)";
    const datos = extraeDatosMarkdown(texto);
    assert.equal(datos["Market Cap"], "19.61M");
    assert.equal(datos["P/E"], "-");
    assert.equal(datos["Fwd P/E"], "6.60");
});

test("extraeDatosMarkdown: ignora una 'clave' que en realidad es un numero en negrita", () => {
    const texto = "**339.08**Precio actual";
    const datos = extraeDatosMarkdown(texto);
    assert.equal(Object.keys(datos).includes("339.08"), false);
});

test("extraeDatosMarkdown: la primera aparicion de una clave gana sobre repeticiones posteriores", () => {
    const texto = "P/E**10**P/E**20**";
    const datos = extraeDatosMarkdown(texto);
    assert.equal(datos["P/E"], "10");
});

test("cuentaConocidos: solo cuenta etiquetas del diccionario FILTROS/ALIAS", () => {
    const datos = { "P/E": "10", "Campo Inventado": "x" };
    assert.equal(cuentaConocidos(datos), 1);
});

test("extraeJSON: tolera el envoltorio tipico de r.jina.ai antes y despues del JSON", () => {
    const envuelto =
        "Title: data.sec.gov\n" +
        "URL Source: https://data.sec.gov/api/xbrl/companyconcept/CIK0001858685/us-gaap/CommonStockSharesOutstanding.json\n" +
        "Markdown Content:\n" +
        '{"cik":1858685,"units":{"shares":[{"end":"2025-06-30","val":10138567}]}}\n' +
        "\n---\nFin de la pagina renderizada.";
    const json = extraeJSON(envuelto);
    assert.ok(json);
    assert.equal(json.cik, 1858685);
    assert.equal(json.units.shares[0].val, 10138567);
});

test("extraeJSON: sin llaves reconocibles devuelve null", () => {
    assert.equal(extraeJSON("esto no es json en absoluto"), null);
});

test("extraeJSON: JSON corrupto entre las llaves devuelve null en vez de lanzar", () => {
    assert.equal(extraeJSON("ruido { esto no es json valido "), null);
});

test("calculaDilucion: caso real BFRI, +40% en 1 anio dispara el umbral (ver README 7.4)", () => {
    // Datos reales de SEC EDGAR (CIK 1858685, us-gaap:CommonStockSharesOutstanding)
    const puntos = [
        { end: "2024-03-31", val: 5089413,  form: "10-Q" },
        { end: "2024-06-30", val: 5094184,  form: "10-Q" },
        { end: "2024-09-30", val: 6529792,  form: "10-Q" },
        { end: "2024-12-31", val: 8873932,  form: "10-K" },
        { end: "2025-03-31", val: 8873932,  form: "10-Q" },
        { end: "2025-06-30", val: 10138567, form: "10-Q" },
        { end: "2025-09-30", val: 11648323, form: "10-Q" },
        { end: "2025-12-31", val: 11648323, form: "10-K" },
        { end: "2026-03-31", val: 11873323, form: "10-Q" },
        { end: "2026-06-30", val: 14206126, form: "10-Q" }
    ];
    const r = calculaDilucion(puntos);
    assert.ok(r);
    assert.equal(r.actual.end, "2026-06-30");
    assert.equal(r.anterior.end, "2025-06-30");
    assert.ok(r.pct > 20, "se esperaba superar el umbral de dilucion fuerte (20%)");
    assert.ok(Math.abs(r.pct - 40.12) < 0.01);
});

test("calculaDilucion: acciones estables no disparan alerta (pct cercano a 0)", () => {
    const puntos = [
        { end: "2024-06-30", val: 10000000 },
        { end: "2025-06-30", val: 10050000 }
    ];
    const r = calculaDilucion(puntos);
    assert.ok(r);
    assert.ok(r.pct < 20);
});

test("calculaDilucion: menos de 2 puntos validos devuelve null", () => {
    assert.equal(calculaDilucion([]), null);
    assert.equal(calculaDilucion([{ end: "2025-01-01", val: 100 }]), null);
});

test("calculaDilucion: sin ningun dato cerca de 'hace 1 anio' (fuera de tolerancia) devuelve null", () => {
    const puntos = [
        { end: "2020-01-01", val: 100 },
        { end: "2026-01-01", val: 500 }
    ];
    assert.equal(calculaDilucion(puntos), null);
});

test("calculaDilucion: descarta puntos con val no numerico o sin fecha", () => {
    const puntos = [
        { end: "2025-06-30", val: 10000000 },
        { end: "2026-06-30", val: "no es un numero" },
        { end: null, val: 999 },
        { end: "2026-06-30", val: 14000000 }
    ];
    const r = calculaDilucion(puntos);
    assert.ok(r);
    assert.equal(r.actual.val, 14000000);
    assert.equal(r.anterior.val, 10000000);
});

// --- Cola del proxy (r.jina.ai admite 20 peticiones/minuto por IP) ---

test("PROXY_MAX_POR_MINUTO deja margen bajo el cupo real de r.jina.ai (20/min)", () => {
    assert.ok(PROXY_MAX_POR_MINUTO < 20);
});

test("creaLimitador: nunca arranca mas tareas por ventana que el cupo", async () => {
    const limitador = creaLimitador(3, 150, 10);
    const arranques = [];
    const tareas = [];
    for (let i = 0; i < 7; i++) {
        tareas.push(limitador.encola(async () => { arranques.push(Date.now()); return i; }));
    }
    const resultados = await Promise.all(tareas);
    assert.deepEqual(resultados, [0, 1, 2, 3, 4, 5, 6]);
    // En cualquier ventana de 150 ms caben como mucho 3 arranques.
    for (let i = 3; i < arranques.length; i++) {
        assert.ok(arranques[i] - arranques[i - 3] >= 145, "arranque " + i + " demasiado pronto");
    }
});

test("creaLimitador: respeta el maximo de tareas simultaneas", async () => {
    const limitador = creaLimitador(100, 1000, 2);
    let activas = 0, maximo = 0;
    const tarea = () => limitador.encola(async () => {
        activas++;
        maximo = Math.max(maximo, activas);
        await new Promise(r => setTimeout(r, 20));
        activas--;
    });
    await Promise.all([tarea(), tarea(), tarea(), tarea(), tarea()]);
    assert.equal(maximo, 2);
});

test("creaLimitador: a igual cupo, despacha antes la prioridad baja (Finviz) que la alta (SEC)", async () => {
    const limitador = creaLimitador(100, 1000, 1);
    const orden = [];
    const bloqueo = limitador.encola(() => new Promise(r => setTimeout(r, 20)));
    const p1 = limitador.encola(async () => orden.push("sec"), 1);
    const p2 = limitador.encola(async () => orden.push("finviz"), 0);
    await Promise.all([bloqueo, p1, p2]);
    assert.deepEqual(orden, ["finviz", "sec"]);
});

test("creaLimitador: una tarea que lanza rechaza su promesa y no bloquea la cola", async () => {
    const limitador = creaLimitador(100, 1000, 1);
    await assert.rejects(limitador.encola(async () => { throw new Error("boom"); }), /boom/);
    assert.equal(await limitador.encola(async () => "sigue"), "sigue");
    assert.equal(limitador.pendientes(), 0);
});

test("creaLimitador: pausa() retrasa los arranques siguientes", async () => {
    const limitador = creaLimitador(100, 1000, 5);
    limitador.pausa(80);
    const t0 = Date.now();
    await limitador.encola(async () => null);
    assert.ok(Date.now() - t0 >= 75);
});

test("esReintentable: transitorios si, errores definitivos no", () => {
    for (const s of [0, 408, 429, 500, 502, 503, 504]) assert.equal(esReintentable(s), true, String(s));
    for (const s of [400, 401, 403, 404, 422]) assert.equal(esReintentable(s), false, String(s));
});

test("errorDestinoProxy: lee el aviso de r.jina.ai cuando el destino falla", () => {
    const texto = "Title: \n\nURL Source: https://data.sec.gov/x.json\n\n" +
        "Warning: Target URL returned error 404: Not Found\n\nMarkdown Content:\n`NoSuchKey`";
    assert.equal(errorDestinoProxy(texto), 404);
    assert.equal(errorDestinoProxy("Title: FDX\n\nMarkdown Content:\nMarket Cap**68.55B**"), null);
});

test("interpretaErrorProxy: bloqueo de dominio de r.jina.ai (respuesta real del 2026-10-17)", () => {
    const cuerpo = '{"data":null,"code":403,"name":"AbuseAlleviationError","status":40305,' +
        '"message":"Anonymous access to domain finviz.com blocked until Sat Oct 17 2026 13:44:37 ' +
        'GMT+0000 (Coordinated Universal Time) due to previous abuse found on ' +
        'https://finviz.com/quote.ashx?t=GS: DDoS attack suspected: Too many requests",' +
        '"readableMessage":"AbuseAlleviationError: Anonymous access to domain finviz.com blocked ' +
        'until Sat Oct 17 2026 13:44:37 GMT+0000 (Coordinated Universal Time) due to previous ' +
        'abuse found on https://finviz.com/quote.ashx?t=GS: DDoS attack suspected: Too many requests"}';
    const info = interpretaErrorProxy(cuerpo);
    assert.equal(info.nombre, "AbuseAlleviationError");
    assert.equal(info.dominio, "finviz.com");
    assert.equal(info.hastaMs, Date.UTC(2026, 9, 17, 13, 44, 37));
    assert.match(info.mensaje, /t=GS: DDoS attack suspected/);
});

test("interpretaErrorProxy: error JSON sin bloqueo y cuerpos que no son de Jina", () => {
    const info = interpretaErrorProxy('{"name":"RateLimitTriggeredError","message":"Too many requests"}');
    assert.equal(info.nombre, "RateLimitTriggeredError");
    assert.equal(info.mensaje, "Too many requests");
    assert.equal(info.dominio, null);
    assert.equal(info.hastaMs, null);
    assert.equal(interpretaErrorProxy("<html><body>403 Forbidden</body></html>"), null);
    assert.equal(interpretaErrorProxy(""), null);
    assert.equal(interpretaErrorProxy(undefined), null);
    assert.equal(interpretaErrorProxy('{"data":null}'), null);
});

test("esBusquedaFinviz: un ticker inexistente cae en la pagina de busqueda", () => {
    assert.equal(esBusquedaFinviz("Title: Search\n\nURL Source: https://finviz.com/quote.ashx?t=ZZZZQX"), true);
    assert.equal(esBusquedaFinviz("Title: XMTR - Xometry Inc Stock Price and Quote\n\nURL Source: x"), false);
});

test("esSinContenidoSelector: 422 de r.jina.ai cuando la pagina no tiene la tabla (respuesta real del 2026-11-19)", () => {
    const cuerpo = '{"data":null,"code":422,"name":"AssertionFailureError","status":42206,' +
        '"message":"No content available for URL https://finviz.com/quote.ashx?t=ZZQXW&p=d with target selector ' +
        SELECTOR_FICHA_FINVIZ + '","readableMessage":"AssertionFailureError: No content available for URL ' +
        'https://finviz.com/quote.ashx?t=ZZQXW&p=d with target selector ' + SELECTOR_FICHA_FINVIZ + '"}';
    assert.equal(esSinContenidoSelector(422, cuerpo), true);
    // Otro codigo con el mismo cuerpo, u otro error 422, no activan el plan B.
    assert.equal(esSinContenidoSelector(403, cuerpo), false);
    assert.equal(esSinContenidoSelector(422, '{"name":"ParamValidationError","message":"Invalid header"}'), false);
    assert.equal(esSinContenidoSelector(422, "<html>Unprocessable</html>"), false);
    assert.equal(esSinContenidoSelector(422, undefined), false);
});

test("extraeDatosMarkdown: respuesta con X-Target-Selector (solo la tabla, formato real de EMBC 2026-11-19)", () => {
    const texto = "Title: EMBC - Embecta Corp Stock Price and Quote\n\n" +
        "URL Source: https://finviz.com/quote.ashx?t=EMBC&p=d\n\n" +
        "Final URL: https://finviz.com/stock?t=EMBC&p=d\n\nMarkdown Content:\n" +
        "Index**RUT**\nMarket Cap**343.36M**\nP/E**4.08**\nForward P/E**3.44**\nP/S**0.34**\n" +
        "EV/Sales**1.60**\nCurrent Ratio**1.68**\nDebt/Eq**-**\nLT Debt/Eq**-**\n" +
        "[Dividend TTM](https://finviz.com/stock?t=EMBC&ta=1&p=d&ty=dv)[**0.32 (5.28%)**](https://finviz.com/stock?t=EMBC&ta=1&p=d&ty=dv)\n" +
        "Inst Own**88.91%**\nGross Margin**59.63%**\nOper. Margin**26.38%**\n";
    const datos = extraeDatosMarkdown(texto);
    assert.equal(datos["Market Cap"], "343.36M");
    assert.equal(datos["P/E"], "4.08");
    assert.equal(datos["Dividend TTM"], "0.32 (5.28%)");
    assert.ok(cuentaConocidos(datos) >= 8);
});

test("minutosEstimados: redondea hacia arriba al ritmo del cupo", () => {
    assert.equal(minutosEstimados(0), 1);
    assert.equal(minutosEstimados(PROXY_MAX_POR_MINUTO), 1);
    assert.equal(minutosEstimados(PROXY_MAX_POR_MINUTO + 1), 2);
    assert.equal(minutosEstimados(111), Math.ceil(111 / PROXY_MAX_POR_MINUTO));
});

// --- Dilucion: datos caducados o incoherentes (casos reales del 2026-09-29) ---

test("calculaDilucion: con 'hoy', rechaza una etiqueta XBRL abandonada hace anios (WLY 2010-2011)", () => {
    const puntos = [
        { end: "2010-08-31", val: 60264327 },
        { end: "2011-05-31", val: 60884591 }
    ];
    assert.ok(calculaDilucion(puntos), "sin 'hoy' se sigue calculando (compatibilidad)");
    assert.equal(calculaDilucion(puntos, new Date("2026-09-29")), null);
});

test("calculaDilucion: con 'hoy', acepta un dato de hace menos de ~18 meses", () => {
    const puntos = [
        { end: "2024-12-31", val: 118209139 },
        { end: "2025-12-31", val: 122943172 }
    ];
    const r = calculaDilucion(puntos, new Date("2026-09-29"));
    assert.ok(r);
    assert.ok(Math.abs(r.pct - 4.0) < 0.1);
});

test("calculaDilucion: ignora los ceros (XMTR declaraba 0 acciones en 2021-12-31)", () => {
    const puntos = [
        { end: "2020-12-31", val: 7755782 },
        { end: "2021-12-31", val: 0 }
    ];
    assert.equal(calculaDilucion(puntos), null);
});

test("calculaDilucion: una caida de mas del 90% es un error de escala, no un dato (CPK)", () => {
    const puntos = [
        { end: "2025-08-04", val: 23544479000 },
        { end: "2026-08-03", val: 24106455 }
    ];
    assert.equal(calculaDilucion(puntos, new Date("2026-09-29")), null);
});

test("calculaDilucion: 'shares' que no es una lista (la SEC devuelve {} a veces, CTSH) no lanza", () => {
    assert.equal(calculaDilucion({}), null);
    assert.equal(calculaDilucion(undefined), null);
});

// Serie real de IESC en us-gaap/CommonStockSharesOutstanding (SEC EDGAR,
// consultada el 2026-11-24), recortada. Split 2x1 en 2026-08: el 10-K de
// 2026-11-20 reexpresa 2025-09-30 ajustado, y el de 2025-11-21 lo traia sin
// ajustar. Va en el orden en que la devuelve la SEC (por informe).
const IESC_SHARES = [
    { end: "2024-09-30", val: 19971670, form: "10-K", filed: "2025-11-21" },
    { end: "2025-09-30", val: 19854463, form: "10-K", filed: "2025-11-21" },
    { end: "2025-12-31", val: 19927493, form: "10-Q", filed: "2026-01-30" },
    { end: "2026-06-30", val: 19924339, form: "10-Q", filed: "2026-07-31" },
    { end: "2025-09-30", val: 19854463, form: "10-Q", filed: "2026-07-31" },
    { end: "2025-09-30", val: 39708926, form: "10-K", filed: "2026-11-20" },
    { end: "2026-09-30", val: 39830795, form: "10-K", filed: "2026-11-20" }
];

test("ultimoDatoPorFecha: con varias versiones de una fecha se queda con la del informe mas reciente", () => {
    const r = ultimoDatoPorFecha(IESC_SHARES);
    assert.equal(r.length, 5);
    assert.equal(r.find(p => p.end === "2025-09-30").val, 39708926);
});

test("ultimoDatoPorFecha: sin campo filed se queda con el primero de cada fecha", () => {
    const r = ultimoDatoPorFecha([{ end: "2025-01-01", val: 1 }, { end: "2025-01-01", val: 2 }]);
    assert.deepEqual(r, [{ end: "2025-01-01", val: 1 }]);
});

test("calculaDilucion: un split (IESC 2x1) no es dilucion: compara cifras ya reexpresadas", () => {
    const r = calculaDilucion(IESC_SHARES, new Date("2026-11-24"));
    assert.ok(r);
    assert.equal(r.anterior.val, 39708926);
    assert.equal(r.actual.val, 39830795);
    assert.ok(Math.abs(r.pct - 0.3) < 0.1, "pct = " + r.pct);
});

// Un 10-Q solo compara el balance con el cierre del ejercicio: el trimestre de
// hace un anio no se reexpresa. Cifras inventadas, split 10x1 el 2025-11-17.
const TRIMESTRAL_SPLIT = [
    { end: "2025-09-30", val: 424000000, form: "10-Q", filed: "2025-10-20" },
    { end: "2025-12-31", val: 4230000000, form: "10-Q", filed: "2026-10-20" },
    { end: "2026-09-30", val: 4200000000, form: "10-Q", filed: "2026-10-20" }
];
const SPLIT_10X1 = [{ ms: Date.UTC(2025, 10, 17, 14, 30), factor: 10 }];
const HOY_SPLIT = new Date("2026-12-26");

test("calculaDilucionConSplits: un trimestre sin reexpresar tras un split no es dilucion", () => {
    assert.ok(calculaDilucion(TRIMESTRAL_SPLIT, HOY_SPLIT).pct > 800, "sin ajustar salta la falsa alerta");
    const r = calculaDilucionConSplits(TRIMESTRAL_SPLIT, SPLIT_10X1, HOY_SPLIT);
    assert.equal(r.ajustadaPorSplit, true);
    assert.equal(r.anterior.val, 4240000000);
    assert.ok(Math.abs(r.pct + 0.94) < 0.01, "pct = " + r.pct);
});

test("calculaDilucionConSplits: una dilucion real sigue en alerta aunque ademas haya split", () => {
    const emision = TRIMESTRAL_SPLIT.map(p => p.end === "2026-09-30" ? { ...p, val: 5936000000 } : p);
    const r = calculaDilucionConSplits(emision, SPLIT_10X1, HOY_SPLIT);
    assert.ok(Math.abs(r.pct - 40) < 0.01, "pct = " + r.pct);
});

test("ajustaPorSplits: no ajusta dos veces lo que un informe posterior ya reexpreso (IESC)", () => {
    const split = [{ ms: Date.UTC(2026, 7, 14, 13, 30), factor: 2 }];
    const r = ajustaPorSplits(IESC_SHARES, split);
    assert.equal(r.find(p => p.end === "2025-09-30").val, 39708926);
    assert.equal(r.find(p => p.end === "2026-06-30").val, 2 * 19924339);
    assert.equal(calculaDilucionConSplits(IESC_SHARES, split, new Date("2026-11-24")), null, "nada que corregir");
});

test("calculaDilucionConSplits: sin splits, o con una escision, no cambia nada", () => {
    assert.equal(calculaDilucionConSplits(TRIMESTRAL_SPLIT, [], HOY_SPLIT), null);
    const escision = [{ ms: Date.UTC(2026, 3, 2), factor: 1.253 }];
    assert.equal(calculaDilucionConSplits(TRIMESTRAL_SPLIT, escision, HOY_SPLIT), null);
    assert.deepEqual(ajustaPorSplits(undefined, SPLIT_10X1), []);
});

test("esFactorDeSplit: fracciones sencillas si, factores de escision no", () => {
    for (const f of [10, 2, 1.5, 1.05, 4 / 3, 0.1, 1 / 30]) assert.equal(esFactorDeSplit(f), true, String(f));
    for (const f of [1.281, 1.253, 0, -2, NaN, Infinity]) assert.equal(esFactorDeSplit(f), false, String(f));
});
