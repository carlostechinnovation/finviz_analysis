/* =========================================================================
   Comparador empresas vs screener (Finviz)
   100% cliente: no hay backend. Solo HTML + JS estatico en GitHub Pages.

   Admite varios tickers a la vez (separados por comas): cada ticker es una
   columna de la tabla de resultados. Las columnas se muestran en el orden
   del textbox ("Orden entrada") o de mas a menos puntos ("Orden por filtros
   cumplidos"), segun el boton pulsado; ver ordenaTickers en logica.js.

   Si la URL trae ?tickers=AAA,BBB,CCC se precarga el textbox y se lanza la
   comparacion sola, sin esperar un clic (asi funciona el enlace que manda
   DIIA en su email con la Seleccion del dia). Si ademas trae
   ?escenario=texto, ese texto se muestra como subtitulo bajo el titulo. Con
   ?excluir_sectores=energy,financial (codigos de SECTORES_FINVIZ, en
   logica.js) se precargan marcadas esas casillas de "Excluir sectores": las
   empresas de esos sectores no salen en la tabla.

   Las fichas de Finviz y los datos de SEC EDGAR (o los de Yahoo, en el modo
   UE) se piden primero al proxy propio (proxy/, un Cloudflare Worker) y, si no los da, a r.jina.ai;
   ?sin_proxy_propio lo salta (ver seccion 5b de logica.js).

   La ficha y la dilucion de cada empresa se guardan en localStorage y se
   reutilizan durante CACHE_TTL_MS (20 min) sin volver a pedirlas al proxy;
   ?sin_cache obliga a descargarlo todo (ver seccion 8 de logica.js).

   ?mercado=ue (mejora FA-UE): empresas europeas con ticker de Yahoo
   (SAP.DE, ITX.MC...). La ficha y la dilucion salen de Yahoo (yahoo_ue.js)
   en vez de Finviz y SEC EDGAR; puntuacion, colores y marcas data-* no
   cambian. Sin el parametro, o con ?mercado=eeuu, todo es como siempre. Cada
   mercado es una "fuente" (FUENTE_FINVIZ, FUENTE_YAHOO_UE) con la misma
   interfaz; FUENTE es la elegida por la URL.

   La logica pura (filtros, parseo, calculo de dilucion) vive en logica.js y
   yahoo_ue.js, cargados antes que este fichero, para testearla con Node sin DOM.
   Aqui solo queda el DOM, la red (fetch a los proxies) y la orquestacion.

   NOTA DE CODIFICACION: este fichero se mantiene en ASCII puro a proposito.
   Los acentos y simbolos van como escapes \uXXXX dentro de las cadenas, de
   forma que ningun editor pueda corromperlo al guardarlo en otra codificacion.
   ========================================================================= */

const tickerInput = document.getElementById("ticker");
const screenerSelect = document.getElementById("screenerSelect");
const customURLInput = document.getElementById("customURL");
const compareBtn = document.getElementById("compareBtn");
const resultsTableEl = document.getElementById("resultsTable");
const resultsThead = resultsTableEl.querySelector("thead");
const resultsTable = resultsTableEl.querySelector("tbody");
const botonesOrden = document.getElementById("botonesOrden");
const ordenEntradaBtn = document.getElementById("ordenEntradaBtn");
const ordenPuntosBtn = document.getElementById("ordenPuntosBtn");
const log = document.getElementById("log");
const escenarioEl = document.getElementById("escenario");
const sectoresExcluidosEl = document.getElementById("sectoresExcluidos");

const SCREENER_POR_DEFECTO = "solventes";
const VALOR_CUSTOM = "__custom__";

const parametrosURL = new URLSearchParams(location.search);

// Mercado de la URL (?mercado=eeuu|ue). Uno desconocido se avisa en el log y
// se trata como eeuu.
const mercadoURL = parseaMercado(parametrosURL.get(PARAM_MERCADO));
const esMercadoUE = mercadoURL.mercado === MERCADO_UE;

// Precarga el textbox de tickers desde el parametro de URL ?tickers=... (p.ej.
// el enlace del email resumen de DIIA con su Seleccion del dia) y, si llega,
// lanza la comparacion automaticamente en cuanto se cargan los screeners
// (mas abajo), para ver directo la tabla de solvencia sin un clic extra.
const tickersURL = parametrosURL.get("tickers");
if (tickersURL) {
    tickerInput.value = tickersURL;
} else if (esMercadoUE) {
    tickerInput.value = "SAP.DE";
}
if (esMercadoUE) tickerInput.placeholder = "SAP.DE, ITX.MC, ENEL.MI";

// Rotulo del mercado bajo el titulo (siempre visible: dice de donde salen los datos).
document.getElementById("mercado").textContent = esMercadoUE
    ? "Mercado: UE (fichas y diluci\u00f3n de Yahoo; tickers con sufijo de Yahoo, p. ej. SAP.DE)"
    : "Mercado: EE. UU. (fichas de Finviz y diluci\u00f3n de SEC EDGAR)";

// Subtitulo opcional desde ?escenario=... (p.ej. "BolsaML - 2026-10-03 14:23:05"
// o "DIIA - 2026-10-03 14:23", que mandan los emails de bolsa y DIIA), para
// saber de que ejecucion vienen los tickers. Va como textContent: un texto
// llegado por la URL nunca se interpreta como HTML.
const escenarioURL = (parametrosURL.get("escenario") || "").trim();
if (escenarioURL) {
    escenarioEl.textContent = escenarioURL;
    escenarioEl.hidden = false;
}

// Filtro "Excluir sectores": una casilla por sector de SECTORES_FINVIZ, todas
// sin marcar salvo las que lleguen en ?excluir_sectores=energy,financial.
const excluirSectoresURL = parseaSectoresExcluidos(parametrosURL.get("excluir_sectores"));
for (const s of SECTORES_FINVIZ) {
    const etiqueta = document.createElement("label");
    const casilla = document.createElement("input");
    casilla.type = "checkbox";
    casilla.value = s.codigo;
    casilla.checked = excluirSectoresURL.codigos.includes(s.codigo);
    etiqueta.appendChild(casilla);
    etiqueta.appendChild(document.createTextNode(" " + s.nombre));
    sectoresExcluidosEl.appendChild(etiqueta);
}

// Copia embebida de docs/urls_screeners_finviz.csv, usada como respaldo si el
// fetch del CSV falla (p.ej. index.html abierto como file://, donde el
// navegador bloquea la carga de ficheros locales: ver diseno_informatico.md
// SS4). Mantener sincronizada con el CSV al anadir un screener nuevo.
const SCREENERS_RESPALDO =
    "SCREENER|URL\n" +
    "solventes|https://finviz.com/screener.ashx?v=211&p=w&f=cap_largeunder%2Cfa_curratio_o1%2Cfa_debteq_u1%2Cfa_epsyoyttm_pos%2Cfa_evsales_u6%2Cfa_fpe_u20%2Cfa_grossmargin_o10%2Cfa_ltdebteq_u1%2Cfa_opermargin_o5%2Cfa_pe_u30%2Cfa_ps_o2%2Csh_float_o1%2Csh_instown_o30%2Csh_relvol_o0.5%2Csh_short_u10%2Cta_averagetruerange_o1%2Cta_highlow52w_a5h%2Cta_perf2_26wup%2Cta_perf_3yup%2Cta_rsi_nos40%2Cta_sma20_pa&ft=4&o=-instown\n";

// Tiempo maximo de espera a la llamada. r.jina.ai renderiza la pagina en su
// servidor antes de responder, lo que tarda varios segundos; sin este limite
// una caida del servicio dejaria la pagina esperando indefinidamente.
const TIMEOUT_MS = 30000;
// Minimo de etiquetas reconocidas para dar por buena una descarga.
const MIN_CAMPOS_VALIDOS = 8;

/**
 * Anade una linea con hora al log visible de la pagina.
 * @param {string} msg Mensaje.
 */
function logMsg(msg) {
    log.textContent += "[" + new Date().toLocaleTimeString() + "] " + msg + "\n";
    log.scrollTop = log.scrollHeight;
}

/* -------------------------------------------------------------------------
   CACHE LOCAL (logica.js, seccion 8)
   Ficha de Finviz y dilucion de SEC EDGAR de cada empresa, en localStorage,
   durante CACHE_TTL_MS. Con ?sin_cache no se lee (se descarga todo), pero lo
   descargado se guarda igualmente. Si el navegador no deja usar localStorage
   (modo privado estricto, almacen lleno...), la web descarga todo como antes.
   ------------------------------------------------------------------------- */
let almacenLocal = null;
try { almacenLocal = window.localStorage; } catch (e) { almacenLocal = null; }
const cacheLocal = creaCache(almacenLocal, CACHE_TTL_MS);
const leerCache = !pideSinCache(parametrosURL);
cacheLocal.purga();

/**
 * Clave de la cache local: la de logica.js con el prefijo del mercado, para
 * que un mismo ticker de EE. UU. y de la UE no compartan entrada.
 * @param {string} tipo CACHE_FICHA o CACHE_DILUCION.
 * @param {string} ticker Ticker de la empresa.
 * @returns {string} Clave sin el prefijo general de la cache.
 */
function claveLocal(tipo, ticker) {
    return FUENTE.prefijoCache + claveCache(tipo, ticker);
}

