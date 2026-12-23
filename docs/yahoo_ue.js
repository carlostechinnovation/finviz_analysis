/* =========================================================================
   Modo UE (?mercado=ue): ficha de cada empresa europea construida con datos
   de Yahoo, con las MISMAS etiquetas que la ficha de Finviz, para que
   evaluaFiltro, puntosEmpresa, la escala de color y las marcas data-* de
   logica.js y app.js no cambien (mejora FA-UE de mejoras.json;
   diseno_funcional.md SS10).

   Logica pura (sin DOM ni red), como logica.js: se carga como <script>
   normal despues de logica.js y antes de app.js, y se puede "require()"
   desde tests/ gracias al guard de module.exports del final.

   Tres peticiones por empresa, por el proxy propio o, si falla, r.jina.ai:
     a) grafico diario de 5 anios (velas, precio y splits);
     b) series de balance y resultados (deuda, fondos propios, activo y
        pasivo corrientes, acciones ordinarias, ingresos y beneficios);
     c) la pagina de estadisticas clave (Market Cap, P/E, margenes...).

   NOTA DE CODIFICACION: este fichero se mantiene en ASCII puro a proposito.
   Los acentos y simbolos van como escapes \uXXXX dentro de las cadenas.
   ========================================================================= */

// En el navegador, logica.js ya ha dejado sus funciones como globales; con
// Node (tests) se importan.
const _logica = (typeof module !== "undefined" && module.exports)
    ? require("./logica.js")
    : { aNumero: aNumero, calculaDilucion: calculaDilucion };

/* -------------------------------------------------------------------------
   1) URLS DE YAHOO
   ------------------------------------------------------------------------- */
const URL_GRAFICO_YAHOO = "https://query1.finance.yahoo.com/v8/finance/chart/";
const URL_SERIES_YAHOO = "https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/";
const URL_COTIZACION_YAHOO = "https://finance.yahoo.com/quote/";
// Series de balance que se piden (peticion b). Trimestrales y anuales: muchas
// europeas publican cada semestre (Directiva 2013/50/UE) y otras solo dan el
// cierre anual completo.
const CONCEPTOS_SERIES_YAHOO = [
    "LongTermDebtAndCapitalLeaseObligation", "LongTermDebt",
    "StockholdersEquity", "CommonStockEquity",
    "OrdinarySharesNumber", "ShareIssued",
    "TotalDebt", "CurrentAssets", "CurrentLiabilities"
];
// Series de resultados, para completar las estadisticas clave que falten
// (completaEstadisticasYahoo). "trailing" = ultimos 12 meses. Yahoo sirve los
// ingresos como OperatingRevenue: TotalRevenue no llega (2026-12-23).
const TIPOS_RESULTADOS_YAHOO = [
    "trailingOperatingRevenue", "trailingGrossProfit", "trailingOperatingIncome",
    "quarterlyNetIncomeCommonStockholders"
];
// Historia de las series: 3 anios bastan para comparar el ultimo dato con el
// de hace uno (dilucion) aunque la empresa solo publique cuentas anuales.
const ANIOS_SERIES_YAHOO = 3;

/**
 * Grafico diario de 5 anios con dividendos y splits (peticion a).
 * @param {string} ticker Ticker de Yahoo (p. ej. "SAP.DE").
 * @returns {string} URL.
 */
function urlGraficoYahoo(ticker) {
    return URL_GRAFICO_YAHOO + encodeURIComponent(ticker) + "?range=5y&interval=1d&events=div,split";
}

/**
 * Series de balance y resultados de los ultimos ANIOS_SERIES_YAHOO anios (peticion b).
 * @param {string} ticker Ticker de Yahoo.
 * @param {number} ahoraMs Instante actual en ms (inyectable en los tests).
 * @returns {string} URL.
 */
function urlSeriesYahoo(ticker, ahoraMs) {
    const tipos = [];
    for (const c of CONCEPTOS_SERIES_YAHOO) tipos.push("quarterly" + c, "annual" + c);
    tipos.push(...TIPOS_RESULTADOS_YAHOO);
    const fin = Math.floor(ahoraMs / 1000) + 86400;
    const inicio = fin - Math.round(ANIOS_SERIES_YAHOO * 365.25 * 86400);
    return URL_SERIES_YAHOO + encodeURIComponent(ticker) + "?type=" + tipos.join(",") +
        "&period1=" + inicio + "&period2=" + fin;
}

