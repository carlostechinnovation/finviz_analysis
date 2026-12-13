// Tests de la cache local de resultados por empresa (docs/logica.js, seccion 8)
// y de la estimacion de peticiones sin lo que ya esta en cache, mas
// comprobaciones estaticas de docs/app.js.
// Sin DOM ni red: node --test, sin dependencias. localStorage se sustituye por
// un almacen falso con la misma interfaz (getItem, setItem, removeItem, key, length).
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    CACHE_TTL_MS, CACHE_PREFIJO, PARAM_SIN_CACHE, CACHE_FICHA, CACHE_DILUCION,
    claveCache, pideSinCache, minutosDesde, creaCache, peticionesEstimadas
} = require("../docs/logica.js");

const APP_JS = fs.readFileSync(path.join(__dirname, "..", "docs", "app.js"), "utf8");

/** Almacen falso con la interfaz de Web Storage; maxCaracteres simula el cupo. */
function almacenFalso(maxCaracteres) {
    const m = new Map();
    return {
        get length() { return m.size; },
        key(i) { return Array.from(m.keys())[i] === undefined ? null : Array.from(m.keys())[i]; },
        getItem(k) { return m.has(k) ? m.get(k) : null; },
        setItem(k, v) {
            let total = String(v).length;
            for (const [k2, v2] of m) if (k2 !== k) total += v2.length;
            if (maxCaracteres !== undefined && total > maxCaracteres) {
                const e = new Error("lleno"); e.name = "QuotaExceededError"; throw e;
            }
            m.set(k, String(v));
        },
        removeItem(k) { m.delete(k); },
        mapa: m
    };
}

/** Reloj manual para los tests. */
function relojManual(inicio) {
    let ahora = inicio;
    const reloj = () => ahora;
    reloj.avanza = (ms) => { ahora += ms; };
    return reloj;
}

test("CACHE_TTL_MS: 20 minutos", () => {
    assert.equal(CACHE_TTL_MS, 20 * 60 * 1000);
});

test("claveCache: tipo y ticker en mayusculas", () => {
    assert.equal(claveCache(CACHE_FICHA, "aapl"), "ficha|AAPL");
    assert.equal(claveCache(CACHE_DILUCION, "BRK-B"), "dilucion|BRK-B");
});

test("pideSinCache: basta con que aparezca el parametro, con o sin valor", () => {
    assert.equal(PARAM_SIN_CACHE, "sin_cache");
    assert.equal(pideSinCache(new URLSearchParams("tickers=AAPL")), false);
    assert.equal(pideSinCache(new URLSearchParams("tickers=AAPL&sin_cache")), true);
    assert.equal(pideSinCache(new URLSearchParams("sin_cache=1&tickers=AAPL")), true);
});

test("minutosDesde: minutos completos, nunca negativos", () => {
    assert.equal(minutosDesde(0, 59999), 0);
    assert.equal(minutosDesde(0, 60000), 1);
    assert.equal(minutosDesde(0, 19 * 60000 + 59000), 19);
    assert.equal(minutosDesde(1000, 0), 0);
});

test("creaCache: devuelve lo guardado con su hora mientras tenga menos de 20 min", () => {
    const almacen = almacenFalso();
    const reloj = relojManual(1000000);
    const cache = creaCache(almacen, CACHE_TTL_MS, reloj);
    const ficha = { datos: { "P/E": "14.20", Price: "354.2" }, validos: 21, sector: null };
    assert.equal(cache.guarda("ficha|AAPL", ficha), true);
    assert.ok(almacen.getItem(CACHE_PREFIJO + "ficha|AAPL"), "se guarda con el prefijo propio");

    reloj.avanza(CACHE_TTL_MS - 1);
    assert.deepEqual(cache.lee("ficha|AAPL"), { valor: ficha, guardadoMs: 1000000 });
});

test("creaCache: a los 20 min justos la entrada caduca y se borra", () => {
    const almacen = almacenFalso();
    const reloj = relojManual(0);
    const cache = creaCache(almacen, CACHE_TTL_MS, reloj);
    cache.guarda("dilucion|AAPL", { pct: -2.5 });
    reloj.avanza(CACHE_TTL_MS);
    assert.equal(cache.lee("dilucion|AAPL"), null);
    assert.equal(almacen.getItem(CACHE_PREFIJO + "dilucion|AAPL"), null);
});

test("creaCache: una entrada con fecha futura (reloj cambiado) o corrupta no vale", () => {
    const almacen = almacenFalso();
    const reloj = relojManual(5000000);
    const cache = creaCache(almacen, CACHE_TTL_MS, reloj);
    almacen.setItem(CACHE_PREFIJO + "ficha|A", JSON.stringify({ t: 9000000, v: { x: 1 } }));
    almacen.setItem(CACHE_PREFIJO + "ficha|B", "{no es json");
    almacen.setItem(CACHE_PREFIJO + "ficha|C", JSON.stringify({ t: 5000000 }));
    assert.equal(cache.lee("ficha|A"), null);
    assert.equal(cache.lee("ficha|B"), null);
    assert.equal(cache.lee("ficha|C"), null);
    assert.equal(cache.lee("ficha|NOEXISTE"), null);
});