/**
 * Dato vigente de la cache para un ticker, o null (o siempre null con ?sin_cache).
 * @param {string} tipo CACHE_FICHA o CACHE_DILUCION.
 * @param {string} ticker Ticker de la empresa.
 * @returns {{valor:*, guardadoMs:number}|null} Dato guardado.
 */
function leeDeCache(tipo, ticker) {
    return leerCache ? cacheLocal.lee(claveLocal(tipo, ticker)) : null;
}

/**
 * Devuelve el dato de la cache si esta vigente (y lo anota en el log, con la
 * hora a la que se descargo); si no, lo descarga y, si es bueno, lo guarda.
 * Los fallos (null) no se guardan: se vuelven a pedir la proxima vez.
 * @param {string} tipo CACHE_FICHA o CACHE_DILUCION.
 * @param {string} ticker Ticker de la empresa.
 * @param {function(string):Promise<*>} descarga descargaDatos o compruebaDilucion.
 * @returns {Promise<*>} El dato, o null si no hubo manera.
 */
async function conCache(tipo, ticker, descarga) {
    const guardado = leeDeCache(tipo, ticker);
    if (guardado) {
        const minutos = minutosDesde(guardado.guardadoMs, Date.now());
        logMsg("  [" + ticker + "] [CACHE] " + FUENTE.nombres[tipo] + " descargada a las " +
               horaLocal(guardado.guardadoMs) + " (" +
               (minutos < 1 ? "hace menos de 1 min" : "hace " + minutos + " min") +
               "); no se vuelve a pedir.");
        return guardado.valor;
    }
    const valor = await descarga(ticker);
    if (valor && cacheLocal.disponible() && !cacheLocal.guarda(claveLocal(tipo, ticker), valor)) {
        logMsg("  [" + ticker + "] no se pudo guardar la " + FUENTE.nombres[tipo] +
               " en la cache local (almacen lleno o bloqueado).");
    }
    return valor;
}

/* -------------------------------------------------------------------------
   DESCARGA VIA PROXY CORS
   GitHub Pages no puede llamar a finviz.com directamente (CORS) y no hay
   backend propio, asi que se usa un proxy publico: r.jina.ai renderiza la
   pagina en su servidor y la devuelve como texto/markdown con CORS abierto.
   Ese proxy admite 20 peticiones/minuto por IP, asi que TODAS las llamadas
   pasan por una unica cola (creaLimitador, en logica.js) y los fallos
   transitorios (429, 5xx, timeout, respuesta vacia) se reintentan.
   ------------------------------------------------------------------------- */
const limitadorProxy = creaLimitador(PROXY_MAX_POR_MINUTO, PROXY_VENTANA_MS, PROXY_MAX_SIMULTANEAS);
// Cola aparte para el proxy propio (logica.js, seccion 5b): no gasta el cupo de
// r.jina.ai; de una en una, con una espera aleatoria de 0,8 a 2 s entre peticiones.
const limitadorPropio = creaLimitador(PROXY_PROPIO_MAX_POR_MINUTO, PROXY_VENTANA_MS, PROXY_PROPIO_MAX_SIMULTANEAS,
                                      null, { minMs: PROXY_PROPIO_ESPERA_MIN_MS, maxMs: PROXY_PROPIO_ESPERA_MAX_MS });
const usarProxyPropio = usaProxyPropio(parametrosURL);

/**
 * URL del proxy CORS para una URL de destino.
 * @param {string} objetivo URL de Finviz o de la SEC.
 * @returns {string} URL a traves de r.jina.ai.
 */
function construyeURLProxy(objetivo) {
    return "https://r.jina.ai/" + objetivo;
}

// Descarga el cuerpo completo con un limite de tiempo que cubre tambien la
// lectura del cuerpo, no solo la llegada de las cabeceras. Nunca lanza. En
// una respuesta de error tambien se lee el cuerpo (cuerpoError): ahi explica
// r.jina.ai por que rechaza la peticion (ver interpretaErrorProxy).
/**
 * Descarga una URL con limite de tiempo.
 * @param {string} url URL a descargar.
 * @param {number} ms Limite en milisegundos.
 * @param {Object<string,string>} [cabeceras] Cabeceras HTTP extra (p.ej.
 *     X-Target-Selector para r.jina.ai).
 * @returns {Promise<{status:number, texto?:string, cuerpoError?:string,
 *     motivo?:string}>} Resultado.
 */
async function descargaTexto(url, ms, cabeceras) {
    const ctrl = new AbortController();
    const id = setTimeout(() => ctrl.abort(), ms);
    try {
        const resp = await fetch(url, {
            cache: "no-store", signal: ctrl.signal, redirect: "follow", headers: cabeceras || {}
        });
        if (!resp.ok) {
            let cuerpoError = "";
            try { cuerpoError = await resp.text(); } catch (e) { /* sin cuerpo: basta el status */ }
            return { status: resp.status, cuerpoError: cuerpoError };
        }
        return { status: resp.status, texto: await resp.text() };
    } catch (e) {
        return { status: 0, motivo: e.name === "AbortError" ? "timeout " + (ms / 1000) + "s" : e.message };
    } finally {
        clearTimeout(id);
    }
}

// Bloqueos de dominio de r.jina.ai ya explicados en el log de la comparacion
// en curso (clave "dominio|hasta"), para no repetir la explicacion larga en
// cada ticker; y el ultimo detectado, para el balance final (anunciaFin).
let bloqueosAvisados = new Set();
let ultimoBloqueo = null;
// Motivo final por el que no llego la ficha de Finviz de cada ticker.
let motivosFalloFinviz = {};

/**
 * Recorta un texto largo para el log.
 * @param {string} texto Texto.
 * @param {number} max Longitud maxima.
 * @returns {string} Texto recortado con "..." si sobraba.
 */
function recorta(texto, max) {
    return texto.length > max ? texto.slice(0, max) + "..." : texto;
}

/**
 * Hora local (la del navegador) de un instante.
 * @param {number} ms Instante en ms.
 * @returns {string} Hora como "15:44:37".
 */
function horaLocal(ms) {
    return new Date(ms).toLocaleTimeString();
}

/**
 * Explica en el log, una sola vez por comparacion, un bloqueo de dominio.
 * @param {{dominio:string, hastaMs:number, mensaje:string}} info Bloqueo.
 */
function avisaBloqueo(info) {
    ultimoBloqueo = info;
    const clave = info.dominio + "|" + info.hastaMs;
    if (bloqueosAvisados.has(clave)) return;
    bloqueosAvisados.add(clave);
    const minutos = Math.ceil((info.hastaMs - Date.now()) / 60000);
    logMsg("AVISO: el proxy r.jina.ai bloquea el acceso anonimo a " + info.dominio +
           " para TODOS sus usuarios (no solo para esta IP) hasta las " + horaLocal(info.hastaMs) +
           (minutos > 0 ? " (dentro de unos " + minutos + " min)" : " (ya deberia haber terminado)") +
           ". No es un fallo de esta pagina ni del cupo de peticiones por minuto.");
    logMsg("  Mensaje de r.jina.ai: " + info.mensaje);
    logMsg("  Mientras dure, todas las peticiones a " + info.dominio + " fallaran con HTTP 403.");
}

/**
 * Motivo legible de una respuesta HTTP de error del proxy.
 * @param {{status:number, cuerpoError?:string}} r Resultado de descargaTexto.
 * @returns {string} Motivo para el log.
 */
function motivoErrorHTTP(r) {
    const base = "HTTP " + r.status;
    const info = interpretaErrorProxy(r.cuerpoError);
    if (info && info.dominio && info.hastaMs) {
        avisaBloqueo(info);
        return base + " " + info.nombre + ": r.jina.ai bloquea " + info.dominio +
               " hasta las " + horaLocal(info.hastaMs);
    }
    if (info) return base + " " + (info.nombre ? info.nombre + ": " : "") + recorta(info.mensaje, 200);
    // Cuerpo que no es el JSON de Jina (p.ej. una pagina de error HTML).
    const texto = limpia(String(r.cuerpoError || "").replace(/<[^>]*>/g, " "));
    return texto ? base + ": " + recorta(texto, 200) : base;
}

// Pide "objetivo" a traves del proxy, respetando el cupo y reintentando lo
// transitorio. "valida(texto)" devuelve null si la respuesta sirve, o
// { motivo, definitivo } si no. Devuelve el texto, o null si no hubo manera.
// Con opciones.silencioso no se anotan los fallos definitivos (p.ej. el 404 de
// una etiqueta XBRL que la empresa no usa: es lo esperable, no un error).
// opciones.alFallar(motivo) recibe el motivo final cuando se devuelve null.
// opciones.cabeceras se envian al proxy en cada intento. opciones.url y
// opciones.limitador cambian el proxy y su cola (por defecto, r.jina.ai). Si
// opciones.abandonaSi(r) devuelve true ante una respuesta HTTP de error, se
// devuelve null al momento, sin anotar nada ni llamar a alFallar: el llamante
// tiene un plan B (p.ej. repetir la peticion sin X-Target-Selector).
/**
 * Pide una URL al proxy respetando el cupo y reintentando lo transitorio.
 * @param {string} objetivo URL de destino.
 * @param {string} etiqueta Prefijo para el log.
 * @param {number} prioridad PRIORIDAD_FINVIZ o PRIORIDAD_SEC.
 * @param {Function} [valida] Validador de la respuesta.
 * @param {{silencioso?:boolean, alFallar?:Function, cabeceras?:Object<string,string>,
 *     abandonaSi?:Function, url?:string, limitador?:Object}} [opciones] Opciones de log y de peticion.
 * @returns {Promise<string|null>} Texto valido, o null.
 */