/**
 * Pagina de estadisticas clave (peticion c).
 * @param {string} ticker Ticker de Yahoo.
 * @returns {string} URL.
 */
function urlEstadisticasYahoo(ticker) {
    return URL_COTIZACION_YAHOO + encodeURIComponent(ticker) + "/key-statistics/";
}

/**
 * Ficha de la empresa en Yahoo, enlazada desde la cabecera de su columna.
 * @param {string} ticker Ticker de Yahoo.
 * @returns {string} URL.
 */
function urlFichaYahoo(ticker) {
    return URL_COTIZACION_YAHOO + encodeURIComponent(ticker) + "/";
}

/* -------------------------------------------------------------------------
   2) LECTURA DE LAS RESPUESTAS
   ------------------------------------------------------------------------- */

/**
 * Error que el propio grafico de Yahoo declara (ticker inexistente:
 * {"chart":{"result":null,"error":{"description":"No data found, symbol
 * may be delisted"}}}).
 * @param {Object|null} json Respuesta del grafico.
 * @returns {string|null} Descripcion del error, o null si no lo hay.
 */
function errorGraficoYahoo(json) {
    const error = json && json.chart && json.chart.error;
    if (!error) return null;
    return String(error.description || error.code || "error de Yahoo");
}

/**
 * Primer resultado del grafico, o null.
 * @param {Object|null} json Respuesta del grafico.
 * @returns {Object|null} chart.result[0].
 */
function resultadoGrafico(json) {
    const r = json && json.chart && json.chart.result;
    return Array.isArray(r) && r.length ? r[0] : null;
}

/**
 * Velas diarias del grafico, en orden de fecha. Se quitan las que no traen
 * cierre: de madrugada Yahoo publica la ultima sesion europea con volumen
 * pero sin Close (comprobado por bolsa el 2026-12-10, mejora VELAS-SIN-CIERRE).
 * @param {Object|null} json Respuesta del grafico.
 * @returns {Array<{ms:number, high:number, low:number, close:number,
 *     volume:number}>} Velas (high, low y volume pueden ser NaN).
 */
function velasYahoo(json) {
    const r = resultadoGrafico(json);
    const q = r && r.indicators && r.indicators.quote && r.indicators.quote[0];
    if (!r || !Array.isArray(r.timestamp) || !q) return [];
    const num = (lista, i) => (Array.isArray(lista) && typeof lista[i] === "number") ? lista[i] : NaN;
    const velas = [];
    for (let i = 0; i < r.timestamp.length; i++) {
        const close = num(q.close, i);
        if (!isFinite(close) || close <= 0) continue;
        velas.push({ ms: r.timestamp[i] * 1000, high: num(q.high, i), low: num(q.low, i),
                     close: close, volume: num(q.volume, i) });
    }
    return velas.sort((a, b) => a.ms - b.ms);
}

/**
 * Splits del grafico (events.splits): fecha y factor (2 para un 2x1).
 * @param {Object|null} json Respuesta del grafico.
 * @returns {Array<{ms:number, factor:number}>} Splits validos, por fecha.
 */
function splitsYahoo(json) {
    const r = resultadoGrafico(json);
    const eventos = r && r.events && r.events.splits;
    if (!eventos) return [];
    const splits = [];
    for (const k of Object.keys(eventos)) {
        const s = eventos[k];
        const factor = s && s.numerator / s.denominator;
        if (s && typeof s.date === "number" && isFinite(factor) && factor > 0 && factor !== 1) {
            splits.push({ ms: s.date * 1000, factor: factor });
        }
    }
    return splits.sort((a, b) => a.ms - b.ms);
}

/**
 * Series de balance: tipo (p. ej. "quarterlyStockholdersEquity") -> puntos
 * {end, val} como los de SEC EDGAR, para reutilizar calculaDilucion.
 * @param {Object|null} json Respuesta de fundamentals-timeseries.
 * @returns {Object<string, Array<{end:string, val:number}>>} Series no vacias.
 */
function seriesYahoo(json) {
    const resultados = json && json.timeseries && json.timeseries.result;
    const series = {};
    if (!Array.isArray(resultados)) return series;
    for (const r of resultados) {
        const tipo = r && r.meta && Array.isArray(r.meta.type) ? r.meta.type[0] : null;
        if (!tipo || !Array.isArray(r[tipo])) continue;
        const puntos = [];
        for (const p of r[tipo]) {
            const val = p && p.reportedValue && p.reportedValue.raw;
            if (p && p.asOfDate && typeof val === "number" && isFinite(val)) puntos.push({ end: p.asOfDate, val: val });
        }
        if (puntos.length) series[tipo] = puntos;
    }
    return series;
}

