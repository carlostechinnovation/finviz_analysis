# Diseño informático

## 1. Arquitectura

El proyecto tiene dos partes:

- **La web (`docs/`)**: todo se ejecuta **en el navegador**, sin servidor propio, base de datos ni claves de API. La única pieza fuera del navegador es el **proxy propio** (`proxy/`): un Cloudflare Worker del plan gratuito que entrega las fichas de Finviz, los datos de SEC EDGAR y los de Yahoo (modo UE). Es una web estática publicable tal cual en GitHub Pages. Esta sección y las §2–§5 la describen.
- **El proceso semanal de solvencia** (el resto del código: `principal.py`, `modulos/`, `sql/`…): Python con MariaDB y email, en el servidor Windows. Abre la web publicada con un navegador sin ventana para todo el Russell 3000 y guarda cada semana puntos y precio. Se describe en las §6–§13.
- **El modo UE** (`?mercado=ue` en la web, `config/configuracion_ue.yml` en el proceso): lo mismo para las empresas europeas de BOLSA UE, con la ficha construida con datos de Yahoo en vez de Finviz y SEC EDGAR. Se describe en la §14; las §1–§13 describen EE. UU. y la §14 solo lo que cambia.

```
navegador  --fetch-->  https://finviz-ficha.<subdominio>.workers.dev/?t=TICKER   (proxy propio, proxy/)
                              |
                              +--> el Worker pide https://finviz.com/quote.ashx?t=TICKER y devuelve
                                   solo los enlaces de cabecera y la tabla de fundamentales
                                   (~2 KB), en el formato de r.jina.ai, con CORS abierto
                                   (404 de Finviz -> aviso "Target URL returned error 404")
           si no da la ficha (salvo ticker inexistente), se pide a r.jina.ai como antes:
navegador  --fetch-->  https://r.jina.ai/https://finviz.com/quote.ashx?t=TICKER
           (cabecera X-Target-Selector: .quote-header_category, .snapshot-table2)
                              |
                              +--> devuelve solo los enlaces de cabecera (sector...)
                                   y la tabla de fundamentales como
                                   texto/markdown, con cabeceras CORS abiertas
                                   (HTTP 422 si la pagina no la tiene: se repite
                                   la peticion sin la cabecera)

navegador  --fetch-->  https://finviz-ficha.<subdominio>.workers.dev/?sec=<URL de SEC EDGAR>
                              |
                              +--> el Worker pide la URL (solo company_tickers.json y
                                   companyconcept, ficha.mjs:urlSecPermitida) con el contacto
                                   del secreto SEC_USER_AGENT y devuelve el JSON tal cual
           si no responde (salvo serie inexistente), se pide a r.jina.ai como antes:
navegador  --fetch-->  https://r.jina.ai/https://data.sec.gov/api/xbrl/companyconcept/CIK.../....json
                              |
                              +--> devuelve el JSON de SEC EDGAR (envuelto en metadatos
                                   de r.jina.ai, ver logica.js:extraeJSON)

todas las peticiones al proxy propio van de una en una, con 0,8 a 2 s al azar entre ellas

modo UE (§14): en lugar de las dos anteriores, tres peticiones a Yahoo por empresa,
           también al proxy propio (?yahoo=URL) y, si no responde, a https://r.jina.ai/URL
navegador  --fetch-->  ...workers.dev/?yahoo=https://query1.finance.yahoo.com/v8/finance/chart/TICKER?...
navegador  --fetch-->  ...workers.dev/?yahoo=https://query2.finance.yahoo.com/ws/fundamentals-timeseries/...
navegador  --fetch-->  ...workers.dev/?yahoo=https://finance.yahoo.com/quote/TICKER/key-statistics/
```

- **Por qué un proxy**: GitHub Pages no puede llamar a `finviz.com` ni a `data.sec.gov` directamente por CORS (comprobado: ninguno de los dos devuelve `Access-Control-Allow-Origin`; `finviz.com`, comprobado el 2026-12-22), y no hay backend propio. Se usa `r.jina.ai`, que renderiza la página en su servidor y la devuelve con CORS abierto. **Timeout de 30 s** por llamada (`TIMEOUT_MS` en `app.js`).
- **Proxy propio para las fichas de Finviz y SEC EDGAR** (`proxy/`, Cloudflare Worker; `logica.js` §5b; mejora FA-PROXY-PROPIO). Jina bloquea a veces el acceso anónimo a `finviz.com` para todos sus usuarios (§5). El 2026-12-22 lo hizo cinco veces seguidas, de una hora cada una, y entonces ninguna celda se rellena. Por eso la web pide primero cada ficha a `URL_PROXY_PROPIO`, un Worker que:
  - Solo pide `https://finviz.com/quote.ashx?t=<ticker>`, con un ticker validado (`[A-Z0-9.-]{1,10}`), así que no sirve de proxy para ninguna otra web. Se identifica como `finviz_analysis-proxy/1.0`, sin hacerse pasar por un navegador: Finviz responde 200 a ese User-Agent, y 403 a `Python-urllib` y a Chromium sin ventana (comprobado el 2026-12-22).
  - Devuelve solo los enlaces de cabecera y la tabla de fundamentales (`proxy/src/ficha.mjs:fichaATexto`), en el mismo formato `[Sector](url)` / `Etiqueta**Valor**` que Jina. Así `extraeDatosMarkdown`, `extraeSector` y `errorDestinoProxy` no cambian. Son unos 2 KB por empresa, en vez de los ~380 KB de la página: importa en el móvil.
  - Responde a un 404 de Finviz con el aviso de Jina `Warning: Target URL returned error 404`, que la web da por definitivo (ticker inexistente: no se pide a Jina). A un 200 sin tabla responde 502, y a cualquier otro estado de Finviz, con ese estado.
  - **SEC EDGAR** (`?sec=<URL>`, `index.mjs:sec`): la SEC también limita a las IP de Jina. El 2026-12-23 respondía a Jina con un 429 de 10 minutos (`Request Rate Threshold Exceeded`), y la dilución, que es obligatoria, salía `(SIN DATOS)` en todas las empresas. Además, `www.sec.gov/files/company_tickers.json` responde 403 a quien no se identifica con un contacto ([SEC, *Accessing EDGAR Data*](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data)). El Worker solo acepta dos tipos de URL, el mapeo `company_tickers.json` y las series `companyconcept/CIK##########/(us-gaap|dei)/<etiqueta>.json` (`ficha.mjs:urlSecPermitida`; cualquier otra, 400). Se identifica con el contacto del secreto `SEC_USER_AGENT` del Worker, que no está en el repositorio. Devuelve el JSON tal cual, y a un 404 (etiqueta XBRL que la empresa no usa) responde con el mismo aviso 404 de Jina, que la web da por definitivo (`respuestaSec`). Sin el secreto responde 500.
  - Tiene su propia cola en la web, de **una petición a la vez con una espera al azar de 0,8 a 2 s entre una y la siguiente** (`PROXY_PROPIO_MAX_SIMULTANEAS = 1`, `PROXY_PROPIO_ESPERA_MIN_MS`/`MAX_MS`, la opción `separacion` de `creaLimitador`). Es la misma espera que usa bolsa al descargar (`ingesta_wait_min`/`max`), para no pedir a ráfagas varias empresas seguidas a Finviz ni a la SEC. El tope de `PROXY_PROPIO_MAX_POR_MINUTO = 60` queda como seguro. No gasta el cupo de Jina. Reintenta lo transitorio como con Jina (`pideAlProxy` con `opciones.url` y `opciones.limitador`); ante un 429 de la SEC, la cola se para `PROXY_PAUSA_429_MS` (`validaSEC`). La estimación de tiempo del log usa `minutosProxyPropio`.
  - Si no da la ficha o el JSON, la web los pide a `r.jina.ai` como antes, y lo dice en el log (`el proxy propio no respondio (...); se pide a r.jina.ai`; `pideConRespaldo` en `app.js`). La línea `[OK]` de cada ticker indica por dónde llegó la ficha: `(proxy propio)` o `(r.jina.ai)`. Con `?sin_proxy_propio` en la URL se salta el Worker (lo usa `tests/test_red.py`).
  - **Yahoo** (`?yahoo=<URL>`, `index.mjs:yahoo` y `proxy/src/yahoo.mjs`; mejora FA-UE-PROXY): Jina también bloquea `finance.yahoo.com` (una hora, el 2026-12-23), y sin esa página no hay ficha UE. El Worker solo acepta las tres direcciones que construye `yahoo_ue.js` (`urlYahooPermitida`; cualquier otra, 400). Los dos JSON pasan tal cual; la página de estadísticas (~930 KB) se reduce a sus tablas en el formato de Jina (`estadisticasATexto`, ~2 KB, unos 4 ms de CPU medidos en un PC; el plan gratuito limita la CPU por petición). Una página sin tablas (seguimiento o consentimiento) da 502 y la web reintenta. Desplegado el 2026-12-23: Yahoo responde a la red de Cloudflare. Si dejara de hacerlo, la web seguiría por Jina.
  - Comprobado el 2026-12-23: con Jina bloqueando finviz.com, 25 de 25 empresas con ficha por el Worker, en 126 s; 19 de 19 con 200 a una por segundo desde el nodo de Madrid de Cloudflare. Con la SEC también por el Worker y la espera al azar: 9 de 9 empresas en 45 s, sin ninguna petición a Jina, con dilución en 8. La novena, DLB, sale "sin datos" con razón: tiene acciones de clase A y B, y la SEC no da una serie coherente.
  - **Despliegue** (desde `proxy/`, en PowerShell; Cloudflare, plan gratuito sin tarjeta): `npx --yes wrangler@3 login` (una vez por equipo) y `npx --yes wrangler@3 deploy`. Se usa wrangler 3 porque wrangler 4 exige Node 22.19 o superior. La dirección que imprime el despliegue debe coincidir con `URL_PROXY_PROPIO` en `docs/logica.js`. El contacto para la SEC se sube una vez como secreto, sin escribirlo en ningún fichero del repositorio: `npx --yes wrangler@3 secret put SEC_USER_AGENT`, con el valor de `sec.user_agent` de `C:\bolsa\secretos\secretos.yml`. El subdominio `workers.dev` de la cuenta forma parte de esa dirección, y el repositorio es público: no debe contener datos personales.