async function pideAlProxy(objetivo, etiqueta, prioridad, valida, opciones) {
    opciones = opciones || {};
    const url = opciones.url || construyeURLProxy(objetivo);
    const cola = opciones.limitador || limitadorProxy;
    let motivo = "";
    for (let intento = 1; intento <= PROXY_MAX_INTENTOS; intento++) {
        const r = await cola.encola(() => descargaTexto(url, TIMEOUT_MS, opciones.cabeceras), prioridad);
        let definitivo = false;
        if (r.texto !== undefined) {
            const fallo = valida ? valida(r.texto) : null;
            if (!fallo) return r.texto;
            motivo = fallo.motivo;
            definitivo = !!fallo.definitivo;
            if (fallo.pausaMs) cola.pausa(fallo.pausaMs);
        } else {
            if (opciones.abandonaSi && opciones.abandonaSi(r)) return null;
            motivo = r.motivo || motivoErrorHTTP(r);
            definitivo = !esReintentable(r.status);
            if (r.status === 429) cola.pausa(PROXY_PAUSA_429_MS);
        }
        if (definitivo) {
            if (!opciones.silencioso) logMsg("  [" + etiqueta + "] [FALLO] " + motivo);
            if (opciones.alFallar) opciones.alFallar(motivo);
            return null;
        }
        if (intento < PROXY_MAX_INTENTOS) {
            logMsg("  [" + etiqueta + "] intento " + intento + " fallido (" + motivo + "); se reintenta.");
        }
    }
    motivo += " (tras " + PROXY_MAX_INTENTOS + " intentos)";
    logMsg("  [" + etiqueta + "] [FALLO] " + motivo);
    if (opciones.alFallar) opciones.alFallar(motivo);
    return null;
}

// Pide "objetivo" primero al proxy propio (opciones.urlPropia, con su cola) y,
// si no da una respuesta valida, a r.jina.ai como siempre (pideAlProxy con las
// mismas opciones). Excepcion: si tras el proxy propio opciones.noExiste()
// devuelve true (Finviz o la SEC dijeron 404), el dato no existe y no se
// insiste en r.jina.ai. Devuelve { texto (o null), via }.
/**
 * Pide una URL al proxy propio y, si no responde, a r.jina.ai.
 * @param {string} objetivo URL de destino.
 * @param {string} etiqueta Prefijo para el log.
 * @param {number} prioridad PRIORIDAD_FINVIZ o PRIORIDAD_SEC.
 * @param {Function} valida Validador de la respuesta (como en pideAlProxy).
 * @param {{urlPropia:string, noExiste?:function():boolean, silencioso?:boolean,
 *     alFallar?:Function, cabeceras?:Object<string,string>, abandonaSi?:Function}} opciones
 * @returns {Promise<{texto:(string|null), via:string}>} Respuesta y por donde llego.
 */
async function pideConRespaldo(objetivo, etiqueta, prioridad, valida, opciones) {
    if (usarProxyPropio) {
        let motivoPropio = "";
        const texto = await pideAlProxy(objetivo, etiqueta + " proxy propio", prioridad, valida, {
            url: opciones.urlPropia, limitador: limitadorPropio, silencioso: true,
            alFallar: (motivo) => { motivoPropio = motivo; }
        });
        if (texto !== null) return { texto: texto, via: "proxy propio" };
        if (opciones.noExiste && opciones.noExiste()) {
            if (!opciones.silencioso) logMsg("  [" + etiqueta + "] [FALLO] " + motivoPropio);
            if (opciones.alFallar) opciones.alFallar(motivoPropio);
            return { texto: null, via: "proxy propio" };
        }
        logMsg("  [" + etiqueta + "] el proxy propio no respondio (" + motivoPropio + "); se pide a r.jina.ai.");
    }
    return { texto: await pideAlProxy(objetivo, etiqueta, prioridad, valida, opciones), via: "r.jina.ai" };
}

// La ficha se pide primero al proxy propio (logica.js, seccion 5b), que ya
// devuelve solo la cabecera y la tabla. Si no la da, salvo que Finviz no
// conozca el ticker (404, definitivo), se pide a r.jina.ai como sigue.
// A r.jina.ai se le pide SOLO la tabla de fundamentales (X-Target-Selector, ver
// SELECTOR_FICHA_FINVIZ en logica.js): sin el, r.jina.ai devuelve a veces solo
// las noticias de la ficha. Si la pagina no tiene esa tabla (Jina responde 422:
// ticker inexistente o cambio de HTML de Finviz), se repite sin selector, que es
// lo que permite reconocer la pagina de busqueda de Finviz y seguir funcionando
// si Finviz renombra la tabla.
/**
 * Descarga y parsea la ficha de Finviz del ticker.
 * @param {string} ticker Ticker de la empresa.
 * @returns {Promise<{datos:Object, validos:number, sector:(string|null)}|null>}
 *     Ficha (sector: codigo de Finviz, o null si no aparece), o null.
 */
async function descargaDatos(ticker) {
    const objetivo = "https://finviz.com/quote.ashx?t=" + encodeURIComponent(ticker) + "&p=d";
    let datos = null, validos = 0, noExiste = false;

    const valida = (cuerpo) => {
        if (esBusquedaFinviz(cuerpo)) {
            noExiste = true;
            return { motivo: "Finviz no reconoce el ticker", definitivo: true };
        }
        const errorDestino = errorDestinoProxy(cuerpo);
        if (errorDestino) {
            noExiste = errorDestino === 404;
            return { motivo: "Finviz respondio HTTP " + errorDestino, definitivo: !esReintentable(errorDestino) };
        }
        if (!cuerpo || cuerpo.length < 200) return { motivo: "respuesta vacia" };
        datos = extraeDatosMarkdown(cuerpo);
        validos = cuentaConocidos(datos);
        if (validos < MIN_CAMPOS_VALIDOS) {
            return { motivo: "solo " + validos + " campos reconocidos (" + cuerpo.length + " bytes)" };
        }
        return null;
    };
    const alFallar = (motivo) => { motivosFalloFinviz[ticker] = motivo; };

    let sinTabla = false;
    let { texto, via } = await pideConRespaldo(objetivo, ticker, PRIORIDAD_FINVIZ, valida, {
        urlPropia: urlProxyPropio(ticker),
        noExiste: () => noExiste,
        cabeceras: { "X-Target-Selector": SELECTOR_FICHA_FINVIZ },
        abandonaSi: (r) => (sinTabla = esSinContenidoSelector(r.status, r.cuerpoError)),
        alFallar: alFallar
    });
    if (texto === null && sinTabla) {
        logMsg("  [" + ticker + "] la ficha no trae la tabla " + SELECTOR_FICHA_FINVIZ +
               "; se pide la pagina completa.");
        texto = await pideAlProxy(objetivo, ticker, PRIORIDAD_FINVIZ, valida, { alFallar: alFallar });
    }
    if (texto === null) return null;

    const sector = extraeSector(texto);
    logMsg("  [" + ticker + "] [OK] " + validos + " campos reconocidos (" + via + "); sector: " +
           (sector ? nombreSector(sector) : "(desconocido)"));
    return { datos: datos, validos: validos, sector: sector };
}

/* -------------------------------------------------------------------------
   DETECCION DE DILUCION (SEC EDGAR)
   ------------------------------------------------------------------------- */

// Validador de una respuesta de SEC EDGAR (por el proxy propio o por
// r.jina.ai). Primero el aviso de error del destino: el 2026-12-23 la SEC
// limitaba a r.jina.ai (HTTP 429 durante 10 minutos) y su pagina de aviso,
// sin JSON, se reintentaba al momento como "respuesta sin JSON reconocible".
// Un 429 de la SEC es transitorio y para la cola PROXY_PAUSA_429_MS.
/**
 * Valida una respuesta de SEC EDGAR.
 * @param {string} cuerpo Respuesta.
 * @returns {{motivo:string, definitivo?:boolean, pausaMs?:number}|null} Fallo, o null si vale.
 */
function validaSEC(cuerpo) {
    const errorDestino = errorDestinoProxy(cuerpo);
    if (errorDestino) {
        return { motivo: "SEC respondio HTTP " + errorDestino, definitivo: !esReintentable(errorDestino),
                 pausaMs: errorDestino === 429 ? PROXY_PAUSA_429_MS : 0 };
    }
    return extraeJSON(cuerpo) ? null : { motivo: "respuesta sin JSON reconocible" };
}

// Mapeo ticker -> CIK. Se descarga una unica vez por sesion (fichero de la
// SEC con todas las empresas). Se cachea la PROMESA, no el resultado: con
// varios tickers a la vez, cachear un objeto vacio mientras llegaba la
// descarga hacia que todos menos el primero vieran el mapeo "cargado" y
// vacio, y salian como "ticker no encontrado". Si la descarga falla, se
// olvida la promesa para que la siguiente comparacion lo vuelva a intentar.
let promesaMapeoCIK = null;
/**
 * Descarga (una vez por sesion) el mapeo ticker -> CIK de la SEC.
 * @returns {Promise<Object<string,string>|null>} Mapeo, o null si fallo.
 */