/**
 * Indica si la respuesta de r.jina.ai es la pagina de estadisticas clave. A
 * veces Yahoo redirige a una pagina de seguimiento (Title:
 * https://pbs.yahoo.com/setuid, "A 1x1 image"): comprobado el 2026-12-13 con
 * SAN.MC en 1 de 3 intentos. Es transitorio: se reintenta.
 * @param {string} texto Respuesta del proxy.
 * @returns {boolean} true si trae la tabla de valoracion.
 */
function esPaginaEstadisticasYahoo(texto) {
    return /Valuation Measures/i.test(String(texto || ""));
}

// Etiquetas de la pagina de estadisticas que se leen. La tabla de
// valoracion llega como "| Market Cap | 215.37B | 214.29B | ..." (la primera
// columna es la actual) y el resto como "Operating Margin (ttm)29.12%" o, con
// la llamada de nota de Yahoo, "Float 8 1.09B" y "Short % of Float 4--".
const ETIQUETAS_ESTADISTICAS_YAHOO = [
    "Market Cap", "Trailing P/E", "Forward P/E", "Price/Sales", "Enterprise Value/Revenue",
    "Operating Margin (ttm)", "Revenue (ttm)", "Gross Profit (ttm)", "Quarterly Earnings Growth (yoy)",
    "Total Debt/Equity (mrq)", "Current Ratio (mrq)", "Book Value Per Share (mrq)",
    "% Held by Institutions", "Float", "Short % of Float"
];
// Minimo de etiquetas halladas (con dato o "--") para dar por buena la pagina:
// de 15, SAP.DE y SAN.MC traen las 15 (2026-12-13). Menos es un cambio de
// formato de Yahoo o una pagina incompleta: se reintenta.
const MIN_ESTADISTICAS_YAHOO = 8;
// Minimo de estadisticas CON dato (no "--"), despues de completar con las
// series las que falten (completaEstadisticasYahoo). Puntuar una empresa con
// casi todo N/A daria unos puntos falsos (ML.PA, 2,76 el 2026-12-13), asi que
// por debajo se trata como "sin ficha", que no se guarda (como en EE. UU.). Un
// banco, sin Current Ratio ni Debt/Eq, trae 11 (SAN.MC).
const MIN_FUNDAMENTALES_YAHOO = 6;
// Valor: "--" (sin dato), "N/A" o un numero con signo, sufijo K/M/B/T y %.
const _VALOR_YAHOO = "(--|N\\/A|[-+]?[\\d.,]+[kKMBT%]?)(?=\\s|\\||$)";

/**
 * Escapa un texto para usarlo literalmente en una expresion regular.
 * @param {string} s Texto.
 * @returns {string} Texto escapado.
 */
function _escapaRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
}

/**
 * Pares etiqueta -> valor (texto de Yahoo) de la pagina de estadisticas.
 * Gana la primera linea en la que la etiqueta va seguida de un valor.
 * @param {string} texto Respuesta de r.jina.ai.
 * @returns {Object<string,string>} Etiquetas de ETIQUETAS_ESTADISTICAS_YAHOO halladas.
 */
function extraeEstadisticasYahoo(texto) {
    const lineas = String(texto || "").split(/\r?\n/);
    const datos = {};
    for (const etiqueta of ETIQUETAS_ESTADISTICAS_YAHOO) {
        // La nota es un digito suelto tras la etiqueta, seguido de espacio o de "--".
        const re = new RegExp("^\\|?\\s*" + _escapaRe(etiqueta) + "(?:\\s+\\d(?=[\\s-]))?\\s*\\|?\\s*" + _VALOR_YAHOO);
        for (const linea of lineas) {
            const m = re.exec(linea.trim());
            if (m) { datos[etiqueta] = m[1]; break; }
        }
    }
    return datos;
}

/**
 * Cuantas estadisticas traen un dato de verdad (no "--" ni "N/A").
 * @param {Object<string,string>} est Salida de extraeEstadisticasYahoo.
 * @returns {number} Numero de etiquetas con dato.
 */
function cuentaEstadisticasConDato(est) {
    return Object.keys(est).filter(k => est[k] !== "--" && est[k] !== "N/A").length;
}