- **Solo la tabla de fundamentales y el sector** (`descargaDatos` en `app.js`, `SELECTOR_FICHA_FINVIZ` en `logica.js`): la ficha de Finviz se pide con la cabecera `X-Target-Selector: .quote-header_category, .snapshot-table2`, que hace que `r.jina.ai` devuelva solo esa tabla y, delante, los enlaces de cabecera de la ficha (sector, industria, país…). El sector sale del enlace `f=sec_<codigo>` (`logica.js:extraeSector`) en la misma petición: comprobado el 2026-11-24 con AAPL y XOM, la lista de selectores separada por comas devuelve las dos partes, y un ticker inexistente sigue dando HTTP 422. Sin ella, Jina elige por su cuenta el "contenido principal" de la página, y en fichas con muchas noticias se queda con la lista de noticias y omite la tabla. Comprobado el 2026-11-19: EMBC daba 0 campos reconocidos sin selector (por eso salía `(sin datos)` tras 4 intentos) y 21 con él; AAPL daba 21 en los dos casos, y la respuesta pesa unas 14 veces menos (≈3 KB frente a ≈43 KB). Jina acepta esa cabecera en el preflight CORS (`access-control-allow-headers: x-target-selector`). Si la página no contiene la tabla, Jina responde **HTTP 422** `AssertionFailureError: No content available … with target selector` (`logica.js:esSinContenidoSelector`). Ocurre con un ticker inexistente, que Finviz manda a su buscador, o si Finviz cambiara su HTML. En ese caso se repite la petición **sin selector**, como se hacía antes: así se sigue reconociendo la página de búsqueda (`Title: Search`) y, si Finviz renombra la tabla, la web vuelve al comportamiento anterior en vez de fallar con todos los tickers. El plan B solo cuesta una petición más, en esos casos.
- **Cupo del proxy: 20 peticiones/minuto por IP** sin clave (cabecera `x-ratelimit-limit: 20, 20;w=60`, comprobada el 2026-09-29). Todas las llamadas pasan por **una única cola** (`creaLimitador` en `logica.js`) que no arranca más de `PROXY_MAX_POR_MINUTO = 18` peticiones por ventana deslizante de 60 s ni más de `PROXY_MAX_SIMULTANEAS = 4` a la vez, con **prioridad para las fichas de Finviz** sobre las consultas a SEC EDGAR. Antes de esta cola, abrir los 55 tickers del email de DIIA lanzaba las 55 fichas a la vez y el proxy devolvía **HTTP 429 a 35 de ellas**: los datos existían en Finviz, era el proxy el que las rechazaba.
- **Reintentos** (`pideAlProxy` en `app.js`, hasta `PROXY_MAX_INTENTOS = 4`): se reintenta lo transitorio — red o timeout, HTTP 408/429/5xx, respuesta vacía o con menos de `MIN_CAMPOS_VALIDOS` campos (el proxy devuelve a veces la ficha vacía y a la siguiente llamada completa). Un 429 además **pausa toda la cola 30 s**. Si se agotan los intentos, el motivo final lleva el sufijo `(tras 4 intentos)` (p. ej. `timeout 30s (tras 4 intentos)`), tanto en el log como en la marca `data-motivo`. No se reintenta lo definitivo: un ticker que Finviz no reconoce (el proxy devuelve su página de búsqueda, `Title: Search`) o un 404 del destino, que `r.jina.ai` entrega como HTTP 200 con la línea `Warning: Target URL returned error 404`.
- **Caché local de 20 minutos** (`logica.js` §8: `creaCache`, `CACHE_TTL_MS`; `app.js`: `conCache`). La caché HTTP del navegador no sirve aquí: `r.jina.ai` responde `Vary: *` y `Cache-Control: no-transform`, sin `max-age` (comprobado el 2026-12-09), así que el navegador nunca reutiliza sus respuestas; GitHub Pages, además, no deja fijar cabeceras. Por eso es la propia web la que guarda en `localStorage`, por empresa, lo necesario para pintarla: la **ficha de Finviz** (`descargaDatos`: campos y sector, clave `ficha|TICKER`) y la **dilución de SEC EDGAR** (`compruebaDilucion`, clave `dilucion|TICKER`). Cada entrada lleva el prefijo `finviz_analysis.cache.v1|` y se guarda como JSON `{t: hora de descarga en ms, v: valor}`.
  - **Vigencia.** Se reutiliza mientras tenga **menos de 20 minutos**; a partir de ahí se borra y se descarga de nuevo. Una entrada ilegible o con hora futura (reloj del equipo cambiado) tampoco vale. Al cargar la página, `purga()` borra las caducadas. Como lo guardado son los pares etiqueta→valor de la ficha, sin evaluar, un cambio de filtros, pesos o tramos se aplica igual a lo que viene de la caché. Si cambia el formato de lo guardado, se sube la `v1` del prefijo y lo anterior deja de leerse.
  - **Solo resultados buenos.** Una ficha que no llega o una dilución sin datos (`null`) no se guardan: se vuelven a pedir la próxima vez. El mapeo ticker→CIK no se guarda; solo se pide si hay alguna dilución que descargar.
  - **Log.** Al empezar, cuántas fichas y diluciones hay en caché, y el tiempo estimado solo con lo que falta (`peticionesEstimadas`); por cada dato reutilizado, una línea `[TICKER] [CACHE] ficha de Finviz descargada a las hh:mm:ss (hace N min); no se vuelve a pedir.`
  - **`?sin_cache`** (con o sin valor, `pideSinCache`): no se lee la caché y se descarga todo; lo descargado sí se guarda. El proceso semanal lo añade siempre (§6.2).
  - **Nunca rompe la web.** Si el navegador no deja usar `localStorage` (bloqueado, modo privado estricto) o está lleno, `creaCache` no lanza: primero purga lo caducado y reintenta, y si aun así no puede, la web descarga como antes y lo anota en el log.
  - La caché es **por navegador**: no se comparte entre equipos ni entre navegadores, y cada usuario tiene la suya.