function cargaMapeoCIK() {
    if (!promesaMapeoCIK) {
        promesaMapeoCIK = (async () => {
            const objetivo = "https://www.sec.gov/files/company_tickers.json";
            const { texto } = await pideConRespaldo(objetivo, "SEC mapeo CIK", PRIORIDAD_SEC, validaSEC,
                                                    { urlPropia: urlProxyPropioSEC(objetivo) });
            const json = texto === null ? null : extraeJSON(texto);
            if (!json) {
                promesaMapeoCIK = null;
                return null;
            }
            const mapeo = {};
            for (const clave of Object.keys(json)) {
                const item = json[clave];
                if (item && item.ticker && item.cik_str !== undefined) {
                    mapeo[String(item.ticker).toUpperCase()] = String(item.cik_str).padStart(10, "0");
                }
            }
            return mapeo;
        })();
    }
    return promesaMapeoCIK;
}

/**
 * CIK de la SEC para un ticker.
 * @param {string} ticker Ticker de la empresa.
 * @returns {Promise<string|null>} CIK, "" si la SEC no lo lista, o null si
 *     no hay mapeo.
 */
async function resuelveCIK(ticker) {
    const mapeo = await cargaMapeoCIK();
    if (!mapeo) return null;
    // SEC escribe las clases con guion (BRK-B); Finviz, a veces con punto.
    return mapeo[ticker.toUpperCase()] || mapeo[ticker.toUpperCase().replace(".", "-")] || "";
}

// Busca en la API XBRL de la SEC una comparacion de acciones en circulacion
// reciente y coherente, probando varias etiquetas contables porque no todas
// las empresas informan bajo la misma (algunas usan
// dei:EntityCommonStockSharesOutstanding en vez de
// us-gaap:CommonStockSharesOutstanding, y otras dejaron de usar una hace anios).
// Si una etiqueta no da una comparacion valida (no existe -> 404 del destino,
// datos viejos, sin dos fechas separadas ~1 anio, error de escala) se pasa a
// la siguiente. Devuelve { r, ruta, puntos } o null.
/**
 * Busca en la SEC una serie de acciones en circulacion reciente y coherente.
 * @param {string} cik CIK de la empresa (10 digitos).
 * @param {string} ticker Ticker, para el log.
 * @returns {Promise<{r:Object, ruta:string, puntos:Array}|null>} Dilucion, etiqueta XBRL y su serie.
 */
async function buscaDilucionSEC(cik, ticker) {
    for (const ruta of XBRL_TAGS_SHARES) {
        const objetivo = "https://data.sec.gov/api/xbrl/companyconcept/CIK" + cik + "/" + ruta + ".json";
        let noExiste = false;
        const { texto } = await pideConRespaldo(objetivo, ticker + " SEC " + ruta, PRIORIDAD_SEC, (cuerpo) => {
            noExiste = errorDestinoProxy(cuerpo) === 404;   // la empresa no usa esa etiqueta
            return validaSEC(cuerpo);
        }, { urlPropia: urlProxyPropioSEC(objetivo), noExiste: () => noExiste, silencioso: true });
        const json = texto === null ? null : extraeJSON(texto);
        // La SEC devuelve a veces "shares": {} (objeto vacio, no lista): se trata como sin datos.
        const shares = json && json.units && json.units.shares;
        const puntos = Array.isArray(shares) ? shares : [];
        const r = calculaDilucion(puntos, Date.now());
        if (r) return { r: r, ruta: ruta, puntos: puntos };
    }
    return null;
}

// Solo se llama si salta la alerta: cuesta una peticion mas (el grafico de
// Yahoo, el mismo del modo UE, que el proxy propio ya admite). Si Yahoo no
// responde se mantiene la alerta y el log avisa de que esta sin comprobar.
/**
 * Descarta que una alerta de dilucion sea en realidad un split.
 * @param {string} ticker Ticker de la empresa.
 * @param {{r:Object, puntos:Array}} hallado Salida de buscaDilucionSEC, con alerta.
 * @returns {Promise<Object>} Dilucion ajustada por splits, o la original si no hay nada que ajustar.
 */
async function descuentaSplits(ticker, hallado) {
    // Yahoo escribe las clases con guion (BRK-B)
    const texto = await pideYahoo(urlGraficoYahoo(ticker.replace(".", "-")), ticker + " splits",
        validaGraficoYahoo, new Set());
    if (texto === null) {
        logMsg("  [" + ticker + "] Dilucion: sin los splits de Yahoo; la alerta queda sin comprobar.");
        return hallado.r;
    }
    const ajustada = calculaDilucionConSplits(hallado.puntos, splitsYahoo(extraeJSON(texto)), Date.now());
    if (!ajustada) return hallado.r;
    logMsg("  [" + ticker + "] Dilucion: +" + hallado.r.pct.toFixed(1) + "% sin descontar el split; con las " +
           "cifras ajustadas, " + (ajustada.pct >= 0 ? "+" : "") + ajustada.pct.toFixed(1) + "%.");
    return ajustada;
}

// Orquesta la comprobacion completa para un ticker. Nunca lanza: si algo
// falla (ticker no listado en SEC, sin historico, etc.) devuelve null y solo
// deja constancia en el log, para no romper la comparacion contra Finviz.
/**
 * Comprobacion completa de dilucion de un ticker. Nunca lanza.
 * @param {string} ticker Ticker de la empresa.
 * @returns {Promise<Object|null>} Resultado de calculaDilucion, o null.
 */
async function compruebaDilucion(ticker) {
    try {
        const cik = await resuelveCIK(ticker);
        if (cik === null) {
            logMsg("  [" + ticker + "] Dilucion: no se pudo descargar el mapeo ticker->CIK de SEC EDGAR.");
            return null;
        }
        if (!cik) {
            logMsg("  [" + ticker + "] Dilucion: ticker no encontrado en el mapeo CIK de SEC EDGAR.");
            return null;
        }
        const hallado = await buscaDilucionSEC(cik, ticker);
        if (!hallado) {
            logMsg("  [" + ticker + "] Dilucion: SEC EDGAR no tiene un historico reciente y coherente de " +
                   "acciones en circulacion (probadas " + XBRL_TAGS_SHARES.length + " etiquetas XBRL; " +
                   "habitual en empresas con varias clases de accion).");
            return null;
        }
        const r = hayAlertaDilucion(hallado.r) ? await descuentaSplits(ticker, hallado) : hallado.r;
        logMsg("  [" + ticker + "] Dilucion (" + hallado.ruta + "): acciones en circulacion " +
               r.anterior.val.toLocaleString() + " (" + r.anterior.end + ") -> " +
               r.actual.val.toLocaleString() + " (" + r.actual.end + ") = " +
               (r.pct >= 0 ? "+" : "") + r.pct.toFixed(1) + "%");
        return r;
    } catch (e) {
        logMsg("  [" + ticker + "] Dilucion: error inesperado (" + e.message + ")");
        return null;
    }
}

/* -------------------------------------------------------------------------
   MODO UE: FICHA Y DILUCION CON YAHOO (yahoo_ue.js)
   Tres peticiones por empresa: grafico (velas, precio y splits), series de
   balance y estadisticas clave. Grafico y series los comparten la ficha y la
   dilucion: se piden una sola vez por comparacion (memoYahoo guarda la
   PROMESA, como cargaMapeoCIK, para que las dos esperen a la misma).
   ------------------------------------------------------------------------- */
let memoYahoo = new Map();

/**
 * Valida una respuesta JSON de Yahoo a traves del proxy.
 * @param {string} cuerpo Respuesta del proxy.
 * @returns {{motivo:string, definitivo?:boolean}|null} null si sirve.
 */
function validaJSONYahoo(cuerpo) {
    const errorDestino = errorDestinoProxy(cuerpo);
    if (errorDestino) {
        return { motivo: "Yahoo respondio HTTP " + errorDestino, definitivo: !esReintentable(errorDestino) };
    }
    return extraeJSON(cuerpo) ? null : { motivo: "respuesta sin JSON reconocible" };
}

/**
 * Valida el grafico: un ticker que Yahoo no conoce es definitivo (HTTP 404
 * con {"chart":{"error":{"description":"No data found..."}}}).
 * @param {string} cuerpo Respuesta del proxy.
 * @returns {{motivo:string, definitivo?:boolean}|null} null si sirve.
 */
function validaGraficoYahoo(cuerpo) {
    const errorYahoo = errorGraficoYahoo(extraeJSON(cuerpo));
    if (errorYahoo) return { motivo: "Yahoo no reconoce el ticker (" + errorYahoo + ")", definitivo: true };
    const fallo = validaJSONYahoo(cuerpo);
    if (fallo) return fallo;
    return velasYahoo(extraeJSON(cuerpo)).length ? null : { motivo: "grafico de Yahoo sin velas" };
}

/**
 * Valida la pagina de estadisticas clave. La pagina de seguimiento que Yahoo
 * devuelve a veces en su lugar es transitoria: se reintenta. Si la pagina es
 * buena pero trae pocos datos, decide descargaFichaYahoo con las series.
 * @param {string} cuerpo Respuesta del proxy.
 * @returns {{motivo:string, definitivo?:boolean}|null} null si sirve.
 */