/* -------------------------------------------------------------------------
   3) INDICADORES CON LAS VELAS (mismas definiciones que ratios_ue.py de bolsa)
   ------------------------------------------------------------------------- */
const SESIONES_SMA20 = 20;
const SESIONES_RSI = 14;
const SESIONES_ATR = 14;
const SESIONES_VOLUMEN_MEDIO = 63;     // unos 3 meses, como Finviz
const SESIONES_52_SEMANAS = 252;
const SESIONES_MEDIO_ANIO = 126;
const SESIONES_3_ANIOS = 756;

/**
 * Distancia del ultimo cierre a su media de n sesiones, en %.
 * @param {number[]} cierres Cierres en orden de fecha.
 * @param {number} n Sesiones de la media.
 * @returns {number} Porcentaje, o NaN sin historia suficiente.
 */
function distanciaMediaPct(cierres, n) {
    if (cierres.length < n) return NaN;
    let suma = 0;
    for (let i = cierres.length - n; i < cierres.length; i++) suma += cierres[i];
    return 100 * (cierres[cierres.length - 1] / (suma / n) - 1);
}

/**
 * RSI de Wilder (1978): medias exponenciales de subidas y bajadas con
 * alpha = 1/n, empezando por la primera variacion (como pandas
 * ewm(adjust=False) en rsi_wilder de bolsa).
 * @param {number[]} cierres Cierres en orden de fecha.
 * @param {number} n Periodo.
 * @returns {number} RSI de la ultima sesion, o NaN con n cierres o menos.
 */
function rsiWilder(cierres, n) {
    if (cierres.length <= n) return NaN;
    const a = 1 / n;
    let subida = NaN, bajada = NaN;
    for (let i = 1; i < cierres.length; i++) {
        const d = cierres[i] - cierres[i - 1];
        const s = Math.max(d, 0), b = Math.max(-d, 0);
        subida = isNaN(subida) ? s : (1 - a) * subida + a * s;
        bajada = isNaN(bajada) ? b : (1 - a) * bajada + a * b;
    }
    if (bajada === 0) return subida > 0 ? 100 : 50;
    return 100 - 100 / (1 + subida / bajada);
}

/**
 * ATR(n): media simple del rango verdadero de las ultimas n sesiones, en
 * unidades de precio (atr_pct_serie de bolsa por el cierre).
 * @param {Array<{high:number, low:number, close:number}>} velas Velas.
 * @param {number} n Periodo.
 * @returns {number} ATR, o NaN sin historia suficiente.
 */
function atrMedio(velas, n) {
    const rangos = [];
    for (let i = Math.max(0, velas.length - n); i < velas.length; i++) {
        const v = velas[i];
        if (!isFinite(v.high) || !isFinite(v.low)) continue;
        let tr = v.high - v.low;
        if (i > 0) {
            const previo = velas[i - 1].close;
            tr = Math.max(tr, Math.abs(v.high - previo), Math.abs(v.low - previo));
        }
        rangos.push(tr);
    }
    if (rangos.length < Math.max(2, Math.floor(n / 2))) return NaN;
    return rangos.reduce((x, y) => x + y, 0) / rangos.length;
}

/**
 * Volumen relativo: volumen de la ultima sesion entre la media de las
 * ultimas n (incluida ella).
 * @param {Array<{volume:number}>} velas Velas.
 * @param {number} n Sesiones de la media.
 * @returns {number} Cociente, o NaN sin datos.
 */
function volumenRelativo(velas, n) {
    const ultimas = velas.slice(-n).map(v => v.volume).filter(x => isFinite(x));
    if (!ultimas.length || !isFinite(velas[velas.length - 1].volume)) return NaN;
    const media = ultimas.reduce((x, y) => x + y, 0) / ultimas.length;
    return media > 0 ? velas[velas.length - 1].volume / media : NaN;
}

/**
 * Rentabilidad del precio en las ultimas n sesiones, en %.
 * @param {number[]} cierres Cierres.
 * @param {number} n Sesiones.
 * @returns {number} Porcentaje, o NaN sin historia suficiente.
 */
function rentabilidadSesionesPct(cierres, n) {
    if (cierres.length <= n) return NaN;
    return 100 * (cierres[cierres.length - 1] / cierres[cierres.length - 1 - n] - 1);
}

/**
 * Minimo de las ultimas n sesiones y distancia del ultimo cierre a el.
 * @param {Array<{low:number, close:number}>} velas Velas.
 * @param {number} n Sesiones.
 * @returns {{minimo:number, pct:number}|null} Minimo y % sobre el, o null.
 */