- **Log de los errores del propio proxy**: cuando es `r.jina.ai` quien rechaza la petición (403, 429…), explica el motivo con un JSON en el cuerpo de la respuesta. `descargaTexto` lee ese cuerpo y `logica.js:interpretaErrorProxy` lo interpreta, de modo que el log muestra el motivo real y no solo `HTTP 403`. El caso típico es el **bloqueo de dominio** `AbuseAlleviationError` (comprobado el 2026-10-17: `Anonymous access to domain finviz.com blocked until … due to previous abuse found on https://finviz.com/quote.ashx?t=GS`). Ese bloqueo afecta a **todos los usuarios anónimos de Jina**, no a una IP concreta, dura unos 15 minutos y lo puede provocar un tercero. Ante él, el log explica una sola vez el bloqueo (dominio, hora local de fin y mensaje literal de Jina), cada ticker indica su motivo en una línea, y el balance final (`anunciaFin`) agrupa los tickers sin ficha por motivo e indica a partir de qué hora relanzar. El 403 no se reintenta.
- **Sin claves gestionadas por esta app**: al depender de un proxy público de terceros, su disponibilidad no está bajo control del proyecto (ver [§5](#5-limitaciones-técnicas-conocidas)).
- **Arquitectura Medallion: no aplica a la web.** Los proyectos con base de datos separan sus datos en Bronce, Plata y Oro; cuáles lo hacen y cómo (con la librería común `medallion_comun` o, en bolsa, con una fachada de vistas) está en la tabla de adopción de `medallion_comun`, `diseno_informatico.md` §7, que es la única lista. Esta web no persiste nada salvo la caché local de 20 minutos del navegador, que no es un histórico: la página descargada (Bronce) y la puntuación (Oro) solo existen en memoria durante la comparación, y la ficha y la dilución ya interpretadas (`logica.js`, Plata), como mucho 20 minutos en `localStorage`. El proceso semanal sí persiste, pero en una sola tabla, por decisión del propietario (§7). Lo que bolsa lee de esta web lo guarda bolsa (schema `finviz_analysis`, expuesto en `bolsa_oro`), ver diseno_funcional §8.

## 2. Estructura del repositorio

```
docs/                            <- raiz publicada en GitHub Pages
├── index.html                   formulario (con el fieldset "Excluir sectores"), botones de orden + tabla de
│                                 resultados (cabecera dinamica)
├── logica.js                    logica pura: filtros, parseo, dilucion, puntuacion, orden, exclusion de
│                                 sectores, cache local con caducidad y mercado (?mercado=) (sin DOM ni red)
├── yahoo_ue.js                  logica pura del modo UE: URL y lectura de Yahoo, indicadores y ficha con
│                                 etiquetas de Finviz (§14)
├── app.js                       DOM, descarga (fetch a los proxies), cache en localStorage,
│                                 orquestacion multi-ticker y fuentes FUENTE_FINVIZ / FUENTE_YAHOO_UE (§14.1)
├── style.css                    estilos (ok-1..4 / nok-1..4 / critico / na / dilucion-alerta, filas y botones de orden,
│                                 casillas de "Excluir sectores")
├── urls_screeners_finviz.csv    screeners predefinidos   (SCREENER|URL)
├── descripcion_filtros.csv      glosario de campos Finviz (FILTRO|DESCRIPCION)
└── sectores_ue.csv              sector de cada empresa del modo UE (TICKER|SECTOR), generado (§14.3)
tests/
├── logica.test.js               tests de parseo, dilucion y cola del proxy (docs/logica.js)
├── proxy.test.js                tests del proxy propio (proxy/src): conversion de la ficha, contrato con
│                                 logica.js, respuesta segun Finviz y manejador con fetch simulado
├── cache.test.js                tests de la cache local (caducidad a los 20 min, purga, almacen lleno o
                                  bloqueado, ?sin_cache, peticiones estimadas) con un localStorage falso
├── orden.test.js                tests de evaluacion de casillas, pesos/tramos, patrimonio negativo,
                                  puntuacion, sufijo "(poco)" y gris claro, escala de color y orden de columnas,
                                  mas comprobaciones estaticas de index.html / app.js / style.css
                                  (dilucion sin datos en rojo, marcas data-* de lectura automatica)
├── sectores.test.js             tests de la exclusion de sectores (lista de sectores, extraeSector,
│                                 ?excluir_sectores=, separaPorSector) y comprobaciones estaticas
└── yahoo_ue.test.js             tests de docs/yahoo_ue.js (modo UE, §14.5)
package.json                     solo para poder correr "npm test" (sin dependencias)
proxy/                           proxy propio para Finviz, SEC EDGAR y Yahoo (Cloudflare Worker, §1)
├── wrangler.toml                nombre, punto de entrada y despliegue (wrangler@3)
└── src/index.mjs, ficha.mjs, yahoo.mjs   manejador GET (?t, ?sec, ?yahoo) y logica pura (ASCII puro)
README.md                        resumen para la portada de GitHub
diseno_funcional.md              este documento hermano: el porque (con referencias)
diseno_informatico.md            este documento
CLAUDE.md                        normas de este proyecto para Claude Code (web estatica en JS +
                                  proceso semanal en Python)
```

Proceso semanal de solvencia (§6), fuera de `docs/`:

```
principal.py                     coordinador (opciones en §6.1)
ejecutar.bat / _python_env.bat   lanzador y deteccion del Python del entorno finvizanalysis
actualizar_entorno.py            crea/actualiza el entorno conda e instala Chromium dentro (§9)
entorno.yml                      dependencias del entorno conda
pyproject.toml                   configuracion de pytest
config/configuracion.yml         configuracion versionada, sin secretos (§10)
config/configuracion_ue.yml      la del modo UE: mismas claves, otros valores (§14.2)
modulos/
├── configuracion/               configuracion.yml + secretos.yml
├── universo/                    cartera de iShares IWV -> tickers del Russell 3000; indices_ue.csv de
│                                 bolsa -> tickers UE; sectores.py: sector de Finviz de cada empresa (§8);
│                                 sectores_ue.py genera docs/sectores_ue.csv (§14.3)
├── lector/                      interfaz Lector, LectorPlaywright y Chromium dentro del entorno
├── ejecucion/                   decision diaria, lotes, tope del lanzamiento, repesca y estado JSON
├── registro/                    traza del ciclo en el log (CICLO ..., TICKER ...), §6.3
├── bd/                          interfaz Repositorio (MariaDB y memoria)
├── analisis/                    diff_*, estadisticas, top/bottom y correlaciones
├── informe/                     adjunto HTML y cuerpo del email
├── email/                       envio SMTP
├── espacio/                     tamano en disco
└── entorno/                     progreso de actualizar_entorno.py (pasos, latido, solver libmamba), §9
sql/crear_solvencia.sql          schema y tabla (§7)
planificacion/                   envoltorios de Task Scheduler (run_solvencia_auto.bat y, del modo UE,
                                  run_solvencia_ue_auto.bat) y comandos schtasks (§11)
permanentes/                     universos (russell3000_bruto.csv e indices_ue.csv, fuera de git)
volatiles/                       vacia en el repositorio (los datos van a C:\finvizanalysis)
tests/
├── precio.test.js               marca data-precio (web)
├── apoyo.py, conftest.py        lector y reloj falsos, configuracion de prueba
├── test_modo_ue.py              configuracion, universo, sectores y enlaces del modo UE (§14.5)
└── test_*.py                    pytest del proceso semanal (§9)
```

Los CSV de `docs/` usan **`|` como separador** (no coma) y tienen una línea de cabecera.

`logica.js` se carga en `index.html` **antes** que `yahoo_ue.js` y este antes que `app.js` (variables globales compartidas, sin módulos ni bundler) y además expone sus funciones vía `module.exports`, protegido por `if (typeof module !== "undefined")`, para poder testearlas con Node sin afectar al navegador (donde `module` no existe).

La web no usa `modulos/`, `sql/` ni `permanentes/`: son del proceso semanal. Ver `CLAUDE.md` para el reparto entre las dos partes.

## 3. Flujo de ejecución (comparación multi-ticker)

0. Entrada alternativa por URL: si la página se abre con `?tickers=AAA,BBB,CCC`, `app.js` precarga ese valor en el campo "Ticker de empresas" y lanza la comparación sola en cuanto termina `loadScreeners()` (con el screener por defecto, `SCREENER_POR_DEFECTO = "solventes"`), sin esperar un clic en "Comparar". Es el mecanismo que usa el email resumen de [DIIA](https://github.com/carlostechinnovation/diia) para enlazar su tabla de Selección del día ya calculada. Si además llega `?escenario=texto`, `app.js` lo escribe (con `textContent`, nunca como HTML) en el `<h2 id="escenario">` bajo el título y lo hace visible; sin el parámetro, el subtítulo queda oculto. Los emails de [bolsa](https://github.com/carlostechinnovation/bolsa) (modo futuro) y DIIA lo rellenan con `BolsaML - {fecha}` y `DIIA - {fecha}`, la misma fecha que muestra la cabecera de cada email. El parámetro opcional `?excluir_sectores=energy,financial` marca esas casillas de "Excluir sectores" al cargar la página (`parseaSectoresExcluidos` en `logica.js`: códigos de `SECTORES_FINVIZ`, separados por comas, sin distinguir mayúsculas y sin duplicados). Los códigos desconocidos se ignoran, y `avisaSectoresDesconocidosURL` los anota en el log al cargar y al empezar cada comparación, porque `runComparison()` vacía el log. Funciona con o sin `?tickers=`. El parámetro `?mercado=ue` cambia la fuente de las fichas a Yahoo (modo UE, §14.1); sin él, o con `?mercado=eeuu`, todo es como se describe aquí.
   - **Lectura automática.** Bolsa abre este mismo enlace con un navegador sin ventana antes de enviar su email FUTURO, para registrar las empresas con 16 puntos o más. Para que no tenga que interpretar textos de la página, `app.js` deja marcas que el usuario no ve: `document.body.dataset.comparacion` vale `en_curso` al empezar `runComparison()` y `terminada` al acabar todas las descargas (también si hubo un error), `document.body.dataset.bloqueoProxy` vale `1` si r.jina.ai bloqueó algún dominio durante la comparación (`0` si no), y cada celda de la fila de puntos lleva `data-ticker`, `data-puntos` (número), `data-sin-ficha` (`1` si la ficha de Finviz falta o sigue pendiente), `data-dilucion` (`ok`, `alerta`, `sin_datos` o `pendiente`: `estadoDilucion` en `logica.js`) y `data-motivo` (por qué falta la ficha, el mismo texto que agrupa `anunciaFin`, p. ej. `timeout 30s (tras 4 intentos)` o `Finviz no reconoce el ticker`; vacío si hay ficha). Con `data-motivo` bolsa explica en su email por qué una empresa salió sin datos y relee solo esas empresas (repesca). Con esta última marca bolsa también oculta las empresas con alerta de dilución en el Adjunto 5 de ese email y señala las que no se han podido verificar, que en puntos valen igual que las que no diluyen. La casilla lleva además `data-precio`: el campo `Price` de la ficha de Finviz (`logica.js:textoPrecio`, p. ej. `354.2`; vacío sin ficha). Lo lee el proceso semanal de solvencia (§6.2) para guardar el precio junto a los puntos.
1. El usuario escribe uno o varios tickers separados por comas en el campo "Ticker de empresas" y elige un screener (o pega una URL).
2. `leeTickers()` (`app.js`) separa por comas, recorta espacios, pasa a mayúsculas y elimina duplicados y vacíos.
3. `leeFiltrosScreener()` extrae los códigos de filtro del parámetro `f=` de la URL del screener.
4. Para **cada ticker** se encolan sus tareas (`Promise.all`), que la cola del proxy despacha al ritmo permitido (§1). Antes, `conCache` mira la caché local (§1): si la ficha o la dilución del ticker tienen menos de 20 minutos (y la URL no trae `?sin_cache`), se usan sin llamar al proxy; si no, se descargan como sigue y, si salen bien, se guardan:
   1. `descargaDatos(ticker)`: descarga la tabla de fundamentales y la cabecera de la ficha de Finviz (con `X-Target-Selector` y, si Jina responde 422, la página completa), la parsea (`docs/logica.js:extraeDatosMarkdown`) y extrae el sector (`extraeSector`). El sector se guarda en `resultadosPorTicker[ticker].sector`: `undefined` mientras está pendiente y `null` si la ficha falla o no lo trae (la página completa sin selector no lo trae).
   2. `compruebaDilucion(ticker)`: resuelve el CIK del ticker en SEC EDGAR (`resuelveCIK`; el fichero completo ticker→CIK se descarga **una sola vez** y se cachea la *promesa*, no el resultado: cachear un objeto vacío mientras llegaba la descarga hacía que todos los tickers menos el primero salieran como "no encontrado") y busca una comparación de acciones en circulación (`buscaDilucionSEC`), probando las etiquetas XBRL de `XBRL_TAGS_SHARES` **hasta encontrar una reciente y coherente** (`docs/logica.js:calculaDilucion` con la fecha de hoy: un solo dato por fecha, el del informe presentado más tarde según el campo `filed` (`ultimoDatoPorFecha`: tras un split, los informes posteriores reexpresan las fechas antiguas ya ajustadas; caso IESC en diseno_funcional §6.2); último dato de hace menos de `ANTIGUEDAD_MAX_DILUCION_DIAS = 550` días, sin ceros y sin caídas de más del 90 %, que son errores de escala del XBRL). Si el resultado es una alerta, `descuentaSplits` pide el gráfico de Yahoo (`urlGraficoYahoo`, que el Worker ya admite: no hay que volver a desplegarlo) y `logica.js:calculaDilucionConSplits` repite el cálculo con las cifras ajustadas por los *splits*. Es una petición más solo para esas empresas; `peticionesEstimadas` no la cuenta.
   3. Ninguna de las dos llamadas lanza excepción hacia arriba: un fallo en un ticker (Finviz caído, ticker no listado en SEC, etc.) se registra en el log y ese ticker queda marcado como "sin datos" para Finviz y/o sin alerta de dilución, **sin bloquear a los demás tickers**.
   4. Cada vez que termina una descarga se **repinta la tabla** (`repinta()`) con lo que haya llegado: las celdas pendientes muestran `(descargando)` / `(pendiente)`. Con 55 tickers la comparación completa tarda unos 7-10 minutos, marcados por el cupo del proxy; el progreso y el balance final van al log.
5. `pintaMultiTicker(comparacion)` construye la tabla a partir del estado guardado en `comparacionActual` (`{ tickers, filtros, resultadosPorTicker, descripciones }`):
   0. `separaComparacion` → `logica.js:separaPorSector` aparta las empresas cuyo sector está marcado en "Excluir sectores" (`leeSectoresExcluidos`). Una empresa con sector pendiente o desconocido sigue visible. Los pasos siguientes trabajan solo con las visibles: las ocultas no tienen columna, ni puntos, ni marcas `data-*`.
   1. `ordenaFiltros` (orden económico de `ORDEN`) y `evaluaTabla` → `evaluaFiltro`, que da el texto, el estado `ok`/`nok`/`na`, el valor numérico de cada casilla y dos marcas:
      - `sinFicha`: descarga pendiente o fallida.
      - `patrimonioNegativo`: `hayPatrimonioNegativo`, es decir, `Book/sh` < 0 o ratio negativo en Debt/Eq o LT Debt/Eq. En ese caso la casilla pasa a `nok` con el texto `(patrimonio negativo)`.

      Si la última sesión de Nueva York fue media sesión (`esTrasMediaSesion`, calculada una vez al empezar y guardada en `comparacionActual.mediaSesion`), un `sh_relvol_o0.5` que incumple pasa a `ok` (diseno_funcional §7.6).
   2. `calculaPuntosPorTicker` → `puntosEmpresa` → `puntosCasilla` aplica `PESOS_FILTROS`, la matriz de pesos que prima la solvencia (diseno_funcional.md §7), en este orden:
      - `sinFicha` → 0;
      - patrimonio negativo → `incumple` (peor tramo);
      - N/A → `na`;
      - con `tramos` → `puntosTramo` (primer tramo cuya comparación `op`/`limite` se cumple);
      - si no (P/S, Rel Volume y ATR, los únicos sin tramos) → `cumple` / `incumple`.

      Al total se suma `PUNTOS_ALERTA_DILUCION` (−99) si `hayAlertaDilucion`, y `puntosEmpresa` lo redondea a 2 decimales: sumar pesos como 0,35 deja restos de coma flotante que se verían en la casilla y en `data-puntos`. Todo en `logica.js`, sin DOM. Es una sola función genérica porque todos los criterios siguen la misma lógica: para cambiar un peso o un tramo basta con editar `PESOS_FILTROS`. Los tests comprueban que cada filtro soportado tiene pesos, que los tramos siguen alineados con la condición del screener, que "mucho" vale casi el doble que "poco" fuera de la solvencia y que el máximo es 26,31.
   3. `ordenaTickers(tickers, puntos, criterioOrden)` decide el orden de las columnas: `ORDEN_ENTRADA` (el del textbox) u `ORDEN_PUNTOS` (de más a menos puntos; a igualdad, orden de entrada). Devuelve una lista nueva: el orden de entrada nunca se modifica.
   4. Pinta, con ese orden de columnas:
      - Cabecera dinámica (`pintaCabecera`): `Filtro | Condición Screener | Descripción` + una columna por ticker.
      - Fila `Orden entrada` (`pintaFilaOrdenEntrada`, clase `.fila-orden`, gris claro): posición 1, 2, 3… de cada ticker en el textbox, contando también las empresas ocultas. Solo si `hayVariasEmpresas` (2 o más visibles).
      - Fila `Orden por filtros cumplidos` (`pintaFilaPuntos` → `celdaPuntos`, clase `.fila-puntos`; "Condición Screener" vacía y "Descripción" = `Puntos`): los puntos de cada ticker, con el sufijo `(poco)` por debajo de `PUNTOS_MINIMOS_COMPRA` = 16 (`logica.js:textoPuntos`), clase `.pocos-puntos` (gris claro, `logica.js:clasePuntos`) en ese mismo caso y los atributos `data-*` del paso 0.
      - Fila de dilución (`pintaFilaDilucion` → `celdaDilucion`, con la columna Descripción vacía): verde (`.ok-1`) por debajo del umbral, rojo oscuro y negrita (`.nok-4` y `.dilucion-alerta`) con `ALERTA POR DILUCIÓN: +XX% en 1 año` si lo supera, rojo claro (`.nok-1`) con `(SIN DATOS: ver a mano)` (`TEXTO_DILUCION_SIN_DATOS`) si no hay datos en SEC EDGAR, y naranja (`.na`) con `(pendiente)` mientras no han llegado.
      - Fila `Sector` (`pintaFilaSector` → `celdaSector`, sin color): el nombre del sector de Finviz (`nombreSector`), `(desconocido)` si no se conoce y `(pendiente)` en naranja mientras no ha llegado la ficha.
      - Una fila por filtro (`pintaFilaFiltro`): el valor va **dentro** de la celda de su ticker y el color (verde `.ok-N` / rojo `.nok-N` / naranja `.na`) indica `CUMPLE` / `INCUMPLE` / `N/A`, y `N` (1 a 4) la intensidad. La clase la decide `logica.js:claseCasilla`, y el nivel, `logica.js:nivelGrado`, que lo lee de los tramos de `PESOS_FILTROS` sin repetir límites (regla en `diseno_funcional.md` §7.8). Un `INCUMPLE` en los filtros de `FILTROS_CRITICOS` (LT Debt/Eq y Market Cap) añade la clase `.critico` (borde oscuro y negrita).
6. Botones **Orden entrada** / **Orden por filtros cumplidos** (`#botonesOrden`, bajo "Comparar"): `actualizaBotonesOrden()`, al que llama `repinta()`, los muestra solo con 2 o más tickers visibles y marca el activo (`.activo`, `aria-pressed`). Al pulsar uno, `seleccionaOrden(criterio)` cambia `criterioOrden` y llama a `repinta()`: la tabla se recarga reordenando las columnas **sin volver a descargar nada**. El criterio elegido se mantiene durante las descargas en curso y en las siguientes comparaciones de la sesión (por defecto, orden de entrada).
7. Filtro **Excluir sectores** (`<fieldset id="sectoresExcluidos">` en `index.html`): `app.js` crea al cargar una casilla por cada entrada de `SECTORES_FINVIZ` (`logica.js`), la lista estática de los 11 sectores del screener de Finviz, tomada de finviz.com el 2026-11-24. No se consulta Finviz en cada ejecución, y la lista vive en un solo sitio. Todas salen sin marcar, salvo las del parámetro `?excluir_sectores=` (paso 0). Al marcar o desmarcar una, `cambiaSectoresExcluidos()` llama a `repinta()`, que recarga la tabla **sin volver a descargar nada**, y `anunciaExclusiones()` anota en el log qué empresas quedan ocultas. El mismo resumen se escribe al final de cada comparación si hay algún sector marcado. Si se cambia durante las descargas, cada empresa desaparece al llegar su sector.

La web no tiene ejecución programada ni tareas en segundo plano: todo ocurre **bajo demanda**, al pulsar "Comparar" o al abrir un enlace con `?tickers=`. La única planificación es la del proceso semanal (§11).

## 4. Instalación y uso en local

No requiere instalación de dependencias para usar la app (JS puro, sin build). Para desarrollarla o correr los tests sí hace falta Node.js (usado: v20).

```bash
# Servir la app (abrir index.html como file:// falla al cargar los CSV)
cd docs
python -m http.server 8000
# http://localhost:8000

# Tests unitarios de la logica pura (raiz del repo)
npm test
```

`package.json` no declara dependencias: `npm test` solo invoca `node --test tests/`, el test runner incorporado en Node desde la v18, que ejecuta todos los `tests/*.test.js`. Sin DOM ni red: la lógica de puntuación y orden está en `logica.js` precisamente para poder probarla así; `tests/orden.test.js` comprueba además, leyendo los ficheros, que los botones de orden están en `index.html`, que no queda rastro de `#resumen`, que la dilución sin datos sale en rojo con `(SIN DATOS: ver a mano)`, que existen las marcas `data-*` de lectura automática y que `app.js` / `logica.js` siguen en ASCII puro. `tests/sectores.test.js` prueba la exclusión de sectores, con una respuesta real de `r.jina.ai` para XOM, recortada. `tests/cache.test.js` prueba la caché local con un `localStorage` falso y un reloj manual: vigencia hasta 20 minutos sin incluir, purga, almacén lleno o que lanza `SecurityError`, `?sin_cache` y la estimación de peticiones sin lo que ya está en caché. `tests/yahoo_ue.test.js` prueba la lógica del modo UE (§14.5).

### Añadir un screener nuevo

Añadir una línea a `docs/urls_screeners_finviz.csv`:

```
nombre_del_screener|https://finviz.com/screener.ashx?v=111&f=cap_midover,fa_pe_u20
```

La app solo mira el parámetro `f=` de la URL; el resto (`v`, `o`, `p`, `ft`) se ignora.

## 5. Limitaciones técnicas conocidas

- **Dependencia de un proxy de terceros (`r.jina.ai`).** Solo es el respaldo del proxy propio, en los dos mercados. Si está caído o cambia el formato de salida, la descarga falla aunque se reintente. Su cupo (20 peticiones/minuto por IP) fija la duración de una comparación grande: no se puede acelerar sin una clave de pago, que no puede ir en una web pública. Además, Jina puede **bloquear temporalmente el acceso anónimo a finviz.com para todos sus usuarios** por el abuso de un tercero (HTTP 403 `AbuseAlleviationError`, ver [§1](#1-arquitectura)). Mientras dure no hay ninguna ficha disponible; la página solo puede explicarlo en el log e indicar cuándo relanzar. Otros proxys CORS gratuitos probados ese mismo día (corsproxy.io, allorigins, codetabs, cors.lol) tampoco servían: daban 401, timeout, 522 y 429. Vueltos a probar el 2026-12-22: corsproxy.io y cors.lol piden clave de pago, corsfix exige registrar el dominio, y allorigins, codetabs y whateverorigin estaban caídos. Ese día Jina encadenó cinco bloqueos de finviz.com de una hora cada uno (de 19:40 a 06:33, hora de Madrid), no de 15 minutos. Por eso existe el proxy propio (§1).
- **El parseo de Finviz es frágil por naturaleza.** Se basa en el texto renderizado de la ficha; cualquier cambio de maquetación puede romperlo. El umbral de 8 campos reconocidos (`MIN_CAMPOS_VALIDOS`) existe para detectarlo y avisar en vez de dar resultados falsos. Pedir la tabla por su selector CSS (`.snapshot-table2`, junto con `.quote-header_category` para el sector) evita depender de qué parte de la página considere `r.jina.ai` el contenido principal, pero ata la descarga a ese nombre de clase. Si Finviz lo cambia, cada ficha cuesta una petición más (el plan B sin selector) hasta que se actualice `SELECTOR_FICHA_FINVIZ`, y además vuelve a aparecer el riesgo de que Jina se quede solo con las noticias. Si lo que cambia es `.quote-header_category`, la tabla sigue llegando pero sin sector: las empresas salen con sector `(desconocido)` y "Excluir sectores" deja de ocultarlas.
- **El JSON de SEC EDGAR llega envuelto, cuando va por Jina,** en metadatos que añade `r.jina.ai` (`Title:`, `URL Source:`, `Markdown Content:`) porque ese proxy está pensado para HTML, no para JSON. `logica.js:extraeJSON` extrae el primer objeto `{...}` de la respuesta en vez de asumir que el cuerpo entero es JSON limpio; si el proxy además reformatea el contenido interno del JSON, el parseo puede fallar igualmente (se degrada sin romper el resto de la comparación).
- **Codificación ASCII pura en `app.js` y `logica.js`.** Los acentos y símbolos van como escapes `\uXXXX` dentro de las cadenas, para que ningún editor los corrompa al guardar en otra codificación. Al editar estos ficheros a mano hay que mantener esa convención.
- **La web solo tiene una caché de 20 minutos, no un histórico** (§1). Repetir una comparación antes de 20 minutos no gasta peticiones; pasado ese tiempo se descarga todo otra vez. El precio y los criterios técnicos que salen de la caché pueden ir hasta 20 minutos por detrás de los de Finviz; el log indica la hora de cada dato reutilizado, y `?sin_cache` fuerza datos recién descargados. La caché es por navegador: otro equipo u otro navegador descargan aparte, y borrar los datos del sitio la vacía. La evolución semanal de cada empresa la guarda el proceso semanal (§6).
- **El proxy propio depende de Cloudflare y de que Finviz, la SEC y Yahoo lo acepten.** El plan gratuito de Workers admite unas 100.000 peticiones al día: de sobra para el ciclo semanal (de 5.000 a 10.000: una ficha y de 1 a 3 peticiones a la SEC por empresa) y el uso manual. Si se agotan, o si Finviz, la SEC o Yahoo empezaran a rechazar las peticiones desde la red de Cloudflare, se vuelve a ir por Jina, como antes. Si se borra o caduca el secreto `SEC_USER_AGENT`, la SEC vuelve a ir por Jina. El Worker es público, como la web, y no lleva límite por IP: alguien podría gastar el cupo diario, pero no generar coste, porque el plan gratuito no cobra.
- **Coste por ticker.** Cada ticker cuesta 1 petición a Finviz y de 1 a 3 a SEC EDGAR (más una única para el mapeo ticker→CIK), salvo lo que ya esté en la caché local. La cola evita el 429, pero el tiempo total crece lineal con el número de tickers: por el proxy propio, de 1,2 a 2,4 s por petición (espera al azar más la respuesta), es decir, de 5 a 17 minutos por lote de 100.
- **Tickers que Finviz no cubre.** Algunas clases de acción cotizan pero no tienen ficha en Finviz (p. ej. `RUSHB`: `finviz.com` responde 404; sí existe `RUSHA`). Se muestran como "sin datos" tras un único intento.
- **Modo UE.** Sus limitaciones propias (servicios no oficiales de Yahoo, página de seguimiento, cálculos en dos lenguajes) están en la §14.6.
- **Empresas con varias clases de acción** suelen salir `(SIN DATOS: ver a mano)` en dilución: informan las acciones por clase (dato dimensional) y la API `companyconcept` de la SEC solo devuelve los datos sin dimensión.

## 6. Proceso semanal de solvencia (backend)

Es un proceso Python separado de la web. Se lanza todas las noches a las 23:00 (hora de Madrid) y cada lanzamiento decide si empieza el ciclo de la semana, reanuda uno cortado o no hace nada. Cada ciclo abre la web con Chromium sin ventana (Playwright), en lotes de 100 tickers del Russell 3000, lee los puntos y el precio de cada empresa, los guarda en MariaDB y, al terminar, envía un email con el resumen y el detalle. El porqué de cada decisión está en [diseno_funcional.md §9](diseno_funcional.md#9-evolución-semanal-de-la-solvencia-de-todo-el-russell-3000).

```
Task Scheduler (diaria 23:00, hora de Madrid, SYSTEM)
  -> planificacion/run_solvencia_auto.bat -> ejecutar.bat -> principal.py
       universo   (permanentes/russell3000_bruto.csv, cartera de iShares IWV)
       lotes de 100 -> Chromium sin ventana -> https://carlostechinnovation.github.io/finviz_analysis/?sin_cache=1&tickers=...
                         (la web pide las fichas y la SEC al proxy propio; §1)
                      <- marcas data-* de la fila de puntos (§3 paso 0)
       MariaDB  finvizanalysis.solvencia  (fecha, ticker, puntos_solvencia, precio)
       log      C:\finvizanalysis\volatiles\logs\finvizanalysis.log   (traza del ciclo: decide la reanudacion, §6.3)
       estado   C:\finvizanalysis\data\ejecuciones\<fecha>.json   (lotes y tiempos, solo para el informe)
       informe  C:\finvizanalysis\data\informes\   (adjunto HTML + cuerpo del email)
       email    SMTP (bloque 'email' de secretos.yml, el de bolsa)
```

Stack, el mismo que bolsa salvo la parte web: Python 3.11 (entorno Conda `finvizanalysis`, `entorno.yml`), pandas, numpy, scipy, SQLAlchemy + PyMySQL, PyYAML, Playwright y pytest. No hay FastAPI, uvicorn ni React, porque la única interfaz es la web estática y el email.

### 6.1. Flujo paso a paso (`principal.py`)

1. **Configuración** (`modulos/configuracion`): `config/configuracion.yml` más el fichero de secretos (§10).
2. **Carpetas y log del lanzamiento**: crea las de `rutas` si faltan.
   - Los nombres de los logs empiezan por `rutas.prefijo_log` (`finvizanalysis`; `finvizanalysis_ue` en el modo UE, §14.2), con `principal.nombre_log`.
   - Cada lanzamiento escribe primero en `C:\finvizanalysis\volatiles\logs\finvizanalysis_lanzamiento.log`, que se vacía en cada arranque. Ahí queda la decisión del paso 4 con su motivo, o el error si algo falla antes de decidir (base de datos, secretos).
   - El log del ciclo, `finvizanalysis.log`, no se toca hasta conocer la decisión.
   - `--comprobar` y `--solo-email` tienen su propio fichero (`finvizanalysis_comprobar.log`, `finvizanalysis_solo_email.log`), también vaciado al arrancar.
   - Se borran además los `finvizanalysis_AAAA-MM-DD.log` que dejaban las versiones anteriores.
3. **Tabla**: `CREATE SCHEMA/TABLE IF NOT EXISTS` (`sql/crear_solvencia.sql`, §7).
4. **Decisión** (`modulos/ejecucion`, `decidir`). Con F = `MAX(fecha)` de la tabla:
   - **Ciclo nuevo**, con la fecha de hoy, si la tabla está vacía o hoy − F ≥ `ciclo.dias` (7). El log del ciclo se vacía (modo `w`) y empieza con `CICLO INICIO fecha=<hoy>`. Si el ciclo F quedó sin terminar, se abandona, y así lo dice el motivo.
   - **Nada que hacer** si entre las 10 últimas líneas del log del ciclo está `CICLO TERMINADO fecha=F`. Sale con 0 sin tocar ese log: si lo vaciara, perdería la marca y la noche siguiente no sabría que el ciclo terminó.
   - **Reanudar el ciclo F** en cualquier otro caso: un error, un reinicio del servidor, el tope del paso 9 o un log que falta. El log sigue escribiéndose detrás (modo `a`) y la primera línea nueva es `CICLO REANUDADO fecha=F tras: <última línea anterior>`.

   La comparación es ≥ 7 para que el ciclo caiga siempre la misma noche de la semana.
5. **Universo** (`modulos/universo`): lee el CSV de iShares, filtra y normaliza (§9.1 del funcional). Prepara también los alias de repesca para las clases partidas (`BFB` → `BF-B`).
6. **Estado y límite** (`preparar_estado`):
   - Al reanudar, se reutiliza el JSON de estado del ciclo con sus lotes (si falta, se crea con la fecha F).
   - El límite del lanzamiento es ahora + `ciclo.duracion_max_horas` (22 h). Un lanzamiento de las 23:00 no empieza lotes después de las 21:00 del día siguiente, así que nunca se solapa con el de esa noche.
7. **Pasada principal** (`Ejecutor.ejecutar`): los tickers del universo sin dato en la fecha del ciclo y que el log no da ya como pedidos en su pasada principal (`registro.tickers_pedidos`, §6.3), en lotes de `lectura.tamano_lote`. Los ya pedidos sin dato (sin ficha, lote fallido) no se repiten aquí, sino en la repesca. Por cada lote:
   1. Espera máxima `min(timeout_max_min, max(timeout_min, timeout_factor · (M·N + 1) / 18))`, con M = `lectura.proxy_peticiones_max_por_ticker` (4; 3 en el modo UE), recortada a lo que quede hasta el límite.
   2. `Lector.leer(url, espera)`: abre `?sin_cache=1&tickers=<lote>` (`url_lote`) y espera a `data-comparacion="terminada"`. Si no termina a tiempo, lee igualmente las casillas.
   3. Guarda las válidas en la base de datos (§6.2) con `INSERT … ON DUPLICATE KEY UPDATE`.
   4. Escribe en el log una línea `TICKER` por cada ticker del lote, con su resultado (§6.3).
   5. Anota el lote en el JSON de estado: inicio, fin, pedidos, guardados, si terminó, si hubo bloqueo y el error si lo hubo. Lo escribe a un `.tmp` y lo renombra, para que una caída no lo deje a medias.
   6. Si hubo bloqueo del proxy, espera `lectura.espera_bloqueo_min`.
   7. Una excepción en un lote (página caída, Chromium) se anota (`ERROR_LOTE`) y no para la ejecución: sus tickers pasan a la repesca.
8. **Repesca**: tras cada pausa de `lectura.repesca_pausas_min` (2 y 4 min), una ronda solo con los tickers que siguen sin dato. Las clases partidas se piden con guion. Si el corte fue durante la repesca, al reanudar se repiten sus rondas, que son cortas.
9. **Tope del lanzamiento**: a partir del límite no se empieza ningún lote. Se escribe `CICLO PARADO fecha=F …` y se sale con 0, sin informe ni email: el siguiente lanzamiento reanuda.
10. **Informe y email** (§8), solo al completar el ciclo:
    - lee toda la tabla y calcula el detalle, las estadísticas y las correlaciones (`modulos/analisis`);
    - escribe el adjunto y el cuerpo en `rutas.dir_informes` y envía el email;
    - escribe la última línea, `CICLO TERMINADO fecha=F email=<resultado>`.

    Con `--max-tickers` esa marca no se escribe, porque es una prueba: el siguiente lanzamiento completa el resto del universo con la misma fecha.
11. **Errores y código de salida**:
    - Un error dentro del ciclo deja el traceback en su log, intenta mandar un email de error y termina el log con `CICLO CON ERROR fecha=F`. La noche siguiente se reanuda (como el envío del email forma parte del ciclo, un fallo de SMTP también se reintenta).
    - Un error antes de decidir queda en el log del lanzamiento.
    - Sale con 0 si todo fue bien, incluido "nada que hacer" y el tope del paso 9; con 1 si hubo un error.

Opciones de `principal.py`, que `ejecutar.bat` reenvía:

| Opción | Qué hace |
|---|---|
| *(ninguna)* | Lanzamiento diario: empieza un ciclo, lo reanuda o no hace nada; email al terminar el ciclo |
| `--sin-email` | Lo mismo sin el envío (el informe queda en `rutas.dir_informes`) |
| `--solo-email` | Rehace el informe de la última fecha de la tabla con su JSON de estado y lo envía, sin descargar nada |
| `--max-tickers N` | Solo los N primeros tickers del universo (pruebas). No da el ciclo por terminado |
| `--comprobar` | Abre la web con los tickers de `lectura.tickers_comprobacion` (AAPL y MSFT; SAP.DE e ITX.MC en el modo UE) y dice si se leen puntos y precio. No toca la base de datos ni el email, y no necesita el fichero de secretos |
| `--url URL` | Usa otra web en vez de `web.url`, por ejemplo `http://localhost:8000/` para probar cambios de `docs/` antes de publicarlos |
| `--config RUTA` | Usa otro `configuracion.yml`: el del modo UE (`config/configuracion_ue.yml`, §14.2) o uno de pruebas con otro schema u otras carpetas |

### 6.2. Lectura de la web (`modulos/lector`)

- **Interfaz `Lector`.** Tiene una implementación real, `LectorPlaywright`, que crea la factoría `crear_lector(config)` según `lectura.lector`. Los tests unitarios usan un lector falso y no salen a Internet; la prueba de humo `tests/test_red.py` sí (§9).
- **Qué se lee.** Las marcas del §3 paso 0: el fin de la comparación, el bloqueo del proxy y, por casilla de la fila de puntos, `data-ticker`, `data-puntos`, `data-sin-ficha`, `data-dilucion`, `data-motivo` y **`data-precio`**. Esta última es el campo `Price` de la ficha de Finviz (`logica.js:textoPrecio`), vacío si no hay ficha.
- **Sin la caché de la web.** `url_lote` añade siempre `sin_cache=1` (§1): el proceso semanal guarda datos recién descargados. Hoy daría igual, porque cada lote abre un Chromium nuevo con el `localStorage` vacío, pero así no depende de cómo se abra el navegador.
- **Qué se guarda.** Solo las casillas *válidas*: con ficha, con puntos numéricos y con la dilución distinta de `pendiente`. Así, con una página que no terminó a tiempo, nunca se guardan unos puntos a los que todavía podría restarse el −99.
- **Dónde está Chromium.** Dentro del entorno Conda (`PLAYWRIGHT_BROWSERS_PATH=0`, `modulos/lector/navegador.py`), igual que en bolsa. La tarea programada corre como SYSTEM, que no vería un Chromium instalado en el perfil de otro usuario.

### 6.3. Traza del ciclo en el log (`modulos/registro`)

El log del ciclo, `finvizanalysis.log`, es junto con la tabla lo que decide cada lanzamiento (§6.1 paso 4). Por eso lleva líneas con un formato fijo, que `modulos/registro` escribe y lee:

| Línea | Cuándo |
|---|---|
| `CICLO INICIO fecha=AAAA-MM-DD` | Primera línea de un ciclo nuevo (el log se acaba de vaciar) |
| `CICLO REANUDADO fecha=AAAA-MM-DD tras: <línea>` | Primera línea de cada reanudación, con la última línea que había |
| `TICKER <t> ronda=<n> <RESULTADO> [detalle]` | Una por ticker pedido, al acabar su lote |
| `CICLO PARADO fecha=AAAA-MM-DD: …` | Se alcanzó el tope del lanzamiento |
| `CICLO CON ERROR fecha=AAAA-MM-DD: …` | Tras el traceback de un error dentro del ciclo |
| `CICLO TERMINADO fecha=AAAA-MM-DD email=<resultado>` | Última línea de un ciclo completo |

`RESULTADO` puede ser:

- `GUARDADO puntos=… precio=…`: se escribe después de guardar, así que el ticker ya está en la tabla;
- `SIN_FICHA motivo=…` (el `data-motivo` de la web);
- `NO_GUARDADO dilucion=… puntos=…`: con ficha, pero sin puntos o con la dilución pendiente;
- `NO_LEIDO`: la página no devolvió la casilla;
- `ERROR_LOTE`: el lote entero falló.

Al reanudar, el punto de partida es:

- los tickers con fila en la fecha del ciclo (la tabla);
- más los que tienen línea `TICKER … ronda=0` dentro de ese ciclo, desde su `CICLO INICIO` o `CICLO REANUDADO`. Las líneas de otro ciclo no cuentan.

La pasada principal sigue con el resto, en el orden del CSV. El JSON de estado (`rutas.dir_ejecuciones`) ya no decide nada: solo guarda las estadísticas del informe (duración de los lotes, bloqueos, errores y tickers pedidos) y el estado de la dilución de cada empresa guardada (`dilucion`: `{ticker: "ok" | "alerta" | "sin_datos"}`), que no va en la tabla. Los JSON anteriores al 2026-12-26 no traen esa clave y se leen igual.

## 7. Base de datos

Schema `finvizanalysis` (`bd.database`; el `mariadb.database` del fichero de secretos se ignora), tabla `solvencia` (`bd.tabla`):

| Columna | Tipo | Contenido |
|---|---|---|
| `fecha` | DATE, PK | Inicio del ciclo semanal (su primer lanzamiento) |
| `ticker` | VARCHAR(16), PK | Ticker como lo pide la web (con guion en las clases: `BRK-B`, `BF-B`) |
| `puntos_solvencia` | DECIMAL(7,2) | Puntos de la web con el screener `solventes`, incluido el −99 por dilución |
| `precio` | DECIMAL(14,4), NULL | Campo `Price` de la ficha de Finviz en la misma lectura |

- **Índices.** Además de la clave primaria `(fecha, ticker)` hay un índice `(ticker, fecha)` para las series por empresa.
- **Volumen.** Unas 2.600 filas por semana, unas 135.000 al año: decenas de MB como mucho.
- **Sin ficha.** Los tickers sin ficha no tienen fila.
- **Acceso.** El código accede por la interfaz `Repositorio` (`modulos/bd`), con dos implementaciones: `RepositorioMariaDB` (producción) y `RepositorioMemoria` (tests). La factoría es `crear_repositorio`.
- **Sin capas Medallion**, por decisión del propietario: una sola tabla con el dato ya elaborado (diseno_funcional §8).
- **Modo UE.** Tabla `finvizanalysis.solvencia_ue`, creada con el mismo `sql/crear_solvencia.sql` (el nombre sale de `bd.tabla`) y con las mismas columnas. Los tickers llevan el sufijo de Yahoo (`SAP.DE`) y el precio es el último cierre del gráfico de Yahoo, en euros. Unas 1.537 filas por semana.

## 8. Informe y email

- **Adjunto** `finviz_analysis_solvencia_<fecha>.html` (`modulos/informe`, `adjunto_html`). Es un HTML autocontenido, con el CSS y el JavaScript embebidos (sin ficheros ni librerías externas), que lleva:
  - `PROYECTO:` (`email.titulo`), `EJECUCIÓN:` (periodo: inicio del primer lote y fin del último, `fecha_hora` → `27-nov-2026 23:00`) y `OBJETIVO:` (`email.objetivo`);
  - la leyenda de diseno_funcional §9.5;
  - los **filtros** de diseno_funcional §9.5 (`_filtros_html`): `<input id="buscar">`, la casilla `solo_solventes` ("Con 16 puntos o más", con `analisis.umbral_puntos`; marcada), la casilla `ocultar_antiguas` (marcada; filas con `data-antigua="1"`, las que `es_antigua` da por anteriores a `Resumen.fecha`) y `<fieldset id="sectoresExcluidos">`, con una casilla por sector de `SECTORES_FINVIZ`, sin marcar. El script `JS_FILTROS` oculta, en cada cambio, las filas que no pasan los cuatro y actualiza el contador `#cuenta`. El buscador compara lo escrito, en mayúsculas, con el principio de `data-ticker` y con cualquier parte de `data-nombre`. Cada fila lleva `data-ticker`, `data-nombre` (el nombre en mayúsculas, vacío si no se conoce), `data-solvente` (`1` si llega al umbral) y `data-sector` (código de Finviz, vacío si no se conoce: nunca se oculta). Los controles llevan `autocomplete="off"` para que, al recargar, vuelvan a los valores de partida. Sin JavaScript (p. ej. en la vista previa de algunos correos) se ven todas las filas;
  - la tabla de DETALLE (`<table id="detalle">`), con las columnas y colores de diseno_funcional §9.5, ordenada por `diff_last_week_puntos` descendente (el orden de `analisis.detalle`). Las columnas sin ningún dato no se escriben (`_con_dato`) y la leyenda las nombra; `diff_last_week_puntos` sale siempre. Cada cabecera lleva un botón: el script `JS_ORDEN` reordena las filas al pincharlo, según el `data-tipo` de la columna (`texto`, que se compara en mayúsculas, `fecha` o `numero`), y marca la columna y el sentido con `aria-sort`, del que sale la flecha por CSS. Las celdas numéricas llevan en `data-v` el valor con 6 decimales porque el texto va redondeado y con coma decimal; sin dato no llevan ni `data-v` ni `style`, para que el fichero pese menos, y `JS_ORDEN` las toma por vacías por su texto. La dilución sale de `Resumen.dilucion` (el JSON de estado, §6.3). Sin JavaScript queda el orden inicial.
    - La celda del nombre lleva `class="nombre"` (`max-width:220px` y `text-overflow:ellipsis`) y el nombre completo en `title`. Una cabecera de más de 30 caracteres lleva `class="larga"` y se parte en varias líneas (`white-space:normal`, 170–230 px): hoy, solo la de la correlación.
    - La correlación se muestra con la cabecera `CABECERA_CORRELACION`; en el código, el detalle y los tests sigue siendo `corr_puntos_precio` (`analisis.COLUMNA_CORRELACION`). `principal.construir_resumen` añade al detalle `corr_n` (pares con dato) y `corr_significativa` (Benjamini-Hochberg) de `Correlaciones.por_ticker`. `estilo_correlacion` usa la escala divergente de los `diff_*` (`_estilo_divergente`), con saturación en ±1, y añade ` *` (`MARCA_SIGNIFICATIVA`) si es significativa. `nota_correlacion` escribe el `title` de la celda: `n = 9 pares; significativa tras Benjamini-Hochberg` o `n = 3 pares (hacen falta 8)`. La tabla va dentro de `<div class="marco">` (`overflow:auto`, `max-height:80vh`), con `white-space:nowrap` en todas las celdas: cada empresa ocupa una línea y, si la ventana es estrecha, aparece la barra horizontal. La cabecera (`position:sticky`) queda fija al desplazarse dentro del marco.

  Pesa unos 2–3 MB con todo el universo.
- **Sector** (`modulos/universo/sectores.py`). `leer_sectores(rutas.universo_csv)` devuelve `{ticker: código de Finviz}` al hacer el informe (también con `--solo-email`) y lo usan el adjunto y las tablas del cuerpo; en MariaDB no se guarda. Sale de la columna `Sector Yahoo` si el universo la trae (UE) y, si no, de `Sector` (GICS, cartera del IWV); `codigo_sector` traduce las dos. `SECTORES_FINVIZ` repite los códigos y nombres de `docs/logica.js`, y un test comprueba que son iguales. Las clases partidas entran con los dos símbolos (`BFB` y `BF-B`), porque la repesca guarda el segundo. Los sectores que no se reconocen se avisan en el log y salen como `(desconocido)`.
- **Nombre** (`modulos/universo/logica.py`). `leer_nombres(rutas.universo_csv)` devuelve `{ticker: nombre}` con la columna `Name` del universo, tal cual (espacios repetidos fuera); `principal.sectores_y_nombres` lee los dos mapas para el informe. Las clases partidas entran también con el símbolo de la repesca: `con_alias_clase` es la función que comparten el sector y el nombre. Va en el adjunto y en las tablas del top y el bottom (`Resumen.nombres`); en MariaDB no se guarda.
- **Asunto** (`asunto`): `SOLVENCIA - <mercado> - Puntos <n_con_puntos> empresas (<dd-mmm-aaaa>)`, con la fecha del ciclo (`fecha_corta`, meses en español abreviados: `ene`…`dic`). El mercado sale de `email.mercado` (`EEUU`, también por defecto si falta la clave; `UE` en el modo UE), con `principal.mercado`. El aviso de fallo (`principal.avisar_error`) usa `asunto_error`: `SOLVENCIA - <mercado> - ERROR en el proceso de solvencia`. Hasta el 2026-12-02 los asuntos no llevaban el mercado, y el del aviso de fallo era `finviz_analysis - ERROR en el proceso de solvencia`.
- **Cuerpo**: el resumen ejecutivo de diseno_funcional §9.6, en HTML (`cuerpo_html`) y en texto plano (`cuerpo_texto`). Los dos empiezan por el mismo encabezado (`campos_encabezado`: `Proyecto:` con `email.titulo` y `Objetivo:` con `email.objetivo`; en HTML, con la letra del email y las etiquetas en negrita; en texto plano, seguido de una línea en blanco) y siguen con la misma lista de secciones (`secciones_resumen`: `Seccion` con título, texto y `Vineta`s; una viñeta puede llevar una tabla debajo), así que no pueden contar cosas distintas. En texto plano, las filas de las tablas van sangradas y separadas por ` | `. Se guarda también en `email_<fecha>.html`.
  - Las estadísticas de puntos (`analisis.estadisticas_puntos`) y el top y bottom (`analisis.movimientos`) solo cuentan las empresas con `puntos >= analisis.umbral_puntos` en la última ejecución (diseno_funcional §9.6). `movimientos` devuelve además `entran`, `salen` y `saltos`, de todas las empresas con dato en las dos últimas; los escribe `_vinetas_cruces_y_saltos`.
  - En las tablas del top y el bottom, el ticker es una celda `Enlace` (texto y URL): en HTML sale como `<a>` a la plantilla `email.url_ficha` (`https://finviz.com/stock?t={ticker}&p=w`; la de Yahoo en el modo UE; `enlace_ficha`) y en texto plano solo como el ticker. El texto "sin ficha en …" usa `email.fuente_ficha` (`Finviz` o `Yahoo`).
  - En el adjunto, cada ticker enlaza a la web con esa empresa (`url_web_tickers`, que añade `tickers=` con `&` si `web.url` ya trae `?mercado=ue`).
- **Envío** (`modulos/email`): SMTP con STARTTLS y las credenciales del bloque `email` de secretos.yml (las de bolsa). Los destinatarios salen del bloque opcional `finvizanalysis: destinatarios` si existe; si no, de `email.destinatarios`. La estructura MIME es `multipart/mixed` → [`multipart/alternative` (texto, HTML), adjunto `text/html` en base64].
- **Desactivar el envío**: `email.activar: false`, en `configuracion.yml` o en el bloque `email` de secretos.
- **Reenvío**: `--solo-email` reenvía el último informe.

## 9. Entorno, instalación y tests del proceso semanal

```bat
:: Una vez por equipo: copiar el universo, que git no trae (§10.2). Si el equipo no tiene bolsa, descargarlo de iShares
copy C:\DATOS\GITHUB\bolsa\permanentes\russell3000_bruto.csv C:\DATOS\GITHUB\finviz_analysis\permanentes\
:: Y, para el modo UE (§14.4), el universo de BOLSA UE
copy C:\DATOS\GITHUB\bolsa\permanentes\indices_ue.csv C:\DATOS\GITHUB\finviz_analysis\permanentes\

:: Una vez por equipo (y tras cambiar entorno.yml), con el Python 'base' de Conda:
python actualizar_entorno.py

:: Comprobar que la web se lee (sin BD ni email)
ejecutar.bat --comprobar

:: Prueba corta sin email
ejecutar.bat --max-tickers 5 --sin-email

:: Lanzamiento como el de la tarea diaria (empieza, reanuda o no hace nada)
ejecutar.bat
```

`actualizar_entorno.py`:

1. Crea o actualiza el entorno `finvizanalysis` con `entorno.yml`.
2. Instala Chromium de Playwright dentro del entorno.
3. Comprueba que se importa cada dependencia y que Chromium arranca.
4. Guarda la ruta del Python en `config/python_exe.txt` (no versionado), que es lo que lee `_python_env.bat`.

Progreso visible (`modulos/entorno/progreso.py`, el mismo fichero que `soporte/entorno/progreso.py` de bolsa; `tests/test_entorno_progreso.py` comprueba que coinciden). Con el solver `classic`, "Solving environment" estaba muchos minutos sin escribir nada y parecía colgado. Por eso:

- conda se lanza con `--solver libmamba` si lo ofrece, sin tocar su configuración global. `--solver classic` vuelve al anterior.
- Los pasos van numerados y con su duración, y al final sale un resumen.
- Mientras conda o `playwright install` trabajan, cada 30 s sale una línea con la hora y lo que lleva.
- `--detalle` añade el registro de conda (`-v`).

Conda solo resuelve `python` y `pip`; el resto llega por pip. Resolver más paquetes con conda agotaba la memoria del equipo de desarrollo.

Tests:

```bash
npm test                                   # web: node --test tests/*.test.js
python -m pytest                           # proceso semanal: tests/test_*.py, con la prueba de humo con red (tests/test_red.py)
FINVIZ_TEST_RED=0 python -m pytest         # sin la prueba con red (p. ej. sin conexion)
FINVIZ_TEST_RED_URL=http://localhost:8000/ python -m pytest tests/test_red.py   # contra la web local
FINVIZ_TEST_MARIADB=1 python -m pytest     # incluye la integración con MariaDB (schema finvizanalysis_test, se borra al final)
```

Los tests de pytest cubren:

- el universo y la traducción de sectores (GICS y Yahoo) a los de Finviz;
- la interpretación de las marcas;
- la **prueba de humo con red** (`test_red.py`, activa por defecto; `FINVIZ_TEST_RED=0` la desactiva). Con `lectura.tickers_comprobacion`, exige tres cosas: que el proxy propio devuelva la ficha con CORS (en la UE, las estadísticas de Yahoo); que la web, en los dos mercados y abierta como la abre el proceso semanal, dé puntos, precio y dilución de todos, con todas las fichas y la SEC por el proxy propio (la dilución es obligatoria: si sale "sin datos", falla); y que el respaldo por Jina (`?sin_proxy_propio`) también funcione. Antes ninguna prueba tocaba la red, y por eso el bloqueo de Jina del 2026-12-22 no hizo fallar ninguna. Mientras Jina bloquee finviz.com, la tercera falla: la web sigue funcionando, pero sin respaldo. `FINVIZ_TEST_RED_URL` prueba una web local antes de publicarla;
- la decisión diaria, los lotes, el tope del lanzamiento, la repesca, los bloqueos y la reanudación, con reloj y lector falsos;
- la traza del log (`test_registro.py`) y el lanzamiento de principio a fin (`test_lanzamiento.py`): ciclo nuevo, nada que hacer, reanudación tras un corte y error;
- los `diff_*`, la tolerancia, el top y el bottom, los cruces del umbral y los saltos, Spearman y Benjamini-Hochberg;
- los formatos, colores, filtros y orden del informe; los filtros y el orden al pinchar en la cabecera se prueban también en el Chromium del entorno, abriendo un adjunto de prueba (el test se salta si no está instalado);
- la configuración y el email;
- la división en sentencias de `sql/crear_solvencia.sql`, sin MariaDB (`test_bd_sql.py`): un `;` dentro de un `COMMENT` no corta la sentencia;
- el modo UE (`test_modo_ue.py`, §14.5);
- el guardián de secretos del repositorio público (§12).

## 10. Configuración

`config/configuracion.yml` se versiona y no lleva secretos. Cada clave está comentada en el propio fichero. `config/configuracion_ue.yml`, la del modo UE, tiene las mismas claves con otros valores (§14.2):

- **`rutas`**: carpetas de datos (`C:\finvizanalysis\…`, fuera del repositorio), prefijo de los logs (`prefijo_log`), universo (`permanentes\russell3000_bruto.csv`; las rutas relativas parten de la raíz del repositorio) y fichero de secretos.
- **`bd`**: schema y tabla.
- **`web.url`**: la web publicada.
- **`lectura`**: tamaño de lote, esperas, cupo del proxy (con las peticiones máximas por empresa), repesca, bloqueo y tickers de `--comprobar` (`tickers_comprobacion`).
- **`ciclo`**: días del ciclo (7) y tope de horas por lanzamiento (22).
- **`analisis`**: umbral 16, máximo 26,31, saturación de los `diff_*`, salto en puntos que se avisa (`aviso_salto_puntos`, 5), tolerancia, top N y parámetros de la correlación.
- **`email`**: activación, mercado del asunto (`mercado: EEUU`, §8), título, objetivo y la ficha a la que enlazan los tickers (`url_ficha`, `fuente_ficha`).

### 10.1. Secretos

Es el mismo fichero que bolsa, `C:\bolsa\secretos\secretos.yml` (`rutas.dir_secretos`), y solo se lee. Bloques que usa:

- **`mariadb`**: `user`, `password`, `host` y `port`. `database` se ignora.
- **`email`**: `smtp_host`, `smtp_port`, `usuario`, `password`, `destinatarios` y `activar`.
- **`finvizanalysis`** (opcional): `destinatarios` propios.

Las credenciales quedan en claves internas (`_bd`, `_email`) que nunca se escriben en logs, informes, estados ni en la base de datos.

### 10.2. Universo

En ishares.com, en la página del ETF **iShares Russell 3000 (IWV)**, descargar "Detailed Holdings and Analytics" (CSV) y guardarlo, tal cual, como `permanentes\russell3000_bruto.csv`. Es el mismo fichero que bolsa (`bolsa\permanentes\russell3000_bruto.csv`). No se versiona (`.gitignore`): es contenido de BlackRock y el repositorio es público. Por eso `git pull` no lo trae y hay que copiarlo a mano en cada equipo nuevo (§9). Sin él, el lanzamiento falla antes de abrir la web, con `FileNotFoundError` y email de error, y no escribe nada en la tabla. Conviene renovarlo cada trimestre, tras la reconstitución del índice.

**Modo UE.** `permanentes\indices_ue.csv` es el universo de BOLSA UE, que bolsa sí versiona (`bolsa\permanentes\indices_ue.csv`, 1.537 empresas). Aquí también queda fuera de git y se copia a mano (§14.4). Si bolsa lo cambia, se copia de nuevo y se regenera `docs/sectores_ue.csv` (§14.3).

## 11. Planificación

Dos tareas diarias, como SYSTEM y en hora local del servidor (Madrid): la de EE. UU. a las 23:00 y la del modo UE a las 12:00. Se crea en PowerShell o CMD **como administrador**. Los comandos están también en `planificacion/windows_planificacion.txt`:

```powershell
schtasks /delete /tn "FinvizAnalysis_Solvencia_Semanal" /f
schtasks /create /tn "FinvizAnalysis_Solvencia_Diaria" /tr "C:\DATOS\GITHUB\finviz_analysis\planificacion\run_solvencia_auto.bat" /sc daily /st 23:00 /ru SYSTEM /rl HIGHEST /f
schtasks /create /tn "FinvizAnalysis_Solvencia_UE_Diaria" /tr "C:\DATOS\GITHUB\finviz_analysis\planificacion\run_solvencia_ue_auto.bat" /sc daily /st 12:00 /sd 19/12/2026 /ru SYSTEM /rl HIGHEST /f
```

- **Antes de crear la tarea diaria, el servidor debe tener este código.** El código anterior, lanzado a diario, haría un recorrido completo del Russell 3000 cada noche.
- **El día de la semana del ciclo lo fija el primer ciclo.** Para medir el cierre del viernes, el primer lanzamiento con la tabla vacía debe ser un viernes (diseno_funcional §9.3).
- **Sin solapes.** Un lanzamiento no empieza lotes pasadas 22 h (`ciclo.duracion_max_horas`). Si aun así siguiera en marcha a las 23:00, Task Scheduler no arranca una segunda copia: es su opción por defecto, "no iniciar una instancia nueva". El límite de 72 h que Windows aplica por defecto a las tareas queda muy lejos.
- **Tras un reinicio del servidor** no hay que hacer nada: el lanzamiento de esa noche reanuda el ciclo.
- `run_solvencia_auto.bat` llama a `ejecutar.bat` con `< nul`, para que nada espere una tecla.
- Para consultar, lanzar a mano, deshabilitar o borrar la tarea: `schtasks /query | /run | /change /disable | /delete /tn "FinvizAnalysis_Solvencia_Diaria"` (o `FinvizAnalysis_Solvencia_UE_Diaria`).

Tarea del modo UE (`FinvizAnalysis_Solvencia_UE_Diaria`, diseno_funcional §10.6):

- **A las 12:00, con el ciclo en sábado.** Lee el cierre del viernes de todas las bolsas, como el ciclo de EE. UU., y no coincide en el cupo de `r.jina.ai` (el respaldo del proxy propio) con el ciclo de EE. UU. (viernes 23:00 → sábado hacia las 05:00) ni con las tareas de bolsa (01:00, 06:00 y 17:00).
- **Primer lanzamiento en sábado.** `/sd` fija la fecha del primer lanzamiento en un sábado (19/12/2026), porque con la tabla vacía el primer lanzamiento empieza el ciclo y fija su día de la semana. El formato de `/sd` es el regional del servidor (`dd/mm/aaaa` en español). Si esa fecha ya pasó, se pone la del sábado siguiente.
- **Tope de 3 h** (`ciclo.duracion_max_horas`): un lanzamiento no empieza lotes después de las 15:00. El ciclo normal dura unos 35–45 min.
- `run_solvencia_ue_auto.bat` llama a `ejecutar.bat --config config\configuracion_ue.yml` con `< nul`.
- Antes de crearla, el universo UE debe estar copiado y `--comprobar` debe leer bien la web UE (§14.4).
- Está también en el mapa de integración de bolsa (`/integracion-proyectos`).

## 12. Seguridad: repositorio público

- **Credenciales fuera del repositorio.** Ninguna credencial ni correo va en el repositorio: credenciales y destinatarios están solo en `secretos.yml`, fuera de él (§10.1).
- **Fuera de git** (`.gitignore`):
  - `permanentes/*` (el universo de BlackRock);
  - `volatiles/*`;
  - `config/python_exe.txt` (una ruta local con el nombre de usuario de Windows).
- **Guardián automático.** `tests/test_repositorio_publico.py` revisa todos los ficheros versionables y falla si encuentra:
  - un correo que no sea de ejemplo (`@ejemplo.invalid`) o de GitHub noreply;
  - un `password`/`api_key`/`secret`/`token` con un valor literal.

  Comprueba también que el universo queda fuera de git.
- **Autoría de los commits.** Se hacen con el correo noreply de GitHub.

## 13. Limitaciones técnicas del proceso semanal

- **Depende de la web publicada, del proxy propio y de r.jina.ai.** Las fichas de Finviz y la SEC llegan por el proxy propio, con Jina de respaldo. Si GitHub Pages falla, o el proxy propio y Jina fallan a la vez, los lotes salen sin ficha. Un bloqueo largo del proxy puede dejar la semana incompleta: lo dice el resumen ("sin ficha", "bloqueos", "no procesados").
- **La puntuación es la de la web publicada en ese momento.** Un cambio en `docs/logica.js` cambia la serie desde la semana siguiente (diseno_funcional §9.8).
- **Un solo proceso a la vez por mercado.** Dos ejecuciones simultáneas del mismo mercado se repartirían el cupo del proxy y escribirían el mismo JSON de estado: no hay bloqueo entre procesos. Los dos mercados tienen carpetas, logs y tabla propios, así que solo comparten el cupo del proxy, que es por IP; por eso sus horas no se solapan (§11).
- **Modo UE.** Limitaciones propias en la §14.6.
- **El entorno Conda no se pudo crear en el equipo de desarrollo** (2026-11-25): conda se quedó sin memoria al resolver paquetes. Los tests y la prueba de extremo a extremo se hicieron con el entorno `bolsa2026`, que tiene los mismos paquetes. En el servidor se crea con `python actualizar_entorno.py`.

## 14. Modo UE (`?mercado=ue`)

La misma web y el mismo proceso semanal para las empresas de BOLSA UE (bolsas de 14 países de la zona euro), con la ficha construida con datos de Yahoo. El porqué de cada decisión está en [diseno_funcional.md §10](diseno_funcional.md#10-modo-ue-mercadoue).

### 14.1. Web: una interfaz de fuente con dos implementaciones

- **Selección del mercado.** `logica.js:parseaMercado` lee `?mercado=` (`MERCADO_EEUU` = `eeuu` por defecto, `MERCADO_UE` = `ue`). Un valor desconocido usa EE. UU. y `avisaMercadoDesconocidoURL` lo anota en el log al cargar y en cada comparación. Con `ue`, el subtítulo `#mercado` lo dice y el ticker de ejemplo es `SAP.DE`.
- **Interfaz de fuente** (`app.js`). Dos objetos con los mismos miembros, y `const FUENTE = esMercadoUE ? FUENTE_YAHOO_UE : FUENTE_FINVIZ`:

  | Miembro | `FUENTE_FINVIZ` | `FUENTE_YAHOO_UE` |
  |---|---|---|
  | `descargaFicha(ticker)` | `descargaDatos` (Finviz, §3) | `descargaFichaYahoo` |
  | `compruebaDilucion(ticker)` | `compruebaDilucion` (SEC EDGAR) | `compruebaDilucionYahoo` |
  | `peticionesEstimadas` | `peticionesEstimadas` | `peticionesEstimadasYahoo`: 3 por ficha y 2 por dilución sin ficha |
  | `urlCabecera(ticker)` | ficha semanal de Finviz | `urlFichaYahoo` (`finance.yahoo.com/quote/<T>/`) |
  | `prefijoCache` | vacío | `ue\|`: la caché de §1 no mezcla mercados |
  | `nombres`, `etiquetaDilucion`, `descripcionSector` | textos de Finviz y SEC EDGAR | textos de Yahoo |
  | `esTrasMediaSesion(ms)` | `logica.js:esTrasMediaSesion` (calendario de la NYSE) | siempre `false` |
  | `reinicia()` | nada | vacía la memoria de peticiones compartidas (`memoYahoo`) |

  El resto de `app.js` (cola, caché, reintentos, pintado, orden, marcas `data-*`) solo llama a `FUENTE`, así que no distingue mercados. Las dos fuentes devuelven la ficha con las etiquetas de Finviz, y `evaluaFiltro` y `puntosEmpresa` no cambian.
- **Lógica pura de Yahoo** en `docs/yahoo_ue.js` (ASCII puro, sin DOM ni red, se carga entre `logica.js` y `app.js` y exporta con `module.exports` para Node):
  - URL: `urlGraficoYahoo` (`query1…/v8/finance/chart/<T>?range=5y&interval=1d&events=div,split`), `urlSeriesYahoo` (`query2…/ws/fundamentals-timeseries/…`, `CONCEPTOS_SERIES_YAHOO` trimestrales y anuales de 3 años), `urlEstadisticasYahoo` (`/quote/<T>/key-statistics/`).
  - Lectura: `velasYahoo` (descarta las velas sin cierre), `splitsYahoo`, `seriesYahoo`, `errorGraficoYahoo` (ticker que Yahoo no conoce), `esPaginaEstadisticasYahoo`, `extraeEstadisticasYahoo` (las 15 `ETIQUETAS_ESTADISTICAS_YAHOO`, solo la columna actual de la tabla de valoración y las líneas con nota al pie, como `Float 8 1.09B`).
  - Cálculo: `distanciaMediaPct`, `rsiWilder`, `atrMedio`, `volumenRelativo`, `rentabilidadSesionesPct`, `minimoSesiones`, `deudaLargoPlazoSobreFondos`, `margenBrutoPct`, `fichaYahoo` (ficha completa con etiquetas de Finviz), `accionesAjustadas` y `completaEstadisticasYahoo` (ratios que faltan en la página, con `cocienteMismaFecha` y `crecimientoBeneficioPct`), `dilucionYahoo` (acciones ajustadas por *splits* y `calculaDilucion` de `logica.js`).
  - Sectores: `parseaSectoresUE` lee `docs/sectores_ue.csv` (`TICKER|SECTOR`, con los códigos de `SECTORES_FINVIZ`).
- **Descarga** (`descargaFichaYahoo`): primero el gráfico (si Yahoo no conoce el ticker, "sin ficha" definitivo, sin reintentos); después las series y las estadísticas clave en paralelo. Las tres van por `pideYahoo`: primero al proxy propio y, si falla, a Jina (`pideConRespaldo`), con la cola y los reintentos de §1; un ticker que Yahoo no conoce no se repite en Jina. `datosCompartidosYahoo` guarda la *promesa* del gráfico y de las series por ticker, así que la dilución no repite peticiones. Validaciones:
  - JSON ilegible: se reintenta.
  - Estadísticas clave: si llega la página de seguimiento de Yahoo (sin "Valuation Measures") o menos de `MIN_ESTADISTICAS_YAHOO` = 8 etiquetas, se reintenta. Con la página buena, `completaEstadisticasYahoo` calcula con las series los ratios que falten (diseno_funcional §10.2) y el log los enumera. Si aun así hay menos de `MIN_FUNDAMENTALES_YAHOO` = 6 datos (no `--` ni `N/A`), es definitivo: "Yahoo no publica los fundamentales de la empresa (N de 15 estadísticas clave con dato)".
- **Coste.** 3 peticiones por empresa, frente a las 2–4 de EE. UU. Por el proxy propio, de 1,2 a 2,4 s por petición: las 1.537 empresas tardan de 1,5 a 3 horas (medido en local el 2026-12-23: 40 empresas en 191 s). Si todo va por Jina, a 18 por minuto, unas 4 h 20 min.

### 14.2. Proceso semanal: solo cambia la configuración

`principal.py --config config/configuracion_ue.yml` (o `planificacion/run_solvencia_ue_auto.bat`). No hay código específico del modo UE en el proceso: todo lo que cambia sale de la configuración.

| Clave | EE. UU. (`configuracion.yml`) | UE (`configuracion_ue.yml`) |
|---|---|---|
| `rutas.dir_base` y carpetas | `C:\finvizanalysis\…` | `C:\finvizanalysis\ue\…` |
| `rutas.prefijo_log` | `finvizanalysis` | `finvizanalysis_ue` (`finvizanalysis_ue.log`, `finvizanalysis_ue_lanzamiento.log`…) |
| `rutas.universo_csv` | `permanentes\russell3000_bruto.csv` | `permanentes\indices_ue.csv` |
| `bd.tabla` | `solvencia` | `solvencia_ue` |
| `web.url` | la web publicada | la web publicada con `?mercado=ue` |
| `lectura.proxy_peticiones_max_por_ticker` | 4 | 3 |
| `lectura.tickers_comprobacion` | `AAPL`, `MSFT` | `SAP.DE`, `ITX.MC` |
| `ciclo.duracion_max_horas` | 22 | 4,5 |
| `analisis.puntos_maximos` | 26,31 | 25,01 (sin Short Float) |
| `email.mercado`, `email.objetivo` | `EEUU`, puntos y cambios de todas las empresas | `UE`, puntos y cambios de las bolsas de la zona euro |
| `email.url_ficha`, `email.fuente_ficha` | ficha de Finviz, `Finviz` | `https://finance.yahoo.com/quote/{ticker}/`, `Yahoo` |

`tests/test_modo_ue.py` comprueba que las dos configuraciones tienen las mismas claves y que no comparten carpeta, log ni tabla.

- **Universo** (`modulos/universo`, `leer_universo`): el mismo lector que el del Russell 3000. `indices_ue.csv` de bolsa tiene el mismo formato que la cartera de iShares (cabecera de fondo, columnas `Ticker`, `Name`, `Exchange`, `Asset Class`…), con el ticker de Yahoo (`ADS.DE`) en la columna `Ticker`, así que se leen igual. Un ticker puede empezar por dígito solo si lleva sufijo de bolsa (`1U1.DE`).
- **URL.** `url_lote` y `url_web_tickers` añaden sus parámetros con `&` cuando `web.url` ya trae `?mercado=ue`.
- **Duración.** 16 lotes con una espera máxima de `min(60, max(20, 2 · (3·100 + 1) / 18))` ≈ 33 min cada uno; el ciclo completo, unas 2–3 h con repescas por el proxy propio.

### 14.3. Sectores (`modulos/universo/sectores_ue.py`)

`docs/sectores_ue.csv` se genera del universo de bolsa y se versiona: son 1.534 líneas con un ticker y un código de sector de Finviz, sin datos de Yahoo más allá del nombre del sector. Se regenera tras copiar un `indices_ue.csv` nuevo:

```bat
python -m modulos.universo.sectores_ue          :: --config config\configuracion_ue.yml --salida docs\sectores_ue.csv
```

`codigo_sector` (`modulos/universo/sectores.py`, el mismo del informe, §8) traduce el sector de Yahoo al código de Finviz (`Financial Services` → `financial`). Avisa de los tickers sin sector (hoy `ML.PA`, `DISL.BR` e `IGR1R.RG`) o con un sector que no reconoce. `tests/test_modo_ue.py` comprueba que los códigos y nombres son los de `SECTORES_FINVIZ` y que el CSV publicado coincide con el que se generaría del universo.

### 14.4. Instalación en el servidor

```bat
cd C:\DATOS\GITHUB\finviz_analysis
git pull
:: universo UE, fuera de git como el del Russell 3000
copy C:\DATOS\GITHUB\bolsa\permanentes\indices_ue.csv C:\DATOS\GITHUB\finviz_analysis\permanentes\
:: comprobar que la web UE se lee (sin BD ni email)
ejecutar.bat --comprobar --config config\configuracion_ue.yml
```

Después se crea la tarea (§11). La tabla `finvizanalysis.solvencia_ue` la crea el primer lanzamiento. Para comprobarla:

```sql
SELECT fecha, COUNT(*) AS empresas, SUM(puntos_solvencia >= 16) AS con_16_o_mas
FROM finvizanalysis.solvencia_ue GROUP BY fecha ORDER BY fecha DESC;
```

### 14.5. Tests

- **`tests/yahoo_ue.test.js`** (node): las funciones de `yahoo_ue.js` con respuestas en el formato de Yahoo, sintéticas y recortadas. Cubre las velas sin cierre, los *splits*, la tabla de valoración con varias columnas, las líneas con nota al pie, la página de seguimiento, los indicadores con valores calculados a mano (RSI de Wilder analítico), LT Debt/Eq, el margen bruto de un banco, la ficha completa evaluada con los 21 filtros, los ratios completados con las series (también en un banco) y la dilución con *split*. La ruta `?yahoo=` del Worker se prueba en `tests/proxy.test.js`.
- **`tests/cache.test.js`**: `app.js` descarga a través de `FUENTE` y `yahoo_ue.js` sigue en ASCII puro.
- **`tests/test_modo_ue.py`** (pytest): separación de las dos configuraciones, universo UE, códigos de sector, `sectores_ue.csv` al día, URL con `?mercado=ue`, enlaces a Yahoo e informe UE con su máximo y su objetivo.
- **`tests/test_lanzamiento.py`**: el modo UE escribe sus propios logs.

### 14.6. Limitaciones técnicas del modo UE

- **Servicios no oficiales de Yahoo.** El gráfico, las series y la página de estadísticas clave pueden cambiar de formato sin aviso. Si cambia la página de estadísticas, las empresas salen "sin ficha" con el motivo del umbral de 8 etiquetas, en vez de con datos falsos.
- **Página de seguimiento.** De un 20 a un 33 % de las peticiones a la página de estadísticas clave devuelven, en las pruebas del 2026-12-13, una página de seguimiento de Yahoo. Se reintenta (hasta 4 intentos, §1) y en las pruebas todas acabaron llegando, pero alarga el ciclo.
- **Bloqueo del dominio en `r.jina.ai`.** Yahoo sufre el mismo bloqueo anónimo que Finviz (§1): de una hora, el 2026-12-23. Solo afecta si el proxy propio tampoco responde.
- **Cálculos en dos lenguajes.** LT Debt/Eq, Gross Margin, los técnicos y la dilución se calculan aquí en JavaScript y en bolsa en Python (`ratios_ue.py`), con las mismas definiciones. No hay todavía un juego de casos común que lo vigile (FA-UE-CONTRATO-RATIOS en `mejoras.json`).
- **`sectores_ue.csv` es una foto** del universo de bolsa: un cambio de índices exige regenerarlo y publicarlo (§14.3).