function validaEstadisticasYahoo(cuerpo) {
    const errorDestino = errorDestinoProxy(cuerpo);
    if (errorDestino) {
        return { motivo: "Yahoo respondio HTTP " + errorDestino, definitivo: !esReintentable(errorDestino) };
    }
    if (!esPaginaEstadisticasYahoo(cuerpo)) return { motivo: "Yahoo devolvio otra pagina en vez de las estadisticas clave" };
    const est = extraeEstadisticasYahoo(cuerpo);
    const n = Object.keys(est).length;
    if (n < MIN_ESTADISTICAS_YAHOO) {
        return { motivo: "solo " + n + " estadisticas clave reconocidas (" + cuerpo.length + " bytes)" };
    }
    return null;
}

/**
 * Pide una URL de Yahoo al proxy propio y, si falla, a r.jina.ai. Un 404 o un
 * ticker que Yahoo no conoce son definitivos: no se insiste en r.jina.ai.
 * @param {string} objetivo URL de Yahoo.
 * @param {string} etiqueta Prefijo para el log.
 * @param {Function} valida Validador de la respuesta.
 * @param {Set<string>} vias Donde se anota por donde llego.
 * @param {function(string)} [alFallar] Recibe el motivo si falla.
 * @returns {Promise<string|null>} Texto valido, o null.
 */
async function pideYahoo(objetivo, etiqueta, valida, vias, alFallar) {
    let noExiste = false;
    const { texto, via } = await pideConRespaldo(objetivo, etiqueta, PRIORIDAD_FINVIZ, (cuerpo) => {
        const fallo = valida(cuerpo);
        noExiste = !!(fallo && fallo.definitivo);
        return fallo;
    }, { urlPropia: urlProxyPropioYahoo(objetivo), noExiste: () => noExiste, alFallar: alFallar });
    if (texto !== null) vias.add(via);
    return texto;
}

/**
 * Pide una vez por comparacion el grafico y las series de un ticker.
 * @param {string} ticker Ticker de Yahoo.
 * @param {function(string)} [alFallar] Recibe el motivo si falla (solo el
 *     del primer llamante, que es quien lanza la peticion).
 * @returns {{grafico:Promise<Object|null>, series:Promise<Object|null>, vias:Set<string>}}
 *     JSON o null, y por donde llegaron.
 */
function datosCompartidosYahoo(ticker, alFallar) {
    if (!memoYahoo.has(ticker)) {
        const vias = new Set();
        const json = (texto) => texto === null ? null : extraeJSON(texto);
        memoYahoo.set(ticker, {
            vias: vias,
            grafico: pideYahoo(urlGraficoYahoo(ticker), ticker + " grafico",
                validaGraficoYahoo, vias, alFallar).then(json),
            series: pideYahoo(urlSeriesYahoo(ticker, Date.now()), ticker + " balance",
                validaJSONYahoo, vias, alFallar).then(json)
        });
    }
    return memoYahoo.get(ticker);
}

let promesaSectoresUE = null;
/**
 * Carga (una vez) docs/sectores_ue.csv. Si falla, los sectores salen como
 * "(desconocido)" y la empresa se sigue mostrando.
 * @returns {Promise<Object<string,string>>} Ticker -> codigo de sector.
 */
function cargaSectoresUE() {
    if (!promesaSectoresUE) {
        promesaSectoresUE = (async () => {
            try {
                const resp = await fetch(FICHERO_SECTORES_UE, { cache: "no-store" });
                if (!resp.ok) throw new Error("HTTP " + resp.status);
                return parseaSectoresUE(await resp.text());
            } catch (e) {
                logMsg("No se pudo cargar " + FICHERO_SECTORES_UE + " (" + e.message +
                       "); los sectores saldran como (desconocido).");
                return {};
            }
        })();
    }
    return promesaSectoresUE;
}

/**
 * Ficha UE del ticker: grafico, series y estadisticas clave de Yahoo con
 * las etiquetas de Finviz (fichaYahoo). Hacen falta las tres respuestas.
 * @param {string} ticker Ticker de Yahoo.
 * @returns {Promise<{datos:Object, validos:number, sector:(string|null)}|null>} Ficha, o null.
 */
async function descargaFichaYahoo(ticker) {
    const alFallar = (motivo) => { motivosFalloFinviz[ticker] = motivo; };
    const compartidos = datosCompartidosYahoo(ticker, alFallar);
    const grafico = await compartidos.grafico;
    if (!grafico) return null;
    const [series, textoEst] = await Promise.all([
        compartidos.series,
        pideYahoo(urlEstadisticasYahoo(ticker), ticker + " estadisticas",
            validaEstadisticasYahoo, compartidos.vias, alFallar)
    ]);
    if (!series) {
        motivosFalloFinviz[ticker] = motivosFalloFinviz[ticker] || "sin series de balance de Yahoo";
        return null;
    }
    if (textoEst === null) return null;
    const seriesPorTipo = seriesYahoo(series);
    const { est, calculadas } = completaEstadisticasYahoo(extraeEstadisticasYahoo(textoEst), seriesPorTipo);
    const conDato = cuentaEstadisticasConDato(est);
    if (conDato < MIN_FUNDAMENTALES_YAHOO) {
        alFallar("Yahoo no publica los fundamentales de la empresa (" + conDato + " de " +
                 ETIQUETAS_ESTADISTICAS_YAHOO.length + " estadisticas clave con dato)");
        logMsg("  [" + ticker + "] [FALLO] " + motivosFalloFinviz[ticker]);
        return null;
    }
    if (calculadas.length) {
        logMsg("  [" + ticker + "] Yahoo no publica " + calculadas.length +
               " estadisticas clave; calculadas con sus series: " + calculadas.join(", "));
    }
    const datos = fichaYahoo(velasYahoo(grafico), seriesPorTipo, est);
    const validos = cuentaConocidos(datos);
    const sector = (await cargaSectoresUE())[ticker.toUpperCase()] || null;
    logMsg("  [" + ticker + "] [OK] " + validos + " campos reconocidos (" +
           Array.from(compartidos.vias).join(" y ") + "); sector: " +
           (sector ? nombreSector(sector) : "(desconocido)"));
    return { datos: datos, validos: validos, sector: sector };
}

/**
 * Dilucion UE: acciones ordinarias de Yahoo ajustadas por splits. Nunca lanza.
 * @param {string} ticker Ticker de Yahoo.
 * @returns {Promise<Object|null>} Resultado de calculaDilucion, o null.
 */
async function compruebaDilucionYahoo(ticker) {
    try {
        const compartidos = datosCompartidosYahoo(ticker);
        const [grafico, series] = await Promise.all([compartidos.grafico, compartidos.series]);
        if (!grafico || !series) {
            logMsg("  [" + ticker + "] Dilucion: no se pudieron descargar el grafico o el balance de Yahoo.");
            return null;
        }
        const r = dilucionYahoo(seriesYahoo(series), splitsYahoo(grafico), Date.now());
        if (!r) {
            logMsg("  [" + ticker + "] Dilucion: Yahoo no tiene un historico reciente y coherente de " +
                   "acciones ordinarias (hace falta un dato de hace ~1 a\u00f1o).");
            return null;
        }
        logMsg("  [" + ticker + "] Dilucion (Yahoo, acciones ordinarias): " +
               r.anterior.val.toLocaleString() + " (" + r.anterior.end + ") -> " +
               r.actual.val.toLocaleString() + " (" + r.actual.end + ") = " +
               (r.pct >= 0 ? "+" : "") + r.pct.toFixed(1) + "%");
        return r;
    } catch (e) {
        logMsg("  [" + ticker + "] Dilucion: error inesperado (" + e.message + ")");
        return null;
    }
}

/* -------------------------------------------------------------------------
   FUENTES POR MERCADO
   Misma interfaz: nombres de los datos para el log, prefijo de la cache,
   textos de las filas de dilucion y sector, enlace de la cabecera, descargas
   y estimacion de peticiones. FUENTE es la del mercado de la URL.
   ------------------------------------------------------------------------- */
const FUENTE_FINVIZ = {
    nombres: { [CACHE_FICHA]: "ficha de Finviz", [CACHE_DILUCION]: "dilucion de SEC EDGAR" },
    origenes: "fichas de Finviz y SEC EDGAR",
    prefijoCache: "",
    etiquetaDilucion: "Diluci\u00f3n en 1 a\u00f1o (SEC EDGAR)",
    descripcionSector: "Sector de Finviz (ver \"Excluir sectores\")",
    urlCabecera: urlFinvizSemanal,
    descargaFicha: descargaDatos,
    compruebaDilucion: compruebaDilucion,
    peticionesEstimadas: peticionesEstimadas,
    esTrasMediaSesion: esTrasMediaSesion,
    reinicia: () => {}
};

const FUENTE_YAHOO_UE = {
    nombres: { [CACHE_FICHA]: "ficha de Yahoo", [CACHE_DILUCION]: "dilucion de Yahoo" },
    origenes: "fichas y dilucion de Yahoo",
    prefijoCache: MERCADO_UE + "|",
    etiquetaDilucion: "Diluci\u00f3n en 1 a\u00f1o (acciones ordinarias, Yahoo)",
    descripcionSector: "Sector (tabla del universo UE; ver \"Excluir sectores\")",
    urlCabecera: urlFichaYahoo,
    descargaFicha: descargaFichaYahoo,
    compruebaDilucion: compruebaDilucionYahoo,
    peticionesEstimadas: peticionesEstimadasYahoo,
    esTrasMediaSesion: () => false,   // cada bolsa europea tiene su calendario: sin cubrir
    reinicia: () => { memoYahoo = new Map(); }
};

const FUENTE = esMercadoUE ? FUENTE_YAHOO_UE : FUENTE_FINVIZ;