function minimoSesiones(velas, n) {
    let minimo = Infinity;
    for (const v of velas.slice(-n)) if (isFinite(v.low) && v.low > 0 && v.low < minimo) minimo = v.low;
    if (!isFinite(minimo) || !velas.length) return null;
    return { minimo: minimo, pct: 100 * (velas[velas.length - 1].close / minimo - 1) };
}

/* -------------------------------------------------------------------------
   4) FICHA CON LAS ETIQUETAS DE FINVIZ
   ------------------------------------------------------------------------- */

/**
 * Texto con 2 decimales, o undefined si el numero no es valido (la casilla
 * saldra N/A).
 * @param {number} x Numero.
 * @param {string} [sufijo] P. ej. "%".
 * @returns {string|undefined} Texto.
 */
function _texto(x, sufijo) {
    return isFinite(x) ? x.toFixed(2) + (sufijo || "") : undefined;
}

/**
 * Valor de Yahoo sin el "--" de "sin dato" (undefined en ese caso).
 * @param {Object<string,string>} est Salida de extraeEstadisticasYahoo.
 * @param {string} etiqueta Etiqueta de Yahoo.
 * @returns {string|undefined} Texto de Yahoo.
 */
function _yahoo(est, etiqueta) {
    const v = est[etiqueta];
    return (v === undefined || v === "--" || v === "N/A") ? undefined : v;
}

/**
 * Punto mas reciente de una serie.
 * @param {Array<{end:string, val:number}>|undefined} puntos Serie.
 * @returns {{end:string, val:number}|null} Ultimo punto, o null si esta vacia.
 */
function ultimoPunto(puntos) {
    return puntos && puntos.length ? puntos.reduce((a, b) => (b.end > a.end ? b : a)) : null;
}

/**
 * Ultimo punto (por fecha) de las series dadas, la primera que tenga datos:
 * se prueban por orden los conceptos y, en cada uno, trimestral y anual juntos.
 * @param {Object} series Salida de seriesYahoo.
 * @param {string[]} conceptos P. ej. ["StockholdersEquity", "CommonStockEquity"].
 * @returns {{end:string, val:number}|null} Ultimo punto, o null.
 */
function ultimoSaldo(series, conceptos) {
    for (const c of conceptos) {
        const ultimo = ultimoPunto((series["quarterly" + c] || []).concat(series["annual" + c] || []));
        if (ultimo) return ultimo;
    }
    return null;
}

/**
 * LT Debt/Eq: deuda a largo plazo (con arrendamientos, NIIF 16) entre fondos
 * propios del ultimo balance, como ratios_ue.py de bolsa. Con fondos propios
 * negativos sale negativo y logica.js lo trata como patrimonio negativo.
 * @param {Object} series Salida de seriesYahoo.
 * @returns {number} Ratio, o NaN sin datos.
 */
function deudaLargoPlazoSobreFondos(series) {
    const deuda = ultimoSaldo(series, ["LongTermDebtAndCapitalLeaseObligation", "LongTermDebt"]);
    const fondos = ultimoSaldo(series, ["StockholdersEquity", "CommonStockEquity"]);
    if (!deuda || !fondos || fondos.val === 0) return NaN;
    return deuda.val / fondos.val;
}

/**
 * Cociente de dos series en la fecha mas reciente en la que estan las dos.
 * @param {Object} series Salida de seriesYahoo.
 * @param {string[]} numerador Tipos de serie, juntos (p. ej. trimestral y anual).
 * @param {string[]} denominador Tipos de serie.
 * @returns {number} Cociente, o NaN sin fecha comun o con denominador 0.
 */
function cocienteMismaFecha(series, numerador, denominador) {
    const puntos = (tipos) => tipos.reduce((l, t) => l.concat(series[t] || []), []);
    const divisores = new Map(puntos(denominador).map(p => [p.end, p.val]));
    const comunes = puntos(numerador).filter(p => divisores.has(p.end));
    const ultimo = ultimoPunto(comunes);
    if (!ultimo) return NaN;
    const divisor = divisores.get(ultimo.end);
    return divisor === 0 ? NaN : ultimo.val / divisor;
}

// Margen, en dias, para dar por "mismo trimestre del anio anterior" a otro cierre.
const TOLERANCIA_INTERANUAL_DIAS = 20;

