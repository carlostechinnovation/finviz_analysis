/* =========================================================================
   Logica pura del comparador (sin DOM ni red) para poder testearla con Node.
   Se carga como <script> normal antes de app.js (variables globales
   compartidas, sin modulos ni bundler) y tambien se puede "require()" desde
   tests/ gracias al guard de module.exports del final.

   NOTA DE CODIFICACION: este fichero se mantiene en ASCII puro a proposito.
   Los acentos y simbolos van como escapes \uXXXX dentro de las cadenas, de
   forma que ningun editor pueda corromperlo al guardarlo en otra codificacion.
   ========================================================================= */

/* -------------------------------------------------------------------------
   1) DEFINICION DE FILTROS
   Cada codigo de filtro de Finviz se traduce a:
     - finviz : etiqueta EXACTA tal y como aparece en la ficha de la empresa
     - op     : operador de comparacion
     - valor  : umbral numerico
     - texto  : lo que se muestra en la columna "Condicion Screener"
     - escala : true si el valor puede venir con sufijo K/M/B/T (Market Cap, Float)
   ------------------------------------------------------------------------- */
const FILTROS = {
    // --- Descriptivos ---
    "cap_largeunder":         { finviz: "Market Cap",    op: "<",  valor: 200e9, texto: "< 200B",  escala: true },

    // --- Fundamentales ---
    "fa_pe_u30":              { finviz: "P/E",           op: "<",  valor: 30,    texto: "< 30" },
    "fa_fpe_u20":             { finviz: "Forward P/E",   op: "<",  valor: 20,    texto: "< 20" },
    "fa_ps_o2":               { finviz: "P/S",           op: ">",  valor: 2,     texto: "> 2" },
    "fa_evsales_u6":          { finviz: "EV/Sales",      op: "<",  valor: 6,     texto: "< 6" },
    "fa_grossmargin_o10":     { finviz: "Gross Margin",  op: ">",  valor: 10,    texto: "> 10%" },
    "fa_opermargin_o5":       { finviz: "Oper. Margin",  op: ">",  valor: 5,     texto: "> 5%" },
    "fa_curratio_o1":         { finviz: "Current Ratio", op: ">",  valor: 1,     texto: "> 1" },
    "fa_debteq_u1":           { finviz: "Debt/Eq",       op: "<",  valor: 1,     texto: "< 1" },
    "fa_ltdebteq_u1":         { finviz: "LT Debt/Eq",    op: "<",  valor: 1,     texto: "< 1" },

    // --- Crecimiento / dilucion ---
    // Finviz no tiene filtro directo de "variacion del numero de acciones".
    // El BPA creciente es el proxy: la dilucion exagerada lo aplasta aunque los
    // ingresos totales suban. Insuficiente por si solo: ver UMBRAL_DILUCION_PCT
    // y calculaDilucion() mas abajo para la deteccion real via SEC EDGAR.
    "fa_epsyoyttm_pos":       { finviz: "EPS Y/Y TTM",   op: ">",  valor: 0,     texto: "> 0% (BPA creciente: sin diluci\u00f3n exagerada)" },

    // --- Propiedad / liquidez ---
    "sh_instown_o30":         { finviz: "Inst Own",      op: ">",  valor: 30,    texto: "> 30%" },
    "sh_float_o1":            { finviz: "Shs Float",     op: ">",  valor: 1e6,   texto: "> 1M", escala: true },
    "sh_short_u10":           { finviz: "Short Float",   op: "<",  valor: 10,    texto: "< 10%" },
    "sh_relvol_o0.5":         { finviz: "Rel Volume",    op: ">",  valor: 0.5,   texto: "> 0.5" },

    // --- Tecnicos ---
    "ta_averagetruerange_o1": { finviz: "ATR (14)",      op: ">",  valor: 1,     texto: "> 1" },
    "ta_rsi_nos40":           { finviz: "RSI (14)",      op: ">",  valor: 40,    texto: "> 40 (no sobrevendido)" },
    "ta_sma20_pa":            { finviz: "SMA20",         op: ">",  valor: 0,     texto: "> 0% (precio sobre SMA20)" },
    // Comprobado contra Finviz: a5h significa "5% o mas POR ENCIMA del minimo de
    // 52 semanas", NO "cerca del maximo". El dato "52W Low" de la ficha llega
    // como "48.93 72.74%" y aNumero() se queda con el porcentaje (2o numero).
    "ta_highlow52w_a5h":      { finviz: "52W Low",       op: ">",  valor: 5,     texto: "> 5% (a 5% o m\u00e1s del m\u00ednimo)" },
    "ta_perf2_26wup":         { finviz: "Perf Half Y",   op: ">",  valor: 0,     texto: "> 0%" },
    "ta_perf_3yup":           { finviz: "Perf 3Y",       op: ">",  valor: 0,     texto: "> 0%" }
};

// Orden economico de presentacion (los filtros no listados se anaden al final)
const ORDEN = [
    "cap_largeunder",
    "fa_pe_u30", "fa_fpe_u20", "fa_ps_o2", "fa_evsales_u6",
    "fa_grossmargin_o10", "fa_opermargin_o5",
    "fa_curratio_o1", "fa_debteq_u1", "fa_ltdebteq_u1",
    "fa_epsyoyttm_pos",
    "sh_instown_o30", "sh_float_o1", "sh_short_u10", "sh_relvol_o0.5",
    "ta_averagetruerange_o1", "ta_rsi_nos40", "ta_sma20_pa",
    "ta_highlow52w_a5h", "ta_perf2_26wup", "ta_perf_3yup"
];

// Etiquetas alternativas que Finviz ha usado a lo largo del tiempo
const ALIAS = {
    "Oper. Margin": ["Operating Margin", "Opern Margin", "Operating Margin (ttm)"],
    "Gross Margin": ["Gross Margin (ttm)"],
    "Shs Float": ["Float", "Shs Float / Outstanding"],
    "ATR (14)": ["ATR"],
    "RSI (14)": ["RSI"],
    "Short Float": ["Short Float / Ratio", "Short Interest Share", "Short Float / Short Ratio"],
    "Perf Half Y": ["Perf 26W", "Perf Half", "Perf Half Year"],
    "Perf 3Y": ["Perf 3 Y", "Perf 3Year"],
    "Inst Own": ["Institutional Ownership"],
    "Rel Volume": ["Rel Vol", "Relative Volume"],
    "52W High": ["52-Week High"],
    "52W Low": ["52-Week Low"],
    "EPS Y/Y TTM": ["EPS growth TTM", "EPS Y/Y", "EPS TTM Y/Y"],
    "EV/Sales": ["EV / Sales"],
    "Forward P/E": ["Fwd P/E"],
    "LT Debt/Eq": ["LT Debt/Equity"],
    "Debt/Eq": ["Debt/Equity", "Total Debt/Equity"]
};

// --- Deteccion de dilucion fuerte (fuente: SEC EDGAR, no Finviz) ---
// Finviz no publica el historico de acciones en circulacion, solo el valor
// actual. Por eso fa_epsyoyttm_pos (EPS creciente) es solo un proxy indirecto
// de "sin dilucion": una empresa con perdidas que se reducen puede mostrar
// EPS Y/Y TTM positivo mientras emite acciones nuevas de forma masiva.
// Caso real verificado: BFRI tiene EPS Y/Y TTM +73% en Finviz (pasa ese
// filtro) pero sus acciones en circulacion subieron +40% en un anio segun
// SEC EDGAR (10.14M en 2025-06-30 -> 14.21M en 2026-06-30).
// Los datos "as filed" de SEC EDGAR anteriores a un split no siempre se
// reexpresan: si salta la alerta, se ajustan con los splits de Yahoo
// (calculaDilucionConSplits) para que un split no parezca una dilucion.
const UMBRAL_DILUCION_PCT = 20;         // % de aumento en ~1 anio = dilucion fuerte
const TOLERANCIA_DILUCION_DIAS = 120;   // margen para localizar el dato de "hace 1 anio"
// El dato mas reciente no puede tener mas de ~18 meses: un 10-K anual mas el
// plazo de presentacion. Mas viejo es una etiqueta XBRL abandonada, no "hoy".
const ANTIGUEDAD_MAX_DILUCION_DIAS = 550;
// Una recompra no reduce el 90% de las acciones en un anio: eso es un error de
// escala en el XBRL (miles frente a unidades), no un dato.
const CAIDA_MAX_CREIBLE_PCT = -90;
const XBRL_TAGS_SHARES = [
    "us-gaap/CommonStockSharesOutstanding",
    "dei/EntityCommonStockSharesOutstanding",
    "us-gaap/CommonStockSharesIssued"
];

/* -------------------------------------------------------------------------
   2) UTILIDADES
   ------------------------------------------------------------------------- */
/**
 * Normaliza una etiqueta para compararla sin importar mayusculas ni signos.
 * @param {*} s Texto de entrada.
 * @returns {string} Solo letras minusculas y digitos.
 */