/* -------------------------------------------------------------------------
   CARGA DE CSVs
   ------------------------------------------------------------------------- */
/**
 * Rellena screenerSelect a partir del texto CSV (SCREENER|URL, con cabecera).
 * @param {string} text Contenido del CSV.
 * @returns {boolean} true si ha anadido al menos un screener.
 */
function poblarScreeners(text) {
    const lines = text.replace(/\r/g, "").split("\n").slice(1);

    let anadidos = 0;
    let porDefecto = null;
    for (const line of lines) {
        if (!line.trim() || line.indexOf("|") === -1) continue;
        const idx = line.indexOf("|");
        const nombre = line.slice(0, idx).trim();
        const url = line.slice(idx + 1).trim();
        if (!nombre || !url) continue;

        const option = document.createElement("option");
        option.value = url;
        option.textContent = nombre;
        screenerSelect.appendChild(option);
        anadidos++;

        if (nombre.toLowerCase() === SCREENER_POR_DEFECTO) porDefecto = option;
        if (!porDefecto && anadidos === 1) porDefecto = option;
    }

    if (porDefecto) screenerSelect.value = porDefecto.value;
    return anadidos > 0;
}

/**
 * Carga el desplegable de screeners (CSV, o la copia embebida si falla).
 * @returns {Promise<void>}
 */
async function loadScreeners() {
    screenerSelect.innerHTML = "";

    const optCustom = document.createElement("option");
    optCustom.value = VALOR_CUSTOM;
    optCustom.textContent = "CUSTOM (URL manual)";
    screenerSelect.appendChild(optCustom);

    let cargado = false;
    try {
        const resp = await fetch("urls_screeners_finviz.csv", { cache: "no-store" });
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        cargado = poblarScreeners(await resp.text());
    } catch (e) {
        logMsg("No se pudo cargar urls_screeners_finviz.csv (" + e.message + "); uso la lista de respaldo embebida.");
    }

    if (!cargado) poblarScreeners(SCREENERS_RESPALDO);

    actualizaCampoCustom();
}

/**
 * Muestra el campo de URL manual solo con la opcion CUSTOM.
 */
function actualizaCampoCustom() {
    customURLInput.style.display = screenerSelect.value === VALOR_CUSTOM ? "inline-block" : "none";
}

screenerSelect.addEventListener("change", actualizaCampoCustom);

let descripcionesCache = null;
/**
 * Carga (una vez) el glosario descripcion_filtros.csv.
 * @returns {Promise<Object<string,string>>} Etiqueta -> descripcion.
 */
async function loadDescriptions() {
    if (descripcionesCache) return descripcionesCache;
    const map = {};
    try {
        const resp = await fetch("descripcion_filtros.csv", { cache: "no-store" });
        const text = (await resp.text()).replace(/\r/g, "");
        for (const line of text.split("\n").slice(1)) {
            if (!line.trim() || line.indexOf("|") === -1) continue;
            const idx = line.indexOf("|");
            map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
        }
    } catch (e) {
        logMsg("No se pudo cargar descripcion_filtros.csv: " + e.message);
    }
    descripcionesCache = map;
    return map;
}

/* -------------------------------------------------------------------------
   COMPARACION (multi-ticker)
   Columnas fijas: Filtro | Condicion Screener | Descripcion, seguidas de una
   columna por cada ticker. El valor de la empresa va DENTRO de su celda
   (no en una columna aparte); el color de la celda (verde/rojo/naranja) es
   lo que indica CUMPLE / INCUMPLE / N-A y su intensidad el grado (claseCasilla),
   o el aviso de dilucion.
   Filas, de arriba abajo: "Orden entrada" (solo con 2 o mas empresas),
   "Orden por filtros cumplidos" (puntos), dilucion y un filtro por fila.
   ------------------------------------------------------------------------- */

// Ultima comparacion lanzada ({ tickers, filtros, resultadosPorTicker,
// descripciones, mediaSesion }) y criterio de orden de columnas elegido con los botones.
// Se guardan para poder reordenar la tabla sin volver a descargar nada.
let comparacionActual = null;
let criterioOrden = ORDEN_ENTRADA;

/**
 * Escapa un texto para insertarlo como HTML.
 * @param {*} s Texto (undefined/null se tratan como "").
 * @returns {string} Texto escapado.
 */
function textoPlano(s) {
    const d = document.createElement("div");
    d.textContent = String(s === undefined || s === null ? "" : s);
    return d.innerHTML;
}

/**
 * Lee los tickers del textbox: mayusculas, sin vacios ni duplicados, en el
 * mismo orden en que se escribieron.
 * @returns {string[]} Tickers en orden de entrada.
 */
function leeTickers() {
    const vistos = new Set();
    const resultado = [];
    for (const trozo of tickerInput.value.split(",")) {
        const t = trozo.trim().toUpperCase();
        if (t && !vistos.has(t)) {
            vistos.add(t);
            resultado.push(t);
        }
    }
    return resultado;
}

/**
 * Ficha de Finviz en velas semanales (p.ej. AAPL ->
 * https://finviz.com/stock?t=AAPL&p=w).
 * @param {string} ticker Ticker de la empresa.
 * @returns {string} URL.
 */
function urlFinvizSemanal(ticker) {
    return "https://finviz.com/stock?t=" + encodeURIComponent(ticker) + "&p=w";
}

/**
 * HTML de una celda de datos.
 * @param {*} texto Contenido (se escapa).
 * @param {string} [clase] Clase o clases CSS (ok-N / nok-N / critico / na / dilucion-alerta).
 * @returns {string} HTML del <td>.
 */
function celda(texto, clase) {
    const atributo = clase ? ' class="' + clase + '"' : "";
    return "<td" + atributo + ">" + textoPlano(texto) + "</td>";
}

/**
 * Pinta la cabecera: tres columnas fijas + una por ticker, en el orden dado.
 * @param {string[]} columnas Tickers en el orden de presentacion.
 */
function pintaCabecera(columnas) {
    const th = ["Filtro", "Condici\u00f3n Screener", "Descripci\u00f3n"]
        .map(t => "<th>" + textoPlano(t) + "</th>")
        .concat(columnas.map(t =>
            '<th><a href="' + FUENTE.urlCabecera(t) + '" target="_blank" rel="noopener noreferrer">' +
            textoPlano(t) + "</a></th>"))
        .join("");
    resultsThead.innerHTML = "<tr>" + th + "</tr>";
}

/**
 * Anade una fila al cuerpo de la tabla.
 * @param {string[]} fijas Textos de las tres columnas fijas.
 * @param {string[]} celdasTicker HTML de las celdas de cada ticker.
 * @param {string} [clase] Clase CSS de la fila.
 */
function anadeFila(fijas, celdasTicker, clase) {
    const tr = document.createElement("tr");
    if (clase) tr.className = clase;
    tr.innerHTML = fijas.map(t => celda(t)).join("") + celdasTicker.join("");
    resultsTable.appendChild(tr);
}

/**
 * Fila "Orden entrada": posicion de cada ticker en el textbox (1, 2, 3...).
 * Al ordenar por puntos, cada celda sigue a su ticker.
 * @param {string[]} columnas Tickers en el orden de presentacion.
 * @param {string[]} tickers Tickers en orden de entrada.
 */
function pintaFilaOrdenEntrada(columnas, tickers) {
    anadeFila(
        ["Orden entrada", "", "Posici\u00f3n de la empresa en el campo \"Ticker de empresas\"."],
        columnas.map(t => celda(tickers.indexOf(t) + 1)),
        "fila-orden");
}

/**
 * Celda de puntos de un ticker: el texto de textoPuntos, la clase de
 * clasePuntos (gris claro por debajo de 16 puntos) y, para lectura
 * automatica (p. ej. el backtest de bolsa con un navegador sin ventana),
 * atributos data-* que el usuario no ve: data-ticker, data-puntos,
 * data-sin-ficha ("1" si la ficha de Finviz falta o sigue pendiente),
 * data-dilucion (estadoDilucion), data-motivo (por que no hay ficha, p.ej.
 * "timeout 30s (tras 4 intentos)"; vacio si la hay o si sigue pendiente) y
 * data-precio (campo "Price" de la ficha, textoPrecio; vacio sin ficha).
 * @param {string} ticker Ticker de la columna.
 * @param {number} puntos Puntos del ticker.
 * @param {boolean} sinFicha true si no hay ficha de Finviz.
 * @param {string} dilucion Salida de estadoDilucion.
 * @param {string} [motivo] Motivo del fallo de la ficha (motivosFalloFinviz).
 * @param {string} [precio] Salida de textoPrecio.
 * @returns {string} HTML del <td>.
 */
function celdaPuntos(ticker, puntos, sinFicha, dilucion, motivo, precio) {
    const clase = clasePuntos(puntos);
    return '<td' + (clase ? ' class="' + clase + '"' : "") + ' data-ticker="' + textoPlano(ticker) + '" data-puntos="' + textoPlano(puntos) +
        '" data-sin-ficha="' + (sinFicha ? "1" : "0") + '" data-dilucion="' + dilucion +
        '" data-motivo="' + textoPlano(sinFicha ? motivo : "") +
        '" data-precio="' + textoPlano(precio || "") + '">' +
        textoPlano(textoPuntos(puntos)) + "</td>";
}