/**
 * Crecimiento interanual (%) del beneficio del ultimo trimestre. Con un
 * beneficio anterior nulo o negativo el porcentaje no tiene sentido: NaN.
 * @param {Object} series Salida de seriesYahoo.
 * @returns {number} Porcentaje, o NaN.
 */
function crecimientoBeneficioPct(series) {
    const puntos = series["quarterlyNetIncomeCommonStockholders"] || [];
    const ultimo = ultimoPunto(puntos);
    if (!ultimo) return NaN;
    const previo = puntos.find(p => Math.abs(
        (Date.parse(ultimo.end) - Date.parse(p.end)) / 86400000 - 365.25) <= TOLERANCIA_INTERANUAL_DIAS);
    return previo && previo.val > 0 ? 100 * (ultimo.val / previo.val - 1) : NaN;
}

/**
 * Completa con las series las estadisticas clave que Yahoo deja sin dato.
 * Yahoo publica las cuentas de algunas empresas en las series y no en la
 * pagina (ITX.MC el 2026-12-23, ML.PA). Lo que la pagina trae no se toca. No
 * se calculan los que cruzan cotizacion y cuentas (P/S, EV/Sales): algunas
 * empresas publican sus cuentas en otra divisa.
 * @param {Object<string,string>} est Salida de extraeEstadisticasYahoo.
 * @param {Object} series Salida de seriesYahoo.
 * @returns {{est:Object<string,string>, calculadas:string[]}} Copia completada
 *     y etiquetas calculadas.
 */
function completaEstadisticasYahoo(est, series) {
    const completa = Object.assign({}, est), calculadas = [];
    const pon = (etiqueta, texto) => {
        if (texto === undefined || _yahoo(est, etiqueta) !== undefined) return;
        completa[etiqueta] = texto;
        calculadas.push(etiqueta);
    };
    const balance = (c) => ["quarterly" + c, "annual" + c];
    pon("Operating Margin (ttm)",
        _texto(100 * cocienteMismaFecha(series, ["trailingOperatingIncome"], ["trailingOperatingRevenue"]), "%"));
    // Las dos de la misma fuente: mezclar pagina y series falsearia el margen bruto.
    const ingresos = ultimoPunto(series["trailingOperatingRevenue"]);
    const bruto = ultimoPunto(series["trailingGrossProfit"]);
    if (_yahoo(est, "Revenue (ttm)") === undefined && _yahoo(est, "Gross Profit (ttm)") === undefined) {
        if (ingresos) pon("Revenue (ttm)", String(ingresos.val));
        if (ingresos && bruto && bruto.end === ingresos.end) pon("Gross Profit (ttm)", String(bruto.val));
    }
    pon("Quarterly Earnings Growth (yoy)", _texto(crecimientoBeneficioPct(series), "%"));
    // Bancos y aseguradoras no separan el pasivo corriente, y Yahoo no les da
    // Debt/Equity: sigue sin dato, para que su puntuacion no cambie.
    if (ultimoSaldo(series, ["CurrentLiabilities"])) {
        pon("Total Debt/Equity (mrq)",
            _texto(100 * cocienteMismaFecha(series, balance("TotalDebt"), balance("StockholdersEquity")), "%"));
    }
    pon("Current Ratio (mrq)",
        _texto(cocienteMismaFecha(series, balance("CurrentAssets"), balance("CurrentLiabilities"))));
    pon("Book Value Per Share (mrq)",
        _texto(cocienteMismaFecha(series, balance("StockholdersEquity"), balance("OrdinarySharesNumber"))));
    return { est: completa, calculadas: calculadas };
}

/**
 * Margen bruto (%) = beneficio bruto / ingresos de los ultimos 12 meses. En
 * bancos y aseguradoras Yahoo da un beneficio bruto igual a los ingresos (no
 * hay coste de ventas): se deja sin dato, como hacen Finviz ("-") y bolsa.
 * @param {Object<string,string>} est Salida de extraeEstadisticasYahoo.
 * @returns {number} Margen en %, o NaN.
 */
function margenBrutoPct(est) {
    const bruto = _logica.aNumero(_yahoo(est, "Gross Profit (ttm)"), true);
    const ingresos = _logica.aNumero(_yahoo(est, "Revenue (ttm)"), true);
    if (!isFinite(bruto) || !isFinite(ingresos) || ingresos <= 0) return NaN;
    if (Math.abs(bruto - ingresos) <= 1e-9 * ingresos) return NaN;
    return 100 * bruto / ingresos;
}