function normaliza(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Colapsa los espacios internos y recorta los bordes.
 * @param {*} s Texto de entrada.
 * @returns {string} Texto limpio.
 */
function limpia(s) {
    return String(s).replace(/\s+/g, " ").trim();
}

// Conjunto de etiquetas que sabemos leer -> sirve para validar una descarga
const ETIQUETAS_CONOCIDAS = new Set();
(function construyeConocidas() {
    for (const codigo of Object.keys(FILTROS)) {
        const etiqueta = FILTROS[codigo].finviz;
        ETIQUETAS_CONOCIDAS.add(normaliza(etiqueta));
        for (const alt of (ALIAS[etiqueta] || [])) ETIQUETAS_CONOCIDAS.add(normaliza(alt));
    }
})();

/**
 * Convierte "1,234.5", "12.34%", "+3.2%", "3.45T", "-" ... a numero.
 * @param {*} txt Valor tal y como llega de Finviz.
 * @param {boolean} [escala] true para aplicar los sufijos K/M/B/T.
 * @returns {number} El numero, o NaN si no hay dato.
 */
function aNumero(txt, escala) {
    if (txt === undefined || txt === null) return NaN;
    let s = String(txt).trim();
    if (!s || s === "-" || s === "N/A") return NaN;

    // Campos combinados tipo "0.61% / 1.20" -> nos quedamos con el primero
    s = s.split("/")[0].trim();
    s = s.replace(/,/g, "").replace(/%/g, "").replace(/\$/g, "").replace(/^\+/, "").trim();

    // El lector jina.ai junta a veces dos numeros en un campo (p.ej. "52W High"
    // llega como "344.57 -4.75%"): el segundo es el que usan los filtros.
    if (/\s/.test(s)) s = s.split(/\s+/).pop();

    const m = s.match(/^(-?\d*\.?\d+)\s*([KMBT])?$/i);
    if (!m) return NaN;

    let n = parseFloat(m[1]);
    if (escala && m[2]) {
        n *= { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[m[2].toUpperCase()];
    }
    return n;
}

/**
 * Aplica un operador de comparacion de filtro.
 * @param {number} valor Valor de la empresa.
 * @param {string} op Uno de ">", ">=", "<", "<=".
 * @param {number} umbral Umbral del filtro.
 * @returns {boolean|null} Resultado, o null si el operador no se conoce.
 */
function compara(valor, op, umbral) {
    switch (op) {
        case ">":  return valor >  umbral;
        case ">=": return valor >= umbral;
        case "<":  return valor <  umbral;
        case "<=": return valor <= umbral;
    }
    return null;
}

/**
 * Busca una etiqueta en los datos de la empresa, probando alias y normalizacion.
 * @param {Object<string,string>} datos Pares etiqueta -> valor de la ficha.
 * @param {string} etiqueta Etiqueta de Finviz buscada.
 * @returns {string|undefined} El valor, o undefined si no aparece.
 */
function buscaValor(datos, etiqueta) {
    if (datos[etiqueta] !== undefined) return datos[etiqueta];

    for (const alt of (ALIAS[etiqueta] || [])) {
        if (datos[alt] !== undefined) return datos[alt];
    }

    const objetivo = normaliza(etiqueta);
    for (const k of Object.keys(datos)) {
        if (normaliza(k) === objetivo) return datos[k];
    }
    return undefined;
}

/**
 * Igual que buscaValor, pero sobre el glosario de descripciones.
 * @param {Object<string,string>} descripciones Etiqueta -> descripcion.
 * @param {string} etiqueta Etiqueta de Finviz buscada.
 * @returns {string} La descripcion, o "" si no hay.
 */
function buscaDescripcion(descripciones, etiqueta) {
    if (descripciones[etiqueta]) return descripciones[etiqueta];
    for (const alt of (ALIAS[etiqueta] || [])) {
        if (descripciones[alt]) return descripciones[alt];
    }
    const objetivo = normaliza(etiqueta);
    for (const k of Object.keys(descripciones)) {
        if (normaliza(k) === objetivo) return descripciones[k];
    }
    return "";
}

/* -------------------------------------------------------------------------
   3) EXTRACCION DE DATOS
   ------------------------------------------------------------------------- */

// Recorre el markdown que devuelve r.jina.ai buscando pares "Clave**Valor**"
// (o, con enlaces, "[Clave](url)[**Valor**](url)"). r.jina.ai NO garantiza un
// salto de linea por campo: a veces los mete todos seguidos en una sola linea,
// asi que se busca en todo el texto en vez de trocear por lineas. El valor se
// limita a una sola linea y pocos caracteres para no confundirlo con frases
// sueltas en negrita (p.ej. el precio "**339.08**" o avisos de marketing) que
// no van precedidas de una etiqueta real.
/**
 * Extrae los pares etiqueta -> valor de la ficha de Finviz en markdown.
 * @param {string} texto Respuesta de r.jina.ai.
 * @returns {Object<string,string>} Pares encontrados (gana la primera aparicion).
 */
function extraeDatosMarkdown(texto) {
    const datos = {};
    const limpio = String(texto).replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

    const re = /([A-Za-z0-9][A-Za-z0-9 /().%+-]{0,30})\*\*([^*\r\n]{1,40}?)\*\*/g;
    let m;
    while ((m = re.exec(limpio)) !== null) {
        const clave = limpia(m[1]);
        const valor = limpia(m[2]);
        if (!clave || !valor) continue;
        if (clave.length > 32) continue;
        if (/^[\d.,%+-]+$/.test(clave)) continue;   // la "clave" es un numero -> no es un par
        if (datos[clave] === undefined) datos[clave] = valor;
    }
    return datos;
}

/**
 * Cuenta cuantas etiquetas de los datos sabe leer la app (FILTROS + ALIAS).
 * @param {Object<string,string>} datos Pares etiqueta -> valor.
 * @returns {number} Numero de etiquetas reconocidas.
 */
function cuentaConocidos(datos) {
    let n = 0;
    for (const k of Object.keys(datos)) {
        if (ETIQUETAS_CONOCIDAS.has(normaliza(k))) n++;
    }
    return n;
}

/* -------------------------------------------------------------------------
   4) DETECCION DE DILUCION (SEC EDGAR)
   ------------------------------------------------------------------------- */

// r.jina.ai esta pensado para paginas HTML: antepone metadatos tipo
// "Title: ...\nURL Source: ...\nMarkdown Content:\n" antes del contenido y
// puede reformatear texto como si fuera prosa. Contra un endpoint JSON (SEC
// EDGAR) eso rompe un JSON.parse() directo. Como esta app no tiene servidor
// donde depurar el problema en caliente, se extrae el primer objeto JSON
// valido buscando desde la primera "{" hasta la ultima "}" de la respuesta,
// en vez de asumir que el cuerpo entero es JSON limpio.
/**
 * Extrae el objeto JSON que va entre la primera "{" y la ultima "}".
 * @param {string} texto Respuesta del proxy.
 * @returns {Object|null} El objeto, o null si no hay JSON valido.
 */
function extraeJSON(texto) {
    const inicio = texto.indexOf("{");
    const fin = texto.lastIndexOf("}");
    if (inicio === -1 || fin === -1 || fin <= inicio) return null;
    try {
        return JSON.parse(texto.slice(inicio, fin + 1));
    } catch (e) {
        return null;
    }
}

// Compara el ultimo dato disponible con el mas cercano a "hace 1 anio".
// Con "hoy" (ms o Date), exige ademas que el ultimo dato sea reciente: una
// empresa que dejo de usar esa etiqueta XBRL hace anios (p.ej. al pasar a
// informar por clase de accion) devolvia una "dilucion" de 2010-2011 como si
// fuera del ultimo anio. Tambien descarta ceros y caidas imposibles (errores
// de escala en el propio XBRL: CPK declaro 23.544 millones de acciones en
// 2025-08 y 24 millones en 2026-08). Devuelve null si no hay comparacion fiable.
//
// Una misma fecha puede venir varias veces, una por cada informe que la
// declara: tras un split, los informes posteriores la reexpresan ajustada.
// Se usa siempre el dato del informe mas reciente (campo "filed"), para no
// comparar una cifra ajustada con otra sin ajustar. Caso real: IESC hizo un
// split 2x1 en 2026-08; su 10-K de 2025-11-21 declara 19.854.463 acciones a
// 2025-09-30 y el de 2026-11-20 reexpresa esa fecha en 39.708.926. Mezclando
// las dos salia una "dilucion" de +100,6% en vez de +0,3%.
/**
 * Deja un solo dato por fecha: el del informe presentado mas tarde.
 * @param {Array<{end:string,val:number,filed?:string}>} puntos Serie XBRL.
 * @returns {Array<Object>} Un punto por fecha "end" (orden no garantizado).
 */
function ultimoDatoPorFecha(puntos) {
    const porFecha = new Map();
    for (const p of puntos) {
        const previo = porFecha.get(p.end);
        if (!previo || String(p.filed || "") > String(previo.filed || "")) porFecha.set(p.end, p);
    }
    return Array.from(porFecha.values());
}

/**
 * Calcula la variacion de acciones en circulacion en ~1 anio.
 * @param {Array<{end:string,val:number}>} puntos Serie XBRL de la SEC.
 * @param {number|Date} [hoy] Fecha de referencia para descartar datos viejos.
 * @returns {{pct:number,actual:Object,anterior:Object}|null} Variacion o null.
 */
function calculaDilucion(puntos, hoy) {
    if (!Array.isArray(puntos)) return null;
    const validos = ultimoDatoPorFecha(
        puntos.filter(p => p && p.end && typeof p.val === "number" && p.val > 0))
        .sort((a, b) => new Date(a.end) - new Date(b.end));
    if (validos.length < 2) return null;

    const actual = validos[validos.length - 1];
    const fechaActual = new Date(actual.end);
    if (hoy !== undefined &&
        new Date(hoy).getTime() - fechaActual.getTime() > ANTIGUEDAD_MAX_DILUCION_DIAS * 24 * 3600 * 1000) {
        return null;
    }
    const objetivoMs = fechaActual.getTime() - 365 * 24 * 3600 * 1000;

    let anterior = null, mejorDist = Infinity;
    for (const p of validos) {
        if (p === actual) continue;
        const dist = Math.abs(new Date(p.end).getTime() - objetivoMs);
        if (dist < mejorDist) { mejorDist = dist; anterior = p; }
    }
    if (!anterior || mejorDist > TOLERANCIA_DILUCION_DIAS * 24 * 3600 * 1000) return null;
    if (anterior.val <= 0) return null;

    const pct = ((actual.val - anterior.val) / anterior.val) * 100;
    if (pct <= CAIDA_MAX_CREIBLE_PCT) return null;
    return { pct: pct, actual: actual, anterior: anterior };
}

// Yahoo anota tambien las escisiones (spin-offs) como splits, con factores como
// 1281:1000. No cambian el numero de acciones: ajustar por ellas taparia una
// dilucion real. Un split de verdad es una fraccion sencilla (10:1, 3:2, 21:20).
const DENOMINADOR_MAX_SPLIT = 20;

/**
 * Indica si un factor es el de un split de acciones (fraccion sencilla).
 * @param {number} factor Acciones nuevas por cada antigua (0.1 en un 1x10).
 * @returns {boolean} true si el factor o su inverso es n/k con k <= DENOMINADOR_MAX_SPLIT.
 */
function esFactorDeSplit(factor) {
    if (!isFinite(factor) || factor <= 0) return false;
    const f = factor >= 1 ? factor : 1 / factor;
    for (let k = 1; k <= DENOMINADOR_MAX_SPLIT; k++) {
        if (Math.abs(f * k - Math.round(f * k)) < 1e-6) return true;
    }
    return false;
}

/**
 * Pasa a acciones de hoy una serie de SEC EDGAR: un solo dato por fecha (el del
 * informe mas reciente), multiplicado por los splits posteriores a la
 * presentacion de ese informe. Manda la fecha de presentacion y no la del dato:
 * un informe presentado tras el split ya trae las fechas antiguas ajustadas
 * (caso IESC) y ajustarlas otra vez las duplicaria.
 * @param {Array<{end:string,val:number,filed?:string}>} puntos Serie XBRL.
 * @param {Array<{ms:number, factor:number}>} splits Salida de splitsYahoo.
 * @returns {Array<{end:string,val:number,filed:(string|undefined)}>} Serie ajustada.
 */
function ajustaPorSplits(puntos, splits) {
    if (!Array.isArray(puntos)) return [];
    const reales = splits.filter(s => esFactorDeSplit(s.factor))
        .map(s => ({ fecha: new Date(s.ms).toISOString().slice(0, 10), factor: s.factor }));
    return ultimoDatoPorFecha(puntos.filter(p => p && p.end && typeof p.val === "number" && p.val > 0)).map(p => {
        const presentado = String(p.filed || p.end);
        let val = p.val;
        for (const s of reales) if (presentado < s.fecha) val *= s.factor;
        return { end: p.end, val: val, filed: p.filed };
    });
}

/**
 * Dilucion descontando los splits. Si el ajuste no cambia nada o no da una
 * comparacion fiable, devuelve null y vale el calculo sin ajustar.
 * @param {Array<{end:string,val:number,filed?:string}>} puntos Serie XBRL.
 * @param {Array<{ms:number, factor:number}>} splits Salida de splitsYahoo.
 * @param {number|Date} hoy Fecha de referencia.
 * @returns {{pct:number,actual:Object,anterior:Object,ajustadaPorSplit:boolean}|null} Dilucion ajustada, o null.
 */
function calculaDilucionConSplits(puntos, splits, hoy) {
    const sinAjustar = calculaDilucion(puntos, hoy);
    const r = calculaDilucion(ajustaPorSplits(puntos, splits), hoy);
    if (!sinAjustar || !r || Math.abs(r.pct - sinAjustar.pct) < 1e-6) return null;
    return { pct: r.pct, actual: r.actual, anterior: r.anterior, ajustadaPorSplit: true };
}

/* -------------------------------------------------------------------------
   5) LIMITE DE PETICIONES AL PROXY Y REINTENTOS
   r.jina.ai sin clave admite 20 peticiones por minuto y por IP (cabecera
   "x-ratelimit-limit: 20, 20;w=60", comprobada el 2026-09-29). Lanzar las
   fichas de 55 tickers a la vez devolvia HTTP 429 a 35 de ellas: los datos
   existian en Finviz, era el proxy el que las rechazaba. Todas las llamadas al
   proxy pasan por una unica cola que respeta ese cupo con margen.
   ------------------------------------------------------------------------- */
const PROXY_MAX_POR_MINUTO = 18;      // cupo real 20/min: se deja margen
const PROXY_VENTANA_MS = 60000;
const PROXY_MAX_SIMULTANEAS = 4;
const PROXY_MAX_INTENTOS = 4;
const PROXY_PAUSA_429_MS = 30000;     // si aun asi llega un 429, se para la cola
const PRIORIDAD_FINVIZ = 0;           // las fichas antes que la dilucion (SEC)
const PRIORIDAD_SEC = 1;

/* -------------------------------------------------------------------------
   5b) PROXY PROPIO PARA FINVIZ, SEC EDGAR Y YAHOO (proxy/, Cloudflare Worker)
   r.jina.ai bloquea a veces finviz.com para TODOS sus usuarios anonimos (el
   2026-12-22, cinco bloqueos seguidos de una hora): sin fichas, ninguna
   celda se rellena. El Worker de proxy/ pide la ficha a Finviz y devuelve
   solo la cabecera y la tabla de fundamentales, en el mismo formato que
   r.jina.ai (extraeDatosMarkdown, extraeSector y errorDestinoProxy no
   cambian). Tambien entrega los JSON de SEC EDGAR de la dilucion (?sec=URL):
   la SEC limita a r.jina.ai (HTTP 429 durante 10 minutos, comprobado el
   2026-12-23), y el Worker se identifica ante ella con el contacto que exige.
   Todo se le pide primero a el; si no responde (salvo que Finviz o la SEC
   digan que el dato no existe: 404), se pide a r.jina.ai como antes. Las tres
   peticiones a Yahoo del modo UE van igual (?yahoo=URL): r.jina.ai tambien
   bloquea finance.yahoo.com (una hora, el 2026-12-23). Con ?sin_proxy_propio
   en la URL no se usa.
   Tiene su propia cola, de una en una y con una espera aleatoria de 0,8 a 2 s
   entre peticiones, el mismo rango que la ingesta de bolsa
   (ingesta_wait_min/max): no gasta el cupo de r.jina.ai y no pide a Finviz ni
   a la SEC a un ritmo fijo de robot.
   ------------------------------------------------------------------------- */
const URL_PROXY_PROPIO = "https://finviz-ficha.misproyectostic.workers.dev/";
const PROXY_PROPIO_MAX_POR_MINUTO = 60;
const PROXY_PROPIO_MAX_SIMULTANEAS = 1;
const PROXY_PROPIO_ESPERA_MIN_MS = 800;
const PROXY_PROPIO_ESPERA_MAX_MS = 2000;
// Duracion tipica de una peticion al Worker (~0,35 s medidos el 2026-12-23),
// solo para estimar el tiempo de una comparacion.
const PROXY_PROPIO_DURACION_TIPICA_MS = 400;
const PARAM_SIN_PROXY_PROPIO = "sin_proxy_propio";

/**
 * URL del proxy propio para la ficha de un ticker de Finviz.
 * @param {string} ticker Ticker.
 * @returns {string} URL del Worker.
 */
function urlProxyPropio(ticker) {
    return URL_PROXY_PROPIO + "?t=" + encodeURIComponent(ticker);
}

/**
 * URL del proxy propio para un JSON de SEC EDGAR.
 * @param {string} objetivo URL de la SEC (mapeo CIK o companyconcept).
 * @returns {string} URL del Worker.
 */
function urlProxyPropioSEC(objetivo) {
    return URL_PROXY_PROPIO + "?sec=" + encodeURIComponent(objetivo);
}

/**
 * URL del proxy propio para una de las tres peticiones a Yahoo del modo UE.
 * @param {string} objetivo URL de Yahoo (yahoo_ue.js).
 * @returns {string} URL del Worker.
 */
function urlProxyPropioYahoo(objetivo) {
    return URL_PROXY_PROPIO + "?yahoo=" + encodeURIComponent(objetivo);
}

/**
 * Minutos que tardara la cola del proxy propio en n peticiones: una tras
 * otra, cada una con su duracion tipica y la espera aleatoria.
 * @param {{min:number, max:number}} p Peticiones previstas (peticionesEstimadas).
 * @returns {{min:number, max:number}} Minutos, como minimo 1.
 */
function minutosProxyPropio(p) {
    const minutos = (n, esperaMs) => Math.max(1, Math.ceil(n * (esperaMs + PROXY_PROPIO_DURACION_TIPICA_MS) / 60000));
    return { min: minutos(p.min, PROXY_PROPIO_ESPERA_MIN_MS), max: minutos(p.max, PROXY_PROPIO_ESPERA_MAX_MS) };
}

/**
 * Indica si los datos se piden primero al proxy propio, en los dos mercados.
 * @param {URLSearchParams} parametros Parametros de la URL.
 * @returns {boolean} true salvo con ?sin_proxy_propio.
 */
function usaProxyPropio(parametros) {
    return !parametros.has(PARAM_SIN_PROXY_PROPIO);
}

// Cola con prioridad que no arranca mas de maxPorVentana tareas en cada
// ventana deslizante de ventanaMs, ni mas de maxSimultaneas a la vez. A igual
// prioridad, por orden de llegada. "reloj" solo se inyecta en los tests. Con
// "separacion" ({minMs, maxMs, aleatorio}), al terminar cada tarea se espera
// un tiempo aleatorio entre minMs y maxMs antes de arrancar la siguiente
// (aleatorio() en [0, 1); Math.random si no se da).
/**
 * Crea la cola con cupo por ventana deslizante y maximo de tareas simultaneas.
 * @param {number} maxPorVentana Arranques maximos por ventana.
 * @param {number} ventanaMs Duracion de la ventana en ms.
 * @param {number} maxSimultaneas Tareas en vuelo como maximo.
 * @param {function():number} [reloj] Reloj inyectable (tests).
 * @param {{minMs:number, maxMs:number, aleatorio?:function():number}} [separacion]
 *     Espera aleatoria tras cada tarea.
 * @returns {{encola:Function,pausa:Function,pendientes:Function}} La cola.
 */
function creaLimitador(maxPorVentana, ventanaMs, maxSimultaneas, reloj, separacion) {
    reloj = reloj || Date.now;
    const aleatorio = (separacion && separacion.aleatorio) || Math.random;
    const inicios = [];
    const cola = [];
    let activas = 0, orden = 0, pausaHasta = 0, temporizador = null;

    /** Milisegundos que hay que esperar antes del siguiente arranque. */
    function esperaNecesaria(ahora) {
        while (inicios.length && ahora - inicios[0] >= ventanaMs) inicios.shift();
        let espera = Math.max(0, pausaHasta - ahora);
        if (inicios.length >= maxPorVentana) {
            espera = Math.max(espera, inicios[0] + ventanaMs - ahora);
        }
        return espera;
    }

    /** Arranca todas las tareas que el cupo permita ahora mismo. */
    function bombea() {
        if (temporizador) return;
        while (cola.length && activas < maxSimultaneas) {
            const ahora = reloj();
            const espera = esperaNecesaria(ahora);
            if (espera > 0) {
                temporizador = setTimeout(() => { temporizador = null; bombea(); }, espera);
                return;
            }
            cola.sort((a, b) => a.prioridad - b.prioridad || a.orden - b.orden);
            const tarea = cola.shift();
            inicios.push(ahora);
            activas++;
            // Se libera el hueco ANTES de avisar a quien espera la tarea.
            const libera = () => {
                activas--;
                if (separacion) {
                    const espera = separacion.minMs + aleatorio() * (separacion.maxMs - separacion.minMs);
                    pausaHasta = Math.max(pausaHasta, reloj() + espera);
                }
                bombea();
            };
            Promise.resolve()
                .then(tarea.fn)
                .then(v => { libera(); tarea.resolve(v); },
                      e => { libera(); tarea.reject(e); });
        }
    }

    return {
        encola(fn, prioridad) {
            return new Promise((resolve, reject) => {
                cola.push({ fn: fn, prioridad: prioridad || 0, orden: orden++, resolve: resolve, reject: reject });
                bombea();
            });
        },
        pausa(ms) {
            pausaHasta = Math.max(pausaHasta, reloj() + ms);
        },
        pendientes() {
            return cola.length + activas;
        }
    };
}

// Un fallo merece otro intento si es transitorio: red/timeout (status 0),
// 408, 429 (cupo del proxy) o 5xx. Un 404 o un 403 no se arreglan insistiendo.
/**
 * Indica si un fallo HTTP merece otro intento.
 * @param {number} status Codigo HTTP (0 = red o timeout).
 * @returns {boolean} true si es transitorio.
 */
function esReintentable(status) {
    return status === 0 || status === 408 || status === 429 || status >= 500;
}

// r.jina.ai responde HTTP 200 aunque la web de destino falle, y lo avisa en
// una linea "Warning: Target URL returned error NNN". Devuelve ese NNN, o null.
/**
 * Lee el codigo de error del destino que r.jina.ai avisa en su cabecera.
 * @param {string} texto Respuesta del proxy.
 * @returns {number|null} Codigo HTTP del destino, o null si no hay aviso.
 */
function errorDestinoProxy(texto) {
    const m = /Target URL returned error (\d{3})/.exec(String(texto).slice(0, 2000));
    return m ? parseInt(m[1], 10) : null;
}

// Cuando es r.jina.ai quien rechaza la peticion (403, 429...), explica el
// motivo con un JSON en el cuerpo: {"name":"AbuseAlleviationError","message":
// "Anonymous access to domain finviz.com blocked until <fecha> due to previous
// abuse found on <url>: ..."}. Ese bloqueo es por dominio para TODOS los
// usuarios anonimos, no por IP (comprobado el 2026-10-17: lo provoco una
// peticion ajena a t=GS y duro unos 15 minutos). Sin leer el cuerpo, el log
// solo decia "HTTP 403".
/**
 * Interpreta el cuerpo de un error propio de r.jina.ai.
 * @param {string} cuerpo Cuerpo de la respuesta de error.
 * @returns {{nombre:string, mensaje:string, dominio:(string|null),
 *     hastaMs:(number|null)}|null} Datos del error (dominio y hastaMs solo si
 *     es un bloqueo de dominio), o null si no es un error JSON de r.jina.ai.
 */
function interpretaErrorProxy(cuerpo) {
    const json = extraeJSON(String(cuerpo || ""));
    if (!json || typeof json !== "object") return null;
    const mensaje = limpia(String(json.readableMessage || json.message || ""));
    const nombre = String(json.name || "");
    if (!mensaje && !nombre) return null;
    const dominio = /access to domain (\S+) blocked/i.exec(mensaje);
    const hasta = /blocked until (.+?GMT[+-]\d{4})/i.exec(mensaje);
    const hastaMs = hasta ? Date.parse(hasta[1]) : NaN;
    return {
        nombre: nombre,
        mensaje: mensaje,
        dominio: dominio ? dominio[1] : null,
        hastaMs: isNaN(hastaMs) ? null : hastaMs
    };
}

// Selector CSS de la ficha de Finviz. Se pasa a r.jina.ai en la cabecera
// X-Target-Selector para que devuelva SOLO la tabla de fundamentales
// (.snapshot-table2) y los enlaces de cabecera de la ficha
// (.quote-header_category: sector, industria, pais...), de donde sale el
// sector (extraeSector). Sin selector, Jina elige por su cuenta el "contenido
// principal" de la pagina y, en fichas con muchas noticias, se queda con la
// lista de noticias y omite la tabla (comprobado el 2026-11-19 con EMBC: 0
// campos reconocidos sin selector, 21 con el; AAPL, 21 en ambos casos). La
// lista con coma devuelve las dos partes en una sola peticion (comprobado el
// 2026-11-24 con AAPL).
const SELECTOR_FICHA_FINVIZ = ".quote-header_category, .snapshot-table2";

// Si la pagina no contiene el selector pedido (ticker inexistente, que Finviz
// manda a su buscador, o un cambio de HTML de Finviz), r.jina.ai responde
// HTTP 422 con {"name":"AssertionFailureError","message":"No content
// available for URL ... with target selector ..."} (comprobado el 2026-11-19).
/**
 * Detecta la respuesta de r.jina.ai "el selector pedido no existe en la pagina".
 * @param {number} status Codigo HTTP de la respuesta del proxy.
 * @param {string} cuerpo Cuerpo de la respuesta de error.
 * @returns {boolean} true si conviene repetir la peticion sin selector.
 */
function esSinContenidoSelector(status, cuerpo) {
    if (status !== 422) return false;
    const info = interpretaErrorProxy(cuerpo);
    return !!info && /no content available/i.test(info.mensaje);
}

// Finviz redirige un ticker inexistente a su pagina de busqueda: el proxy la
// devuelve con "Title: Search". Es definitivo, no merece reintento.
/**
 * Detecta la pagina de busqueda de Finviz (ticker inexistente).
 * @param {string} texto Respuesta del proxy.
 * @returns {boolean} true si Finviz no reconoce el ticker.
 */
function esBusquedaFinviz(texto) {
    return /^Title:\s*Search\s*$/m.test(String(texto).slice(0, 500));
}

/**
 * Minutos que tardara la cola en despachar n peticiones al ritmo permitido.
 * @param {number} nPeticiones Peticiones previstas.
 * @param {number} [porMinuto] Ritmo de la cola (por defecto, el de r.jina.ai).
 * @returns {number} Minutos, como minimo 1.
 */
function minutosEstimados(nPeticiones, porMinuto) {
    return Math.max(1, Math.ceil(nPeticiones / (porMinuto || PROXY_MAX_POR_MINUTO)));
}

// Cada ficha cuesta 1 peticion a Finviz y cada dilucion de 1 a 3 a SEC EDGAR,
// mas una unica para el mapeo ticker->CIK si hay alguna dilucion que pedir.
// Lo que ya esta en la cache local (seccion 8) no cuenta.
/**
 * Peticiones al proxy previstas para una comparacion.
 * @param {number} nFichas Fichas de Finviz que hay que descargar.
 * @param {number} nDiluciones Diluciones de SEC EDGAR que hay que descargar.
 * @returns {{min:number, max:number}} Rango de peticiones.
 */
function peticionesEstimadas(nFichas, nDiluciones) {
    const mapeo = nDiluciones > 0 ? 1 : 0;
    return { min: nFichas + nDiluciones + mapeo, max: nFichas + 3 * nDiluciones + mapeo };
}

/* -------------------------------------------------------------------------
   6) EVALUACION DE CASILLAS, PUNTUACION Y ORDEN DE COLUMNAS
   La puntuacion prima la SOLVENCIA (ver diseno_funcional.md SS7): cada filtro
   da unos puntos segun cuanto cumpla o incumpla y otros si falta el dato
   (N/A). La fila de dilucion solo resta: PUNTOS_ALERTA_DILUCION si hay
   alerta, 0 en otro caso. Una casilla sin ficha (descarga pendiente o
   fallida) vale 0: un fallo del proxy no dice nada de la empresa.
   ------------------------------------------------------------------------- */

// Pesos por codigo de filtro. En los "tramos" se aplica el primero cuya
// comparacion (op, limite) se cumple. Sus limites coinciden con la condicion
// del screener (p.ej. LT Debt/Eq < 1), asi que un tramo positivo es siempre
// una casilla verde y uno negativo una roja. "cumple" e "incumple" valen el
// mejor y el peor tramo. "patrimonio": con fondos propios negativos Finviz
// pone "-" en el ratio; se trata como el peor tramo (ver hayPatrimonioNegativo).
//
// Fuera de la solvencia, cumplir o incumplir "poco" vale ~0.7 veces el peso de
// referencia y "mucho" ~1.3 veces (casi el doble), con los cortes cerca de la
// mediana para que la nota esperada no cambie y el umbral de PUNTOS_MINIMOS_COMPRA
// siga seleccionando casi las mismas empresas (diseno_funcional.md SS7.7).
// P/S, Rel Volume y ATR no tienen grados: cumplirlos "mucho" no es mejor.
const PESOS_FILTROS = {
    // --- Solvencia (por tramos) ---
    "fa_ltdebteq_u1": { cumple: 4, na: -1, incumple: -4, patrimonio: true, tramos: [
        { op: "<",  limite: 0.3, puntos: 4 },
        { op: "<",  limite: 0.6, puntos: 3 },
        { op: "<",  limite: 1,   puntos: 1.5 },
        { op: "<=", limite: 2,   puntos: -2 },
        { op: ">",  limite: 2,   puntos: -4 }
    ] },
    "fa_debteq_u1": { cumple: 3, na: -1, incumple: -3, patrimonio: true, tramos: [
        { op: "<",  limite: 0.5, puntos: 3 },
        { op: "<",  limite: 1,   puntos: 1.5 },
        { op: "<=", limite: 2,   puntos: -1.5 },
        { op: ">",  limite: 2,   puntos: -3 }
    ] },
    // Graham pedia un Current Ratio de 2 o mas para el inversor defensivo.
    "fa_curratio_o1": { cumple: 3, na: -1, incumple: -3, tramos: [
        { op: ">=", limite: 2,   puntos: 3 },
        { op: ">=", limite: 1.5, puntos: 2.5 },
        { op: ">",  limite: 1,   puntos: 1.5 },
        { op: ">=", limite: 0.8, puntos: -1.5 },
        { op: "<",  limite: 0.8, puntos: -3 }
    ] },

    // --- Capacidad de pago ---
    // Margen operativo negativo = perdida operativa: el peor tramo.
    "fa_opermargin_o5": { cumple: 3.25, na: -0.5, incumple: -3.25, tramos: [
        { op: ">=", limite: 20, puntos: 3.25 },
        { op: ">",  limite: 5,  puntos: 1.75 },
        { op: ">=", limite: 0,  puntos: -1.75 },
        { op: "<",  limite: 0,  puntos: -3.25 }
    ] },
    "fa_epsyoyttm_pos": { cumple: 1.95, na: 0, incumple: -1.95, tramos: [
        { op: ">=", limite: 40,  puntos: 1.95 },
        { op: ">",  limite: 0,   puntos: 1.05 },
        { op: ">=", limite: -50, puntos: -1.05 },
        { op: "<",  limite: -50, puntos: -1.95 }
    ] },
    "fa_grossmargin_o10": { cumple: 1.3, na: 0, incumple: -1.3, tramos: [
        { op: ">=", limite: 45, puntos: 1.3 },
        { op: ">",  limite: 10, puntos: 0.7 },
        { op: ">=", limite: 0,  puntos: -0.7 },
        { op: "<",  limite: 0,  puntos: -1.3 }
    ] },

    // --- Valoracion: en P/E y Forward P/E Finviz pone "-" si hay perdidas ---
    "fa_fpe_u20": { cumple: 1.3, na: -1, incumple: -0.65, tramos: [
        { op: "<",  limite: 12, puntos: 1.3 },
        { op: "<",  limite: 20, puntos: 0.7 },
        { op: "<=", limite: 30, puntos: -0.35 },
        { op: ">",  limite: 30, puntos: -0.65 }
    ] },
    // Graham pedia un P/E de 15 como maximo para el inversor defensivo.
    "fa_pe_u30": { cumple: 0.95, na: -1, incumple: -0.65, tramos: [
        { op: "<",  limite: 15, puntos: 0.95 },
        { op: "<",  limite: 30, puntos: 0.55 },
        { op: "<=", limite: 50, puntos: -0.35 },
        { op: ">",  limite: 50, puntos: -0.65 }
    ] },
    "fa_evsales_u6": { cumple: 0.65, na: 0, incumple: -0.65, tramos: [
        { op: "<",  limite: 2,  puntos: 0.65 },
        { op: "<",  limite: 6,  puntos: 0.35 },
        { op: "<=", limite: 10, puntos: -0.35 },
        { op: ">",  limite: 10, puntos: -0.65 }
    ] },
    "fa_ps_o2": { cumple: 0.25, na: 0, incumple: -0.25 },

    // --- Propiedad / liquidez bursatil ---
    "sh_short_u10": { cumple: 1.3, na: 0, incumple: -1.3, tramos: [
        { op: "<",  limite: 4,  puntos: 1.3 },
        { op: "<",  limite: 10, puntos: 0.7 },
        { op: "<=", limite: 15, puntos: -0.7 },
        { op: ">",  limite: 15, puntos: -1.3 }
    ] },
    "sh_instown_o30": { cumple: 0.65, na: 0, incumple: -0.65, tramos: [
        { op: ">=", limite: 85, puntos: 0.65 },
        { op: ">",  limite: 30, puntos: 0.35 },
        { op: ">=", limite: 15, puntos: -0.35 },
        { op: "<",  limite: 15, puntos: -0.65 }
    ] },
    "sh_float_o1": { cumple: 0.32, na: 0, incumple: -0.32, tramos: [
        { op: ">=", limite: 100e6, puntos: 0.32 },
        { op: ">",  limite: 1e6,   puntos: 0.18 },
        { op: ">=", limite: 0.5e6, puntos: -0.18 },
        { op: "<",  limite: 0.5e6, puntos: -0.32 }
    ] },
    "sh_relvol_o0.5": { cumple: 0.25, na: 0, incumple: 0 },

    // --- Descriptivo: ser mega-cap resta (criterio del usuario). Por debajo de
    // 2B vale menos: el tamano pequeno aumenta el riesgo de quiebra (Ohlson).
    "cap_largeunder": { cumple: 1.3, na: 0, incumple: -1.3, tramos: [
        { op: "<",  limite: 2e9,   puntos: 0.7 },
        { op: "<",  limite: 50e9,  puntos: 1.3 },
        { op: "<",  limite: 200e9, puntos: 0.7 },
        { op: "<=", limite: 500e9, puntos: -0.7 },
        { op: ">",  limite: 500e9, puntos: -1.3 }
    ] },

    // --- Tecnicos (desempate) ---
    // Una caida a 3 anos no resta, sea poca o mucha (criterio del usuario).
    "ta_perf_3yup": { cumple: 0.65, na: 0, incumple: 0, tramos: [
        { op: ">=", limite: 75, puntos: 0.65 },
        { op: ">",  limite: 0,  puntos: 0.35 },
        { op: "<=", limite: 0,  puntos: 0 }
    ] },
    "ta_perf2_26wup": { cumple: 0.65, na: 0, incumple: -0.65, tramos: [
        { op: ">=", limite: 15,  puntos: 0.65 },
        { op: ">",  limite: 0,   puntos: 0.35 },
        { op: ">=", limite: -20, puntos: -0.35 },
        { op: "<",  limite: -20, puntos: -0.65 }
    ] },
    "ta_highlow52w_a5h": { cumple: 0.65, na: 0, incumple: -0.65, tramos: [
        { op: ">=", limite: 40, puntos: 0.65 },
        { op: ">",  limite: 5,  puntos: 0.35 },
        { op: ">=", limite: 2,  puntos: -0.35 },
        { op: "<",  limite: 2,  puntos: -0.65 }
    ] },
    // Por encima de 70 vale menos: sobrecompra.
    "ta_rsi_nos40": { cumple: 0.32, na: 0, incumple: -0.32, tramos: [
        { op: ">",  limite: 70, puntos: 0.18 },
        { op: ">=", limite: 55, puntos: 0.32 },
        { op: ">",  limite: 40, puntos: 0.18 },
        { op: ">=", limite: 30, puntos: -0.18 },
        { op: "<",  limite: 30, puntos: -0.32 }
    ] },
    "ta_sma20_pa": { cumple: 0.32, na: 0, incumple: -0.32, tramos: [
        { op: ">=", limite: 5,  puntos: 0.32 },
        { op: ">",  limite: 0,  puntos: 0.18 },
        { op: ">=", limite: -8, puntos: -0.18 },
        { op: "<",  limite: -8, puntos: -0.32 }
    ] },
    "ta_averagetruerange_o1": { cumple: 0.25, na: 0, incumple: 0 }
};
const PUNTOS_ALERTA_DILUCION = -99;
// Filtros cuya casilla incumplida se marca aparte para que salte a la vista
// (criterio del usuario), sea cual sea su grado. El color sigue midiendo el grado.
const FILTROS_CRITICOS = ["fa_ltdebteq_u1", "cap_largeunder"];
const CLASE_CRITICO = "critico";
// Escala de color: niveles 1 a 4 en verde y en rojo (diseno_funcional.md SS7.8).
const NIVEL_MAXIMO = 4;
// Por debajo de estos puntos la empresa no se compra (criterio del usuario con
// los emails de bolsa): su casilla de puntos lleva el sufijo "(poco)".
const PUNTOS_MINIMOS_COMPRA = 16;
const SUFIJO_POCOS_PUNTOS = "(poco)";
// ...y ademas va en gris claro (style.css).
const CLASE_POCOS_PUNTOS = "pocos-puntos";
// Fila de dilucion sin datos en SEC EDGAR: se pinta en rojo para revisarla a mano.
const TEXTO_DILUCION_SIN_DATOS = "(SIN DATOS: ver a mano)";
const ETIQUETA_VALOR_CONTABLE = "Book/sh";
const ORDEN_ENTRADA = "entrada";
const ORDEN_PUNTOS = "puntos";
// Con menos empresas no hay nada que ordenar: se ocultan la fila "Orden
// entrada" y los botones de orden.
const MIN_TICKERS_PARA_ORDENAR = 2;

/**
 * Ordena los codigos de filtro segun ORDEN; los desconocidos van al final.
 * @param {string[]} filtros Codigos del parametro f= del screener.
 * @returns {string[]} Codigos en orden de presentacion.
 */
function ordenaFiltros(filtros) {
    return ORDEN.filter(c => filtros.includes(c))
        .concat(filtros.filter(c => !ORDEN.includes(c)));
}

/**
 * Estado de una casilla a partir del valor bruto de la ficha.
 * @param {string|undefined} bruto Valor tal y como llega de Finviz.
 * @param {Object} def Definicion del filtro (FILTROS[codigo]).
 * @returns {string} "ok", "nok" o "na".
 */
function estadoDeValor(bruto, def) {
    const num = aNumero(bruto, def.escala);
    if (isNaN(num)) return "na";
    const r = compara(num, def.op, def.valor);
    if (r === null) return "na";
    return r ? "ok" : "nok";
}

/**
 * Indica si un ratio de deuda debe tratarse como fondos propios negativos:
 * el valor contable por accion (Book/sh) es negativo, o el propio ratio lo es.
 * Finviz no publica Debt/Eq ni LT Debt/Eq en ese caso (pone "-"), y dejarlo
 * como N/A premiaria al caso mas arriesgado frente a un ratio alto.
 * @param {Object} datos Ficha de la empresa.
 * @param {string} codigo Codigo del filtro.
 * @param {number} valor Valor numerico del ratio (NaN si no hay).
 * @returns {boolean} true si hay que tratarlo como patrimonio negativo.
 */
function hayPatrimonioNegativo(datos, codigo, valor) {
    const peso = PESOS_FILTROS[codigo];
    if (!peso || !peso.patrimonio) return false;
    return valor < 0 || aNumero(buscaValor(datos, ETIQUETA_VALOR_CONTABLE)) < 0;
}

// La bolsa de Nueva York cierra a las 13:00 (media sesion) tres dias al anio: el
// viernes tras Accion de Gracias, el 24 de diciembre y el 3 de julio (los dos
// ultimos, solo de lunes a jueves: en viernes son el festivo trasladado o una
// sesion normal). Con menos horas, el volumen baja en casi todas las empresas a
// la vez y Rel Volume > 0.5 falla por el calendario, no por la empresa: el
// 2026-12-25, 595 bajaron exactamente 0.25 puntos.
const CODIGO_VOLUMEN_RELATIVO = "sh_relvol_o0.5";
const TEXTO_MEDIA_SESION = "(media sesi\u00f3n: no se mide)";
const ZONA_NYSE = "America/New_York";
const APERTURA_NYSE_MIN = 9 * 60 + 30;   // 9:30, en minutos desde medianoche

/**
 * Indica si un dia es de media sesion en la bolsa de Nueva York.
 * @param {Date} dia Dia de calendario, a medianoche UTC.
 * @returns {boolean} true si ese dia cierra a las 13:00.
 */
function esMediaSesionNYSE(dia) {
    const mes = dia.getUTCMonth() + 1, d = dia.getUTCDate(), semana = dia.getUTCDay();
    if (mes === 11) return semana === 5 && d >= 23 && d <= 29;
    const lunesAJueves = semana >= 1 && semana <= 4;
    return lunesAJueves && ((mes === 12 && d === 24) || (mes === 7 && d === 3));
}

/**
 * Indica si la ultima sesion abierta de Nueva York fue (o esta siendo) media
 * sesion. Solo se saltan fines de semana, Navidad y el 4 de julio: son los
 * unicos dias sin bolsa que siguen a una media sesion.
 * @param {number} ahoraMs Instante en ms.
 * @returns {boolean} true si el volumen del dia es de media sesion.
 */
function esTrasMediaSesion(ahoraMs) {
    const partes = {};
    const formato = new Intl.DateTimeFormat("en-US", { timeZone: ZONA_NYSE, hourCycle: "h23", year: "numeric",
        month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    for (const p of formato.formatToParts(new Date(ahoraMs))) partes[p.type] = Number(p.value);
    const dia = new Date(Date.UTC(partes.year, partes.month - 1, partes.day));
    const retrocede = () => dia.setUTCDate(dia.getUTCDate() - 1);
    if (partes.hour * 60 + partes.minute < APERTURA_NYSE_MIN) retrocede();
    const sinBolsa = () => {
        const mes = dia.getUTCMonth() + 1, d = dia.getUTCDate(), semana = dia.getUTCDay();
        return semana === 0 || semana === 6 || (mes === 12 && d === 25) || (mes === 7 && d === 4);
    };
    while (sinBolsa()) retrocede();
    return esMediaSesionNYSE(dia);
}

/**
 * Evalua una casilla: un filtro del screener para una empresa.
 * @param {Object|null|undefined} datos Ficha de la empresa (undefined =
 *     descarga pendiente, null = descarga fallida).
 * @param {string} codigo Codigo del filtro.
 * @param {boolean} [mediaSesion] El volumen es de media sesion: Rel Volume no
 *     se mide y se da por cumplido, que es lo habitual en una sesion normal
 *     (dejarlo en 0 puntos bajaria la nota de casi todas).
 * @returns {{texto:string, estado:string, valor?:number, sinFicha?:boolean,
 *     patrimonioNegativo?:boolean}} Texto a mostrar, estado y datos para puntuar.
 */
function evaluaFiltro(datos, codigo, mediaSesion) {
    if (datos === undefined) return { texto: "(descargando)", estado: "na", sinFicha: true };
    if (!datos) return { texto: "(sin datos)", estado: "na", sinFicha: true };
    const def = FILTROS[codigo];
    if (!def) return { texto: "N/A", estado: "na" };
    const bruto = buscaValor(datos, def.finviz);
    const texto = (bruto === undefined || bruto === "") ? "N/A" : String(bruto);
    const valor = aNumero(bruto, def.escala);
    if (hayPatrimonioNegativo(datos, codigo, valor)) {
        return { texto: texto + " (patrimonio negativo)", estado: "nok", patrimonioNegativo: true };
    }
    const estado = estadoDeValor(bruto, def);
    if (mediaSesion && codigo === CODIGO_VOLUMEN_RELATIVO && estado === "nok") {
        return { texto: texto + " " + TEXTO_MEDIA_SESION, estado: "ok", valor: valor };
    }
    return { texto: texto, estado: estado, valor: valor };
}

/**
 * Nivel de intensidad de una casilla que cumple o incumple, leido de sus tramos
 * de PESOS_FILTROS para no repetir limites. El nivel maximo es exactamente el
 * tramo "mucho", el de mas puntos en valor absoluto. Entre el umbral del screener
 * y ese tramo, el recorrido se reparte a tercios en los niveles 1 a 3.
 * Siempre nivel 1: filtros sin grados en ese lado (P/S, Rel Volume, ATR y las
 * caidas de Perf 3Y) y valores que ya han pasado el optimo (RSI sobre 70 o
 * Market Cap bajo 2B), que cumplen pero puntuan como "poco".
 * @param {string} codigo Codigo del filtro.
 * @param {Object} evaluacion Salida de evaluaFiltro con estado "ok" o "nok".
 * @returns {number} Nivel, de 1 a NIVEL_MAXIMO.
 */
function nivelGrado(codigo, evaluacion) {
    if (evaluacion.patrimonioNegativo) return NIVEL_MAXIMO;
    const peso = PESOS_FILTROS[codigo];
    if (!peso || !peso.tramos) return 1;
    const extremo = evaluacion.estado === "ok" ? peso.cumple : peso.incumple;
    const tramoMucho = peso.tramos.find(t => t.puntos === extremo);
    const umbral = FILTROS[codigo].valor;
    if (!tramoMucho || tramoMucho.limite === umbral) return 1;
    if (puntosTramo(peso.tramos, evaluacion.valor) === extremo) return NIVEL_MAXIMO;
    const grado = Math.abs(evaluacion.valor - umbral) / Math.abs(tramoMucho.limite - umbral);
    if (grado > 1) return 1;
    return Math.min(NIVEL_MAXIMO - 1, 1 + Math.floor(grado * (NIVEL_MAXIMO - 1)));
}

/**
 * Clase CSS de una casilla de filtro: estado y nivel ("ok-3", "nok-1"), o "na".
 * Si incumple un filtro de FILTROS_CRITICOS lleva ademas CLASE_CRITICO.
 * @param {string} codigo Codigo del filtro.
 * @param {Object} evaluacion Salida de evaluaFiltro.
 * @returns {string} Clase o clases CSS de la casilla.
 */
function claseCasilla(codigo, evaluacion) {
    if (evaluacion.estado === "na") return "na";
    const clase = evaluacion.estado + "-" + nivelGrado(codigo, evaluacion);
    if (evaluacion.estado === "nok" && FILTROS_CRITICOS.includes(codigo)) return clase + " " + CLASE_CRITICO;
    return clase;
}

/**
 * Evalua todas las casillas de filtros de la tabla.
 * @param {string[]} tickers Empresas.
 * @param {string[]} codigos Filtros del screener.
 * @param {Object} resultadosPorTicker ticker -> { datos, dilucion }.
 * @param {boolean} [mediaSesion] Ver evaluaFiltro.
 * @returns {Object} evaluaciones[codigo][ticker] = salida de evaluaFiltro.
 */
function evaluaTabla(tickers, codigos, resultadosPorTicker, mediaSesion) {
    const evaluaciones = {};
    for (const codigo of codigos) {
        evaluaciones[codigo] = {};
        for (const t of tickers) {
            evaluaciones[codigo][t] = evaluaFiltro(resultadosPorTicker[t].datos, codigo, mediaSesion);
        }
    }
    return evaluaciones;
}

/**
 * Indica si la dilucion de una empresa supera el umbral de alerta.
 * @param {Object|null|undefined} dilucion Resultado de calculaDilucion.
 * @returns {boolean} true si hay alerta por dilucion.
 */
function hayAlertaDilucion(dilucion) {
    return !!dilucion && dilucion.pct >= UMBRAL_DILUCION_PCT;
}

/**
 * Estado de la dilucion para lectura automatica (data-dilucion de la fila de
 * puntos): asi bolsa distingue "sin alerta" de "sin datos en SEC EDGAR", que
 * valen lo mismo en puntos.
 * @param {Object|null|undefined} dilucion Resultado de calculaDilucion
 *     (null = sin datos, undefined = pendiente).
 * @returns {string} "pendiente", "sin_datos", "alerta" u "ok".
 */
function estadoDilucion(dilucion) {
    if (dilucion === undefined) return "pendiente";
    if (!dilucion) return "sin_datos";
    return hayAlertaDilucion(dilucion) ? "alerta" : "ok";
}

/**
 * Puntos del primer tramo cuya comparacion cumple el valor.
 * @param {Array<{op:string, limite:number, puntos:number}>} tramos Tramos.
 * @param {number} valor Valor del ratio.
 * @returns {number} Puntos del tramo, o 0 si ninguno encaja.
 */
function puntosTramo(tramos, valor) {
    for (const tramo of tramos) {
        if (compara(valor, tramo.op, tramo.limite)) return tramo.puntos;
    }
    return 0;
}

/**
 * Puntos de una casilla segun PESOS_FILTROS.
 * @param {string} codigo Codigo del filtro.
 * @param {Object} evaluacion Salida de evaluaFiltro.
 * @returns {number} Puntos (0 si no hay ficha o el filtro no tiene pesos).
 */
function puntosCasilla(codigo, evaluacion) {
    const peso = PESOS_FILTROS[codigo];
    if (!peso || evaluacion.sinFicha) return 0;
    if (evaluacion.patrimonioNegativo) return peso.incumple;
    if (evaluacion.estado === "na") return peso.na;
    if (peso.tramos) return puntosTramo(peso.tramos, evaluacion.valor);
    return evaluacion.estado === "ok" ? peso.cumple : peso.incumple;
}

/**
 * Puntos de una empresa: suma de sus casillas mas la alerta de dilucion.
 * @param {Object} evaluacionesTicker codigo -> salida de evaluaFiltro.
 * @param {boolean} alertaDilucion true si su fila de dilucion esta en alerta.
 * @returns {number} Suma de puntos, con 2 decimales.
 */
function puntosEmpresa(evaluacionesTicker, alertaDilucion) {
    let total = alertaDilucion ? PUNTOS_ALERTA_DILUCION : 0;
    for (const codigo of Object.keys(evaluacionesTicker)) {
        total += puntosCasilla(codigo, evaluacionesTicker[codigo]);
    }
    // Sumar pesos como 0.35 deja restos de coma flotante que se verian en la
    // casilla de puntos y en data-puntos (lo lee bolsa).
    return Math.round(total * 100) / 100;
}

/**
 * Puntos de cada empresa de la tabla.
 * @param {string[]} tickers Empresas.
 * @param {Object} evaluaciones Salida de evaluaTabla.
 * @param {Object} resultadosPorTicker ticker -> { datos, dilucion }.
 * @returns {Object<string,number>} ticker -> puntos.
 */
function calculaPuntosPorTicker(tickers, evaluaciones, resultadosPorTicker) {
    const puntos = {};
    for (const t of tickers) {
        const delTicker = {};
        for (const codigo of Object.keys(evaluaciones)) delTicker[codigo] = evaluaciones[codigo][t];
        puntos[t] = puntosEmpresa(delTicker, hayAlertaDilucion(resultadosPorTicker[t].dilucion));
    }
    return puntos;
}

/**
 * Texto de la casilla de puntos: el numero y, por debajo de
 * PUNTOS_MINIMOS_COMPRA, el sufijo "(poco)" (p. ej. "7 (poco)").
 * @param {number} puntos Puntos de la empresa.
 * @returns {string} Texto a mostrar.
 */
function textoPuntos(puntos) {
    return puntos < PUNTOS_MINIMOS_COMPRA
        ? String(puntos) + " " + SUFIJO_POCOS_PUNTOS
        : String(puntos);
}

/**
 * Clase CSS de la casilla de puntos: CLASE_POCOS_PUNTOS (gris claro) por
 * debajo de PUNTOS_MINIMOS_COMPRA, la misma condicion que el sufijo "(poco)".
 * @param {number} puntos Puntos de la empresa.
 * @returns {string} Clase CSS, o "" si llega al umbral.
 */
function clasePuntos(puntos) {
    return puntos < PUNTOS_MINIMOS_COMPRA ? CLASE_POCOS_PUNTOS : "";
}

// Etiqueta del precio en la tabla de fundamentales de Finviz (.snapshot-table2).
const ETIQUETA_PRECIO = "Price";

/**
 * Precio de la ficha de Finviz para la marca data-precio (lectura automatica
 * del proceso semanal de solvencia: diseno_informatico.md 6.2). Vacio si no hay
 * ficha o la ficha no trae un precio numerico.
 * @param {Object<string,string>|null} datos Pares etiqueta -> valor de la ficha.
 * @returns {string} El precio como texto numerico (p. ej. "354.2") o "".
 */
function textoPrecio(datos) {
    if (!datos) return "";
    const n = aNumero(buscaValor(datos, ETIQUETA_PRECIO));
    return isFinite(n) && n > 0 ? String(n) : "";
}

/**
 * Orden de las columnas de empresas segun el criterio elegido.
 * ORDEN_ENTRADA respeta el textbox; ORDEN_PUNTOS ordena de mas a menos
 * puntos y, a igualdad, por orden de entrada.
 * @param {string[]} tickers Empresas en orden de entrada.
 * @param {Object<string,number>} puntos ticker -> puntos.
 * @param {string} criterio ORDEN_ENTRADA u ORDEN_PUNTOS.
 * @returns {string[]} Nueva lista ordenada (no modifica la de entrada).
 */
function ordenaTickers(tickers, puntos, criterio) {
    if (criterio !== ORDEN_PUNTOS) return tickers.slice();
    return tickers
        .map((t, i) => ({ t: t, i: i }))
        .sort((a, b) => (puntos[b.t] - puntos[a.t]) || (a.i - b.i))
        .map(x => x.t);
}

/**
 * Indica si hay empresas suficientes para mostrar la fila y botones de orden.
 * @param {number} nTickers Numero de empresas comparadas.
 * @returns {boolean} true si son MIN_TICKERS_PARA_ORDENAR o mas.
 */
function hayVariasEmpresas(nTickers) {
    return nTickers >= MIN_TICKERS_PARA_ORDENAR;
}

/* -------------------------------------------------------------------------
   7) EXCLUSION DE SECTORES
   Lista estatica de los sectores del screener de Finviz (desplegable
   "Sector", sin "Any" ni "Custom", que es solo para cuentas Elite), copiada
   de finviz.com/screener.ashx el 2026-11-24. "codigo" es el valor que usa
   Finviz en sus URLs (f=sec_<codigo>) y el que admite el parametro
   ?excluir_sectores= de esta web; "nombre", el texto que muestra Finviz.
   ------------------------------------------------------------------------- */
const SECTORES_FINVIZ = [
    { codigo: "basicmaterials",        nombre: "Basic Materials" },
    { codigo: "communicationservices", nombre: "Communication Services" },
    { codigo: "consumercyclical",      nombre: "Consumer Cyclical" },
    { codigo: "consumerdefensive",     nombre: "Consumer Defensive" },
    { codigo: "energy",                nombre: "Energy" },
    { codigo: "financial",             nombre: "Financial" },
    { codigo: "healthcare",            nombre: "Healthcare" },
    { codigo: "industrials",           nombre: "Industrials" },
    { codigo: "realestate",            nombre: "Real Estate" },
    { codigo: "technology",            nombre: "Technology" },
    { codigo: "utilities",             nombre: "Utilities" }
];

/**
 * Nombre visible de un sector de Finviz.
 * @param {string} codigo Codigo del sector (p.ej. "realestate").
 * @returns {string} Nombre (p.ej. "Real Estate"), o el propio codigo si no
 *     esta en SECTORES_FINVIZ.
 */
function nombreSector(codigo) {
    const s = SECTORES_FINVIZ.find(x => x.codigo === codigo);
    return s ? s.nombre : codigo;
}

// En la ficha de Finviz el sector es un enlace al screener filtrado por el,
// p.ej. [Technology](https://finviz.com/screener/stocks?v=111&f=sec_technology).
/**
 * Sector de la empresa a partir de la respuesta de r.jina.ai.
 * @param {string} texto Ficha de Finviz en markdown.
 * @returns {string|null} Codigo del sector, o null si no aparece.
 */
function extraeSector(texto) {
    const m = /[?&]f=sec_([a-z]+)/.exec(String(texto));
    return m ? m[1] : null;
}

/**
 * Interpreta el valor del parametro ?excluir_sectores= (codigos de Finviz
 * separados por comas, sin distinguir mayusculas).
 * @param {string|null} valor Valor del parametro.
 * @returns {{codigos:string[], desconocidos:string[]}} Codigos validos sin
 *     duplicados y los que no son sectores de SECTORES_FINVIZ.
 */
function parseaSectoresExcluidos(valor) {
    const validos = new Set(SECTORES_FINVIZ.map(s => s.codigo));
    const codigos = [], desconocidos = [];
    for (const trozo of String(valor || "").split(",")) {
        const c = trozo.trim().toLowerCase();
        if (!c || codigos.includes(c) || desconocidos.includes(c)) continue;
        (validos.has(c) ? codigos : desconocidos).push(c);
    }
    return { codigos: codigos, desconocidos: desconocidos };
}

/**
 * Separa las empresas que se muestran de las excluidas por su sector. Una
 * empresa cuyo sector aun no ha llegado o no se conoce se sigue mostrando.
 * @param {string[]} tickers Empresas en orden de entrada.
 * @param {Object} resultadosPorTicker ticker -> { sector, ... }.
 * @param {string[]} excluidos Codigos de sector excluidos.
 * @returns {{visibles:string[], excluidas:string[]}} Ambas listas en orden de entrada.
 */
function separaPorSector(tickers, resultadosPorTicker, excluidos) {
    const visibles = [], excluidas = [];
    for (const t of tickers) {
        const sector = resultadosPorTicker[t] && resultadosPorTicker[t].sector;
        (sector && excluidos.includes(sector) ? excluidas : visibles).push(t);
    }
    return { visibles: visibles, excluidas: excluidas };
}

/* -------------------------------------------------------------------------
   8) CACHE LOCAL DE RESULTADOS POR EMPRESA
   La cache HTTP del navegador no sirve aqui: r.jina.ai responde "Vary: *" y
   sin max-age (comprobado el 2026-12-09), asi que el navegador nunca reutiliza
   sus respuestas. En su lugar, la web guarda en localStorage lo que necesita
   para pintar cada empresa (ficha de Finviz y dilucion de la SEC) con la hora
   de descarga, y lo reutiliza mientras tenga menos de CACHE_TTL_MS. Solo se
   guardan resultados buenos: un fallo se vuelve a pedir siempre.
   ------------------------------------------------------------------------- */
const CACHE_TTL_MS = 20 * 60 * 1000;
// La "v1" invalida de golpe lo guardado si cambia el formato de los valores.
const CACHE_PREFIJO = "finviz_analysis.cache.v1|";
// ?sin_cache en la URL: no se lee la cache (todo se descarga), pero se guarda.
const PARAM_SIN_CACHE = "sin_cache";
const CACHE_FICHA = "ficha";
const CACHE_DILUCION = "dilucion";

/**
 * Clave de la cache para un tipo de dato y un ticker.
 * @param {string} tipo CACHE_FICHA o CACHE_DILUCION.
 * @param {string} ticker Ticker de la empresa.
 * @returns {string} Clave sin prefijo (p.ej. "ficha|AAPL").
 */
function claveCache(tipo, ticker) {
    return tipo + "|" + String(ticker).toUpperCase();
}

/**
 * Indica si la URL pide no leer la cache (?sin_cache, con o sin valor).
 * @param {URLSearchParams} parametros Parametros de la URL.
 * @returns {boolean} true si hay que descargar todo.
 */
function pideSinCache(parametros) {
    return parametros.has(PARAM_SIN_CACHE);
}

/**
 * Minutos enteros transcurridos, para el log.
 * @param {number} desdeMs Instante pasado en ms.
 * @param {number} ahoraMs Instante actual en ms.
 * @returns {number} Minutos completos (0 si aun no ha pasado uno).
 */
function minutosDesde(desdeMs, ahoraMs) {
    return Math.max(0, Math.floor((ahoraMs - desdeMs) / 60000));
}

// Cache con caducidad sobre un almacen con la interfaz de Web Storage
// (getItem, setItem, removeItem, key, length): localStorage en el navegador y
// uno falso en los tests. Cada entrada se guarda como JSON {t: ms, v: valor}
// bajo CACHE_PREFIJO + clave. Nunca lanza: localStorage puede no existir,
// estar bloqueado (SecurityError) o lleno (QuotaExceededError), y la web debe
// funcionar igual, solo que descargando. Con almacen null no hace nada.
/**
 * Crea la cache local con caducidad.
 * @param {?Storage} almacen localStorage, un falso en los tests o null.
 * @param {number} ttlMs Vida de cada entrada en ms.
 * @param {function():number} [reloj] Reloj inyectable (tests).
 * @returns {{lee:Function, guarda:Function, purga:Function, disponible:Function}} La cache.
 */
function creaCache(almacen, ttlMs, reloj) {
    reloj = reloj || Date.now;

    /** Entrada valida y vigente {t, v}, o null (caducada, corrupta o futura). */
    function vigente(texto, ahora) {
        if (texto === null || texto === undefined) return null;
        let e;
        try { e = JSON.parse(texto); } catch (err) { return null; }
        if (!e || typeof e.t !== "number" || e.v === undefined) return null;
        const edad = ahora - e.t;
        return edad >= 0 && edad < ttlMs ? e : null;
    }

    /** Borra las entradas propias caducadas o ilegibles; devuelve cuantas. */
    function purga() {
        if (!almacen) return 0;
        try {
            const ahora = reloj();
            const propias = [];
            for (let i = 0; i < almacen.length; i++) {
                const k = almacen.key(i);
                if (k && k.indexOf(CACHE_PREFIJO) === 0) propias.push(k);
            }
            let borradas = 0;
            for (const k of propias) {
                if (!vigente(almacen.getItem(k), ahora)) {
                    almacen.removeItem(k);
                    borradas++;
                }
            }
            return borradas;
        } catch (err) {
            return 0;
        }
    }

    return {
        /** true si hay almacen donde guardar. */
        disponible() {
            return !!almacen;
        },
        /**
         * Valor vigente de una clave, o null. Borra la entrada si ha caducado.
         * @param {string} clave Clave sin prefijo.
         * @returns {{valor:*, guardadoMs:number}|null} Valor y hora de guardado.
         */
        lee(clave) {
            if (!almacen) return null;
            try {
                const k = CACHE_PREFIJO + clave;
                const texto = almacen.getItem(k);
                const e = vigente(texto, reloj());
                if (!e) {
                    if (texto !== null && texto !== undefined) almacen.removeItem(k);
                    return null;
                }
                return { valor: e.v, guardadoMs: e.t };
            } catch (err) {
                return null;
            }
        },
        /**
         * Guarda un valor con la hora actual. Si el almacen esta lleno, purga
         * lo caducado y lo intenta una vez mas.
         * @param {string} clave Clave sin prefijo.
         * @param {*} valor Valor serializable a JSON.
         * @returns {boolean} true si se ha guardado.
         */
        guarda(clave, valor) {
            if (!almacen) return false;
            let texto;
            try {
                texto = JSON.stringify({ t: reloj(), v: valor });
            } catch (err) {
                return false;
            }
            for (let intento = 1; intento <= 2; intento++) {
                try {
                    almacen.setItem(CACHE_PREFIJO + clave, texto);
                    return true;
                } catch (err) {
                    if (intento === 1) purga();
                }
            }
            return false;
        },
        purga: purga
    };
}

/* -------------------------------------------------------------------------
   9) MERCADO (?mercado=)
   eeuu (por defecto): fichas de Finviz y dilucion de SEC EDGAR, lo de
   siempre. ue: empresas europeas con ficha y dilucion de Yahoo (yahoo_ue.js,
   mejora FA-UE). La puntuacion, los colores y las marcas data-* son las
   mismas en los dos.
   ------------------------------------------------------------------------- */
const MERCADO_EEUU = "eeuu";
const MERCADO_UE = "ue";
const MERCADOS = [MERCADO_EEUU, MERCADO_UE];
const PARAM_MERCADO = "mercado";

/**
 * Interpreta el valor del parametro ?mercado= (sin distinguir mayusculas).
 * @param {string|null} valor Valor del parametro.
 * @returns {{mercado:string, desconocido:(string|null)}} El mercado
 *     (MERCADO_EEUU si falta o no se conoce) y el valor desconocido, si lo hubo.
 */
function parseaMercado(valor) {
    const v = String(valor || "").trim().toLowerCase();
    if (!v) return { mercado: MERCADO_EEUU, desconocido: null };
    return MERCADOS.includes(v) ? { mercado: v, desconocido: null } : { mercado: MERCADO_EEUU, desconocido: v };
}

// Guard para poder usar require("./logica.js") desde tests/ con Node, sin
// afectar al navegador (donde "module" no existe y este bloque no se ejecuta).
if (typeof module !== "undefined" && module.exports) {
    module.exports = {
        FILTROS, ORDEN, ALIAS,
        UMBRAL_DILUCION_PCT, TOLERANCIA_DILUCION_DIAS, XBRL_TAGS_SHARES,
        ANTIGUEDAD_MAX_DILUCION_DIAS, CAIDA_MAX_CREIBLE_PCT,
        ETIQUETAS_CONOCIDAS,
        normaliza, limpia, aNumero, compara, buscaValor, buscaDescripcion,
        extraeDatosMarkdown, cuentaConocidos, extraeJSON, ultimoDatoPorFecha, calculaDilucion,
        esFactorDeSplit, ajustaPorSplits, calculaDilucionConSplits,
        PROXY_MAX_POR_MINUTO, PROXY_VENTANA_MS, PROXY_MAX_SIMULTANEAS, PROXY_MAX_INTENTOS,
        PROXY_PAUSA_429_MS, PRIORIDAD_FINVIZ, PRIORIDAD_SEC,
        URL_PROXY_PROPIO, PROXY_PROPIO_MAX_POR_MINUTO, PROXY_PROPIO_MAX_SIMULTANEAS, PARAM_SIN_PROXY_PROPIO,
        PROXY_PROPIO_ESPERA_MIN_MS, PROXY_PROPIO_ESPERA_MAX_MS, PROXY_PROPIO_DURACION_TIPICA_MS,
        urlProxyPropio, urlProxyPropioSEC, urlProxyPropioYahoo, usaProxyPropio, minutosProxyPropio,
        creaLimitador, esReintentable, errorDestinoProxy, interpretaErrorProxy, esBusquedaFinviz,
        SELECTOR_FICHA_FINVIZ, esSinContenidoSelector, minutosEstimados, peticionesEstimadas,
        PESOS_FILTROS, PUNTOS_ALERTA_DILUCION, ETIQUETA_VALOR_CONTABLE,
        FILTROS_CRITICOS, CLASE_CRITICO, NIVEL_MAXIMO, nivelGrado, claseCasilla,
        PUNTOS_MINIMOS_COMPRA, SUFIJO_POCOS_PUNTOS, CLASE_POCOS_PUNTOS, TEXTO_DILUCION_SIN_DATOS,
        textoPuntos, clasePuntos,
        ETIQUETA_PRECIO, textoPrecio,
        ORDEN_ENTRADA, ORDEN_PUNTOS, MIN_TICKERS_PARA_ORDENAR,
        ordenaFiltros, estadoDeValor, hayPatrimonioNegativo, evaluaFiltro, evaluaTabla,
        CODIGO_VOLUMEN_RELATIVO, TEXTO_MEDIA_SESION, esMediaSesionNYSE, esTrasMediaSesion,
        hayAlertaDilucion, estadoDilucion, puntosTramo, puntosCasilla, puntosEmpresa, calculaPuntosPorTicker,
        ordenaTickers, hayVariasEmpresas,
        SECTORES_FINVIZ, nombreSector, extraeSector, parseaSectoresExcluidos, separaPorSector,
        CACHE_TTL_MS, CACHE_PREFIJO, PARAM_SIN_CACHE, CACHE_FICHA, CACHE_DILUCION,
        claveCache, pideSinCache, minutosDesde, creaCache,
        MERCADO_EEUU, MERCADO_UE, MERCADOS, PARAM_MERCADO, parseaMercado
    };
}