/**
 * Fila "Orden por filtros cumplidos": puntos de cada ticker.
 * @param {string[]} columnas Tickers en el orden de presentacion.
 * @param {Object<string,number>} puntos ticker -> puntos.
 * @param {Object} resultadosPorTicker ticker -> { datos, dilucion }.
 */
function pintaFilaPuntos(columnas, puntos, resultadosPorTicker) {
    anadeFila(
        ["Orden por filtros cumplidos", "", "Puntos"],
        columnas.map(t => celdaPuntos(t, puntos[t], !resultadosPorTicker[t].datos,
            estadoDilucion(resultadosPorTicker[t].dilucion), motivosFalloFinviz[t],
            textoPrecio(resultadosPorTicker[t].datos))),
        "fila-puntos");
}

/**
 * Celda de dilucion de un ticker: verde por debajo del umbral, roja con el
 * aviso si lo supera, roja con TEXTO_DILUCION_SIN_DATOS si SEC EDGAR no da
 * datos (hay que revisarla a mano) y naranja mientras no han llegado.
 * @param {Object|null|undefined} d Resultado de compruebaDilucion
 *     (undefined = pendiente).
 * @returns {string} HTML del <td>.
 */
function celdaDilucion(d) {
    if (d === undefined) return celda("(pendiente)", "na");
    if (!d) return celda(TEXTO_DILUCION_SIN_DATOS, "nok-1");
    const pctTexto = (d.pct >= 0 ? "+" : "") + d.pct.toFixed(1) + "%" +
        (d.ajustadaPorSplit ? " (split descontado)" : "");
    if (hayAlertaDilucion(d)) {
        return celda("ALERTA POR DILUCI\u00d3N: " + pctTexto + " en 1 a\u00f1o", "nok-" + NIVEL_MAXIMO + " dilucion-alerta");
    }
    return celda(pctTexto, "ok-1");
}

/**
 * Fila de dilucion (independiente del screener).
 * @param {string[]} columnas Tickers en el orden de presentacion.
 * @param {Object} resultadosPorTicker ticker -> { datos, dilucion }.
 */
function pintaFilaDilucion(columnas, resultadosPorTicker) {
    anadeFila(
        [FUENTE.etiquetaDilucion, "< " + UMBRAL_DILUCION_PCT + "% de aumento", ""],
        columnas.map(t => celdaDilucion(resultadosPorTicker[t].dilucion)));
}

/**
 * Fila de un filtro del screener.
 * @param {string} codigo Codigo del filtro.
 * @param {string[]} columnas Tickers en el orden de presentacion.
 * @param {Object} evaluacionesFiltro ticker -> { texto, estado }.
 * @param {Object<string,string>} descripciones Glosario de etiquetas.
 */
function pintaFilaFiltro(codigo, columnas, evaluacionesFiltro, descripciones) {
    const def = FILTROS[codigo];
    const etiqueta = def ? def.finviz : codigo;
    anadeFila(
        [etiqueta, def ? def.texto : "(filtro no soportado)", buscaDescripcion(descripciones, etiqueta)],
        columnas.map(t => celda(evaluacionesFiltro[t].texto, claseCasilla(codigo, evaluacionesFiltro[t]))));
}

/**
 * Celda de sector de un ticker (informativa, sin color).
 * @param {string|null|undefined} sector Codigo de Finviz (undefined =
 *     pendiente, null = desconocido).
 * @returns {string} HTML del <td>.
 */
function celdaSector(sector) {
    if (sector === undefined) return celda("(pendiente)", "na");
    return celda(sector ? nombreSector(sector) : "(desconocido)");
}

/**
 * Fila de sector (la que usa el filtro "Excluir sectores").
 * @param {string[]} columnas Tickers en el orden de presentacion.
 * @param {Object} resultadosPorTicker ticker -> { sector, ... }.
 */
function pintaFilaSector(columnas, resultadosPorTicker) {
    anadeFila(
        ["Sector", "", FUENTE.descripcionSector],
        columnas.map(t => celdaSector(resultadosPorTicker[t].sector)));
}

/**
 * Codigos de los sectores marcados en "Excluir sectores".
 * @returns {string[]} Codigos de SECTORES_FINVIZ.
 */
function leeSectoresExcluidos() {
    return Array.from(sectoresExcluidosEl.querySelectorAll("input:checked")).map(c => c.value);
}

/**
 * Empresas de la comparacion que se muestran y las excluidas por su sector.
 * @param {Object} comparacion { tickers, resultadosPorTicker, ... }.
 * @returns {{visibles:string[], excluidas:string[]}} Salida de separaPorSector.
 */
function separaComparacion(comparacion) {
    return separaPorSector(comparacion.tickers, comparacion.resultadosPorTicker, leeSectoresExcluidos());
}

/**
 * Pinta la tabla completa con lo que haya llegado hasta ahora. Se llama cada
 * vez que termina una descarga, al pulsar un boton de orden y al cambiar
 * "Excluir sectores". En resultadosPorTicker[t], datos/dilucion/sector valen
 * undefined mientras estan pendientes y null si la descarga fallo. Las
 * empresas de los sectores excluidos no tienen columna.
 * @param {Object} comparacion { tickers, filtros, resultadosPorTicker, descripciones, mediaSesion }.
 */
function pintaMultiTicker(comparacion) {
    const tickers = comparacion.tickers;
    const visibles = separaComparacion(comparacion).visibles;
    const resultados = comparacion.resultadosPorTicker;
    const codigos = ordenaFiltros(comparacion.filtros);
    const evaluaciones = evaluaTabla(visibles, codigos, resultados, comparacion.mediaSesion);
    const puntos = calculaPuntosPorTicker(visibles, evaluaciones, resultados);
    const columnas = ordenaTickers(visibles, puntos, criterioOrden);

    pintaCabecera(columnas);
    resultsTable.innerHTML = "";
    if (hayVariasEmpresas(visibles.length)) pintaFilaOrdenEntrada(columnas, tickers);
    pintaFilaPuntos(columnas, puntos, resultados);
    pintaFilaDilucion(columnas, resultados);
    pintaFilaSector(columnas, resultados);
    for (const codigo of codigos) {
        pintaFilaFiltro(codigo, columnas, evaluaciones[codigo], comparacion.descripciones);
    }
}

/**
 * Repinta la ultima comparacion, si la hay.
 */
function repinta() {
    actualizaBotonesOrden();
    if (comparacionActual) pintaMultiTicker(comparacionActual);
}

/**
 * Muestra los botones de orden solo con varias empresas visibles (no
 * excluidas por sector) y marca el activo.
 */
function actualizaBotonesOrden() {
    const n = comparacionActual ? separaComparacion(comparacionActual).visibles.length : 0;
    botonesOrden.hidden = !hayVariasEmpresas(n);
    ordenEntradaBtn.classList.toggle("activo", criterioOrden === ORDEN_ENTRADA);
    ordenPuntosBtn.classList.toggle("activo", criterioOrden === ORDEN_PUNTOS);
    ordenEntradaBtn.setAttribute("aria-pressed", String(criterioOrden === ORDEN_ENTRADA));
    ordenPuntosBtn.setAttribute("aria-pressed", String(criterioOrden === ORDEN_PUNTOS));
}

/**
 * Cambia el criterio de orden de columnas y recarga la tabla (sin descargar).
 * @param {string} criterio ORDEN_ENTRADA u ORDEN_PUNTOS.
 */
function seleccionaOrden(criterio) {
    criterioOrden = criterio;
    repinta();
}

/**
 * Deja en el log que empresas quedan fuera de la tabla por su sector.
 */
function anunciaExclusiones() {
    if (!comparacionActual) return;
    const excluidos = leeSectoresExcluidos();
    if (!excluidos.length) {
        logMsg("Excluir sectores: ninguno marcado; se muestran todas las empresas.");
        return;
    }
    const excluidas = separaComparacion(comparacionActual).excluidas;
    logMsg("Excluir sectores (" + excluidos.map(nombreSector).join(", ") + "): " +
           (excluidas.length ? excluidas.length + " empresa(s) ocultas: " + excluidas.join(", ")
                             : "ninguna empresa oculta") + ".");
}

/**
 * Avisa en el log de los valores de ?excluir_sectores= que no son sectores
 * de SECTORES_FINVIZ (se ignoran). Se repite en cada comparacion porque
 * runComparison vacia el log.
 */
function avisaSectoresDesconocidosURL() {
    if (!excluirSectoresURL.desconocidos.length) return;
    logMsg("AVISO: ?excluir_sectores= trae sectores desconocidos, que se ignoran: " +
           excluirSectoresURL.desconocidos.join(", ") + ". Validos: " +
           SECTORES_FINVIZ.map(s => s.codigo).join(", ") + ".");
}

/**
 * Avisa en el log de un ?mercado= desconocido (se usa eeuu). Se repite en
 * cada comparacion porque runComparison vacia el log.
 */
function avisaMercadoDesconocidoURL() {
    if (!mercadoURL.desconocido) return;
    logMsg("AVISO: ?" + PARAM_MERCADO + "=" + mercadoURL.desconocido + " no es un mercado conocido; se usa " +
           MERCADO_EEUU + ". Validos: " + MERCADOS.join(", ") + ".");
}

/**
 * Al marcar o desmarcar un sector se recarga la tabla sin descargar nada.
 */
function cambiaSectoresExcluidos() {
    repinta();
    anunciaExclusiones();
}