/**
 * Ficha de la empresa con las etiquetas de la ficha de Finviz (FILTROS de
 * logica.js) y el precio ("Price") y valor contable ("Book/sh"). Los datos
 * que faltan no se ponen: su casilla sale N/A, como en Finviz.
 * @param {Array} velas Salida de velasYahoo.
 * @param {Object} series Salida de seriesYahoo.
 * @param {Object<string,string>} est Salida de extraeEstadisticasYahoo.
 * @returns {Object<string,string>} Etiqueta de Finviz -> valor en texto.
 */
function fichaYahoo(velas, series, est) {
    const cierres = velas.map(v => v.close);
    const deuda = _logica.aNumero(_yahoo(est, "Total Debt/Equity (mrq)"));
    const minimo = minimoSesiones(velas, SESIONES_52_SEMANAS);
    const datos = {
        "Price": cierres.length ? String(Math.round(cierres[cierres.length - 1] * 10000) / 10000) : undefined,
        "Market Cap": _yahoo(est, "Market Cap"),
        "P/E": _yahoo(est, "Trailing P/E"),
        "Forward P/E": _yahoo(est, "Forward P/E"),
        "P/S": _yahoo(est, "Price/Sales"),
        "EV/Sales": _yahoo(est, "Enterprise Value/Revenue"),
        "Gross Margin": _texto(margenBrutoPct(est), "%"),
        "Oper. Margin": _yahoo(est, "Operating Margin (ttm)"),
        "Current Ratio": _yahoo(est, "Current Ratio (mrq)"),
        // Yahoo da Total Debt/Equity en %; Finviz, como cociente.
        "Debt/Eq": _texto(deuda / 100),
        "LT Debt/Eq": _texto(deudaLargoPlazoSobreFondos(series)),
        // Aproximacion: Yahoo no da el BPA de 8 trimestres que pide el TTM interanual.
        "EPS Y/Y TTM": _yahoo(est, "Quarterly Earnings Growth (yoy)"),
        "Inst Own": _yahoo(est, "% Held by Institutions"),
        "Shs Float": _yahoo(est, "Float"),
        // En la UE no se publica: casi siempre "--" (N/A, que vale 0 puntos).
        "Short Float": _yahoo(est, "Short % of Float"),
        "Rel Volume": _texto(volumenRelativo(velas, SESIONES_VOLUMEN_MEDIO)),
        "ATR (14)": _texto(atrMedio(velas, SESIONES_ATR)),
        "RSI (14)": _texto(rsiWilder(cierres, SESIONES_RSI)),
        "SMA20": _texto(distanciaMediaPct(cierres, SESIONES_SMA20), "%"),
        // Como Finviz: "minimo distancia%" (aNumero se queda con el porcentaje).
        "52W Low": minimo ? minimo.minimo.toFixed(2) + " " + minimo.pct.toFixed(2) + "%" : undefined,
        "Perf Half Y": _texto(rentabilidadSesionesPct(cierres, SESIONES_MEDIO_ANIO), "%"),
        "Perf 3Y": _texto(rentabilidadSesionesPct(cierres, SESIONES_3_ANIOS), "%"),
        "Book/sh": _yahoo(est, "Book Value Per Share (mrq)")
    };
    for (const k of Object.keys(datos)) if (datos[k] === undefined) delete datos[k];
    return datos;
}

/* -------------------------------------------------------------------------
   5) DILUCION CON LAS ACCIONES ORDINARIAS DE YAHOO
   Sustituye a SEC EDGAR: compara el ultimo numero de acciones ordinarias con
   el de hace ~1 anio (calculaDilucion de logica.js, mismo umbral del 20 %).
   Las cifras anteriores a un split se multiplican por su factor, para que un
   2x1 no parezca una dilucion del 100 % (el falso positivo de IESC en EE. UU.).
   ------------------------------------------------------------------------- */

/**
 * Serie de acciones ordinarias (trimestral y anual juntas) ajustada por splits.
 * @param {Object} series Salida de seriesYahoo.
 * @param {Array<{ms:number, factor:number}>} splits Salida de splitsYahoo.
 * @returns {Array<{end:string, val:number}>} Puntos para calculaDilucion.
 */
function accionesAjustadas(series, splits) {
    for (const c of ["OrdinarySharesNumber", "ShareIssued"]) {
        const puntos = (series["quarterly" + c] || []).concat(series["annual" + c] || []);
        if (!puntos.length) continue;
        return puntos.map(p => {
            const ms = Date.parse(p.end + "T00:00:00Z");
            let val = p.val;
            for (const s of splits) if (ms < s.ms) val *= s.factor;
            return { end: p.end, val: val };
        });
    }
    return [];
}