test("creaCache.purga: borra solo las entradas propias caducadas o ilegibles", () => {
    const almacen = almacenFalso();
    const reloj = relojManual(0);
    const cache = creaCache(almacen, CACHE_TTL_MS, reloj);
    cache.guarda("ficha|VIEJA", { a: 1 });
    reloj.avanza(CACHE_TTL_MS + 1);
    cache.guarda("ficha|NUEVA", { a: 2 });
    almacen.setItem(CACHE_PREFIJO + "ficha|ROTA", "xx");
    almacen.setItem("otra_web.clave", "no es nuestra");

    assert.equal(cache.purga(), 2);
    assert.deepEqual(Array.from(almacen.mapa.keys()).sort(),
                     [CACHE_PREFIJO + "ficha|NUEVA", "otra_web.clave"].sort());
});

test("creaCache.guarda: con el almacen lleno purga lo caducado y reintenta", () => {
    const reloj = relojManual(0);
    const valor = { datos: "x".repeat(300) };
    const tamEntrada = JSON.stringify({ t: 0, v: valor }).length;
    const almacen = almacenFalso(tamEntrada + 50);   // cabe una sola entrada
    const cache = creaCache(almacen, CACHE_TTL_MS, reloj);
    assert.equal(cache.guarda("ficha|A", valor), true);

    // Vigente la primera: no cabe la segunda y no hay nada que purgar.
    assert.equal(cache.guarda("ficha|B", valor), false);
    assert.ok(cache.lee("ficha|A"));

    // Caducada la primera: la purga le hace sitio a la nueva.
    reloj.avanza(CACHE_TTL_MS);
    assert.equal(cache.guarda("ficha|B", valor), true);
    assert.ok(cache.lee("ficha|B"));
    assert.equal(almacen.getItem(CACHE_PREFIJO + "ficha|A"), null);
});

test("creaCache: sin almacen (o con uno que lanza) no hace nada y nunca lanza", () => {
    const sin = creaCache(null, CACHE_TTL_MS);
    assert.equal(sin.disponible(), false);
    assert.equal(sin.guarda("ficha|A", { a: 1 }), false);
    assert.equal(sin.lee("ficha|A"), null);
    assert.equal(sin.purga(), 0);

    const falla = () => { const e = new Error("bloqueado"); e.name = "SecurityError"; throw e; };
    const roto = { get length() { return falla(); }, key: falla, getItem: falla, setItem: falla, removeItem: falla };
    const cache = creaCache(roto, CACHE_TTL_MS);
    assert.equal(cache.disponible(), true);
    assert.equal(cache.guarda("ficha|A", { a: 1 }), false);
    assert.equal(cache.lee("ficha|A"), null);
    assert.equal(cache.purga(), 0);
});

test("creaCache: la dilucion vuelve con sus numeros intactos (JSON ida y vuelta)", () => {
    const cache = creaCache(almacenFalso(), CACHE_TTL_MS, relojManual(0));
    const d = { pct: 25.4, actual: { end: "2026-09-30", val: 1254, filed: "2026-11-01" },
                anterior: { end: "2025-09-30", val: 1000, filed: "2025-11-01" } };
    cache.guarda("dilucion|X", d);
    const leida = cache.lee("dilucion|X").valor;
    assert.deepEqual(leida, d);
    assert.equal(leida.pct.toFixed(1), "25.4");
});

test("peticionesEstimadas: 1 por ficha, 1-3 por dilucion y el mapeo CIK solo si hace falta", () => {
    assert.deepEqual(peticionesEstimadas(10, 10), { min: 21, max: 41 });   // = 2n+1 .. 4n+1
    assert.deepEqual(peticionesEstimadas(3, 0), { min: 3, max: 3 });
    assert.deepEqual(peticionesEstimadas(0, 2), { min: 3, max: 7 });
    assert.deepEqual(peticionesEstimadas(0, 0), { min: 0, max: 0 });
});

test("app.js: ficha y dilucion pasan por la cache y ?sin_cache solo evita leerla", () => {
    // La descarga es la de la fuente del mercado (FUENTE_FINVIZ o FUENTE_YAHOO_UE).
    assert.match(APP_JS, /conCache\(CACHE_FICHA, ticker, FUENTE\.descargaFicha\)/);
    assert.match(APP_JS, /conCache\(CACHE_DILUCION, ticker, FUENTE\.compruebaDilucion\)/);
    assert.match(APP_JS, /descargaFicha: descargaDatos,/);
    assert.match(APP_JS, /compruebaDilucion: compruebaDilucion,/);
    assert.match(APP_JS, /const leerCache = !pideSinCache\(parametrosURL\);/);
    assert.match(APP_JS, /\[CACHE\]/, "el log dice que el dato viene de la cache");
});

test("app.js, logica.js y yahoo_ue.js siguen en ASCII puro", () => {
    for (const f of ["app.js", "logica.js", "yahoo_ue.js"]) {
        const texto = fs.readFileSync(path.join(__dirname, "..", "docs", f), "utf8");
        assert.ok(/^[\x00-\x7F]*$/.test(texto), f + " contiene caracteres no ASCII");
    }
});