/**
 * Codigos de filtro del parametro f= del screener elegido.
 * @returns {string[]|null} Codigos, o null si no hay screener ni URL.
 */
function leeFiltrosScreener() {
    let screenerURL = screenerSelect.value;
    if (screenerURL === VALOR_CUSTOM) screenerURL = customURLInput.value.trim();
    if (!screenerURL) return null;

    const qs = screenerURL.split("?")[1] || "";
    const f = new URLSearchParams(qs).get("f");
    return f ? f.split(",").map(x => x.trim()).filter(Boolean) : [];
}

/**
 * Valida el formulario y devuelve tickers y filtros, o null si no sirve.
 * @returns {{tickers:string[], filtros:string[]}|null} Entrada valida, o null.
 */
function leeEntrada() {
    const tickers = leeTickers();
    const filtros = leeFiltrosScreener();
    if (!tickers.length || filtros === null) {
        alert("Rellena el/los Ticker(s) de empresas y el Screener (o URL)");
        return null;
    }
    if (!filtros.length) {
        logMsg("AVISO: la URL del screener no contiene filtros (parametro 'f').");
        return null;
    }
    return { tickers: tickers, filtros: filtros };
}

/**
 * Deja en el log que se compara, contra que y cuanto tardara.
 * @param {string[]} tickers Empresas.
 * @param {string[]} filtros Codigos del screener.
 */
function anunciaComparacion(tickers, filtros) {
    logMsg("Comparando " + tickers.join(", ") + " contra: " +
           screenerSelect.options[screenerSelect.selectedIndex].textContent);
    logMsg("Filtros del screener (" + filtros.length + "): " + filtros.join(", "));
    const fichasEnCache = tickers.filter(t => leeDeCache(CACHE_FICHA, t)).length;
    const dilucionesEnCache = tickers.filter(t => leeDeCache(CACHE_DILUCION, t)).length;
    if (!cacheLocal.disponible()) {
        logMsg("Cache local: el navegador no deja usar localStorage; se descarga todo.");
    } else if (!leerCache) {
        logMsg("Cache local: no se lee (?" + PARAM_SIN_CACHE + " en la URL); se descarga todo y se guarda.");
    } else {
        logMsg("Cache local (menos de " + (CACHE_TTL_MS / 60000) + " min): " + fichasEnCache +
               " " + FUENTE.nombres[CACHE_FICHA] + " y " + dilucionesEnCache + " " +
               FUENTE.nombres[CACHE_DILUCION] + " de " + tickers.length + " ticker(s); no se vuelven a pedir.");
    }
    // Las peticiones de la ficha van primero en la cola (peticionesEstimadas de cada fuente).
    const nFichas = tickers.length - fichasEnCache, nDiluciones = tickers.length - dilucionesEnCache;
    const p = FUENTE.peticionesEstimadas(nFichas, nDiluciones);
    if (p.max === 0) {
        logMsg("Todo esta en la cache local: no hace falta descargar nada.");
        return;
    }
    if (usarProxyPropio) {
        // Todo por la cola del proxy propio: de una en una, con 0,8-2 s de espera aleatoria.
        const m = minutosProxyPropio(p);
        logMsg("Tiempo estimado: entre " + m.min + " y " + m.max + " minuto(s): " + FUENTE.origenes +
               " por el proxy propio, de una en una y con una espera aleatoria de " +
               (PROXY_PROPIO_ESPERA_MIN_MS / 1000) + " a " + (PROXY_PROPIO_ESPERA_MAX_MS / 1000) +
               " s entre peticiones. Las fichas van primero.");
        return;
    }
    logMsg("Tiempo estimado: entre " + minutosEstimados(p.min) + " y " +
           minutosEstimados(p.max) + " minuto(s) (limite del proxy: " +
           PROXY_MAX_POR_MINUTO + " peticiones/minuto). Las fichas van primero.");
}

/**
 * Ficha y dilucion de un ticker (de la cache local o descargadas),
 * repintando al llegar cada una.
 * @param {string} ticker Ticker de la empresa.
 * @param {Object} resultadosPorTicker Donde se guardan los resultados.
 * @returns {Promise<void>}
 */
function descargaTicker(ticker, resultadosPorTicker) {
    return Promise.all([
        conCache(CACHE_FICHA, ticker, FUENTE.descargaFicha).then(r => {
            resultadosPorTicker[ticker].datos = r ? r.datos : null;
            resultadosPorTicker[ticker].sector = r ? r.sector : null;
            repinta();
        }),
        conCache(CACHE_DILUCION, ticker, FUENTE.compruebaDilucion).then(d => {
            resultadosPorTicker[ticker].dilucion = d;
            repinta();
        })
    ]);
}

/**
 * Deja en el log el balance final de la comparacion.
 * @param {string[]} tickers Empresas.
 * @param {Object} resultadosPorTicker ticker -> { datos, dilucion }.
 */
function anunciaFin(tickers, resultadosPorTicker) {
    const fallidos = tickers.filter(t => !resultadosPorTicker[t].datos);
    if (fallidos.length) {
        // Agrupados por motivo: con un bloqueo del proxy salen todos en una linea.
        const porMotivo = {};
        for (const t of fallidos) {
            const motivo = motivosFalloFinviz[t] || "motivo no registrado";
            (porMotivo[motivo] = porMotivo[motivo] || []).push(t);
        }
        logMsg("Sin " + FUENTE.nombres[CACHE_FICHA] + ": " + fallidos.length + " de " + tickers.length +
               " ticker(s). Motivos:");
        for (const motivo of Object.keys(porMotivo)) {
            logMsg("  - " + motivo + " (" + porMotivo[motivo].length + "): " + porMotivo[motivo].join(", "));
        }
    }
    const reintento = ultimoBloqueo
        ? "Vuelve a pulsar Comparar (o recarga la pagina) a partir de las " +
          horaLocal(ultimoBloqueo.hastaMs) + ", cuando r.jina.ai levante el bloqueo de " +
          ultimoBloqueo.dominio + "."
        : "Intentalo de nuevo en unos minutos.";
    if (fallidos.length === tickers.length) {
        logMsg("No se han podido descargar los datos de ningun ticker: el proxy CORS no respondio " +
               "con la " + FUENTE.nombres[CACHE_FICHA] + ". " + reintento);
        return;
    }
    logMsg("Comparacion finalizada para " + tickers.length + " ticker(s)" +
           (fallidos.length ? "; " + fallidos.length + " sin " + FUENTE.nombres[CACHE_FICHA] + ". " +
            (ultimoBloqueo ? reintento : "") : ".").trim());
}

/**
 * Lanza la comparacion: valida, pinta la tabla vacia y la va rellenando
 * segun llegan las descargas.
 * @returns {Promise<void>}
 */
async function runComparison() {
    // Marcas invisibles para lectura automatica: "en_curso" hasta que terminan
    // todas las descargas y "terminada" despues (tambien si hubo error), y
    // bloqueoProxy = "1" si r.jina.ai bloqueo algun dominio en la comparacion.
    document.body.dataset.comparacion = "en_curso";
    document.body.dataset.bloqueoProxy = "0";
    log.textContent = "";
    avisaMercadoDesconocidoURL();
    avisaSectoresDesconocidosURL();
    FUENTE.reinicia();
    bloqueosAvisados = new Set();
    ultimoBloqueo = null;
    motivosFalloFinviz = {};
    resultsThead.innerHTML = "";
    resultsTable.innerHTML = "";
    comparacionActual = null;
    actualizaBotonesOrden();
    compareBtn.disabled = true;

    try {
        const entrada = leeEntrada();
        if (!entrada) return;
        anunciaComparacion(entrada.tickers, entrada.filtros);

        // Se fija al empezar: no cambia aunque la pagina siga abierta en la sesion siguiente.
        const mediaSesion = FUENTE.esTrasMediaSesion(Date.now());
        if (mediaSesion) {
            logMsg("Ultima sesion de Nueva York con cierre a las 13:00: Rel Volume no se mide y se da por cumplido.");
        }
        const resultadosPorTicker = {};
        for (const t of entrada.tickers) {
            resultadosPorTicker[t] = { datos: undefined, dilucion: undefined, sector: undefined };
        }
        comparacionActual = {
            tickers: entrada.tickers,
            filtros: entrada.filtros,
            resultadosPorTicker: resultadosPorTicker,
            descripciones: await loadDescriptions(),
            mediaSesion: mediaSesion
        };
        repinta();

        await Promise.all(entrada.tickers.map(t => descargaTicker(t, resultadosPorTicker)));
        anunciaFin(entrada.tickers, resultadosPorTicker);
        if (leeSectoresExcluidos().length) anunciaExclusiones();
    } catch (e) {
        logMsg("Error inesperado: " + e.message);
    } finally {
        compareBtn.disabled = false;
        document.body.dataset.bloqueoProxy = ultimoBloqueo ? "1" : "0";
        document.body.dataset.comparacion = "terminada";
    }
}

compareBtn.addEventListener("click", runComparison);
ordenEntradaBtn.addEventListener("click", () => seleccionaOrden(ORDEN_ENTRADA));
ordenPuntosBtn.addEventListener("click", () => seleccionaOrden(ORDEN_PUNTOS));
sectoresExcluidosEl.addEventListener("change", cambiaSectoresExcluidos);
avisaMercadoDesconocidoURL();
avisaSectoresDesconocidosURL();
loadScreeners().then(() => {
    if (tickersURL) runComparison();
});