/**
 * Dilucion en ~1 anio con las series de Yahoo.
 * @param {Object} series Salida de seriesYahoo.
 * @param {Array} splits Salida de splitsYahoo.
 * @param {number|Date} hoy Fecha de referencia.
 * @returns {{pct:number, actual:Object, anterior:Object}|null} Como calculaDilucion.
 */
function dilucionYahoo(series, splits, hoy) {
    return _logica.calculaDilucion(accionesAjustadas(series, splits), hoy);
}

// Peticiones al proxy: la ficha cuesta 3 (grafico, balance y estadisticas) y
// la dilucion reutiliza el grafico y el balance de la ficha. Solo si la ficha
// ya esta en la cache local, la dilucion pide esas 2.
const PETICIONES_FICHA_YAHOO = 3;
const PETICIONES_DILUCION_YAHOO = 2;

/**
 * Peticiones al proxy previstas en el modo UE (misma forma que
 * peticionesEstimadas de logica.js).
 * @param {number} nFichas Fichas que hay que descargar.
 * @param {number} nDiluciones Diluciones que hay que descargar.
 * @returns {{min:number, max:number}} Rango de peticiones (sin reintentos).
 */
function peticionesEstimadasYahoo(nFichas, nDiluciones) {
    const n = PETICIONES_FICHA_YAHOO * nFichas + PETICIONES_DILUCION_YAHOO * Math.max(0, nDiluciones - nFichas);
    return { min: n, max: n };
}

/* -------------------------------------------------------------------------
   6) SECTOR (fichero estatico docs/sectores_ue.csv)
   Yahoo no da el sector en estas tres peticiones. Se lee de un CSV
   TICKER|SECTOR generado desde el universo UE (python -m
   modulos.universo.sectores_ue) con los codigos de SECTORES_FINVIZ.
   ------------------------------------------------------------------------- */
const FICHERO_SECTORES_UE = "sectores_ue.csv";

/**
 * Lee el CSV de sectores (cabecera TICKER|SECTOR).
 * @param {string} texto Contenido del CSV.
 * @returns {Object<string,string>} Ticker en mayusculas -> codigo de sector.
 */
function parseaSectoresUE(texto) {
    const mapa = {};
    const lineas = String(texto || "").replace(/\r/g, "").split("\n").slice(1);
    for (const linea of lineas) {
        const partes = linea.split("|");
        if (partes.length < 2) continue;
        const t = partes[0].trim().toUpperCase(), s = partes[1].trim().toLowerCase();
        if (t && s) mapa[t] = s;
    }
    return mapa;
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        URL_GRAFICO_YAHOO, URL_SERIES_YAHOO, URL_COTIZACION_YAHOO, CONCEPTOS_SERIES_YAHOO, TIPOS_RESULTADOS_YAHOO,
        ANIOS_SERIES_YAHOO, urlGraficoYahoo, urlSeriesYahoo, urlEstadisticasYahoo, urlFichaYahoo,
        errorGraficoYahoo, velasYahoo, splitsYahoo, seriesYahoo,
        esPaginaEstadisticasYahoo, ETIQUETAS_ESTADISTICAS_YAHOO, MIN_ESTADISTICAS_YAHOO, extraeEstadisticasYahoo,
        MIN_FUNDAMENTALES_YAHOO, cuentaEstadisticasConDato,
        PETICIONES_FICHA_YAHOO, PETICIONES_DILUCION_YAHOO, peticionesEstimadasYahoo,
        SESIONES_SMA20, SESIONES_RSI, SESIONES_ATR, SESIONES_VOLUMEN_MEDIO, SESIONES_52_SEMANAS,
        SESIONES_MEDIO_ANIO, SESIONES_3_ANIOS,
        distanciaMediaPct, rsiWilder, atrMedio, volumenRelativo, rentabilidadSesionesPct, minimoSesiones,
        ultimoPunto, ultimoSaldo, deudaLargoPlazoSobreFondos, margenBrutoPct, fichaYahoo,
        cocienteMismaFecha, crecimientoBeneficioPct, completaEstadisticasYahoo,
        accionesAjustadas, dilucionYahoo,
        FICHERO_SECTORES_UE, parseaSectoresUE
    };
}
