# Diseño funcional

## 1. Motivo

Un usuario crea un screener con unos criterios que aparentan ser interesantes. Otro día se pregunta:

> *¿Por qué la empresa XXX, que aparenta ser buena, no aparece en los resultados de mi screener?*

Finviz te dice **qué** empresas pasan el filtro, pero no **por qué** una concreta se queda fuera. Esta herramienta responde justo a eso: pone en una tabla cada criterio del screener frente al valor real de cada empresa que quieras revisar, una al lado de otra.

## 2. Qué hace

1. El usuario escribe **uno o varios tickers** (p. ej. `AAPL, MSFT, GOOG`) y elige un **screener** (predefinido en un CSV) o pega una **URL propia** de Finviz.
2. La app extrae los códigos de filtro del parámetro `f=` de esa URL.
3. Descarga la ficha de cada ticker y la compara filtro a filtro.
4. Pinta una tabla con una columna por ticker:

| Color | Estado | Significado |
|---|---|---|
| 🟢 Verde, de claro a oscuro | `CUMPLE` | El valor de la empresa satisface la condición; cuanto más oscuro, con más holgura (ver [§7.8](#78-escala-de-color)) |
| 🔴 Rojo, de claro a oscuro | `INCUMPLE` | El valor de la empresa no satisface la condición; cuanto más oscuro, más grave (ver [§7.8](#78-escala-de-color)) |
| Borde oscuro y negrita, sobre el rojo que toque | `INCUMPLE` | Solo en LT Debt/Eq y Market Cap, para que salten a la vista (ver [§7.2](#72-pesos-por-criterio)) |
| 🟠 Naranja | `N/A` | El dato no está disponible, o el filtro no está soportado por la app |

5. Además, antes de las filas de filtros hay una fila de **alerta de dilución** (independiente del screener): si el número de acciones en circulación de una empresa ha crecido mucho en el último año, esa celda sale en rojo con el texto `ALERTA POR DILUCIÓN: +XX% en 1 año`, aunque el resto de filtros estén en `CUMPLE`. Si SEC EDGAR no da datos suficientes, la celda también sale en rojo, con `(SIN DATOS: ver a mano)`: no se puede descartar la dilución y hay que revisarla a mano. Ver [§6](#6-la-alerta-de-dilución-real-sec-edgar).
6. Encima de la fila de dilución, justo debajo de la cabecera, hay dos filas de ordenación:
   - **Orden entrada** (fondo gris claro, solo con 2 o más empresas): la posición de cada empresa en el campo "Ticker de empresas" (1, 2, 3…).
   - **Orden por filtros cumplidos** (columna "Descripción": `Puntos`): la puntuación de cada empresa, con pesos que priman la solvencia (ver [§7](#7-puntuación-y-orden-de-las-empresas)). Por debajo de 16 puntos el número lleva el sufijo `(poco)` (p. ej. `7 (poco)`) y la casilla va en gris claro, como en el email semanal ([§9.5](#95-tabla-de-detalle-html-adjunto)): es el umbral por debajo del cual no se compra la empresa (ver [§7.6](#76-orden-y-limitaciones)).
   - Si la empresa tiene fondos propios negativos, sus casillas de Debt/Eq y LT Debt/Eq salen en rojo con `(patrimonio negativo)` (ver [§7.4](#74-fondos-propios-negativos)).
7. Con 2 o más empresas aparecen, bajo el botón "Comparar", los botones **Orden entrada** y **Orden por filtros cumplidos**, que recargan la tabla con las columnas en ese orden (sin volver a descargar datos). Por defecto se usa el orden de entrada.
8. Bajo el screener, el filtro **Excluir sectores** muestra una casilla por cada sector de Finviz (Basic Materials, Communication Services, Consumer Cyclical, Consumer Defensive, Energy, Financial, Healthcare, Industrials, Real Estate, Technology, Utilities), todas sin marcar por defecto. Las empresas de los sectores marcados **desaparecen de la tabla** al momento, sin volver a descargar nada, y el log indica cuáles se han ocultado. Una fila **Sector**, tras la de dilución, muestra el sector de cada empresa visible. También se puede indicar en la URL (ver [§7.9](#79-exclusión-de-sectores)).

Debajo de la tabla, un log con el detalle de cada descarga.

## 3. Cómo probar que funciona

- **Cumplimiento**: si comparas una empresa que **sí** aparece en los resultados del screener en Finviz, su columna debe salir **toda verde**.
- **Incumplimiento**: si coges una empresa al azar que **no** aparece, debe tener al menos un criterio en **rojo** (`INCUMPLE`) en su columna.
- **Dilución**: comparando `BFRI` debe salir la fila de dilución en rojo (ver [§6.1](#61-caso-real-verificado-bfri)), y comparando una empresa estable (p. ej. `AAPL`) esa celda debe salir en verde con su porcentaje.
- **Orden**: comparando varias empresas y pulsando **Orden por filtros cumplidos**, las columnas deben quedar de más a menos puntos, cualquier empresa con alerta de dilución al final, y la fila "Orden entrada" debe seguir mostrando la posición original de cada una.
- **Exclusión de sectores**: abriendo `?tickers=AAPL,XOM&excluir_sectores=energy` solo debe salir la columna de `AAPL` (Technology), y el log debe decir que `XOM` (Energy) se ha ocultado. Desmarcando "Energy", `XOM` debe volver a aparecer sin nuevas descargas.
- **Caché de 20 minutos**: abriendo `?tickers=AAPL` dos veces seguidas, la segunda tabla debe salir al momento, igual que la primera, y el log debe decir `[AAPL] [CACHE] ficha de Finviz descargada a las …`. Con `?tickers=AAPL&sin_cache=1` el log debe decir que no se lee la caché y la ficha debe volver a descargarse.

## 4. Análisis del screener predefinido: `solventes`

URL completa (decodificada):

```
https://finviz.com/screener.ashx
  ?v=211            vista "Charts" (gráficos)
  &p=w              velas semanales
  &ft=4             pestaña de filtros = "All" (solo afecta a la interfaz)
  &o=-instown       ordenar por propiedad institucional, descendente
  &f=<21 filtros>
```

### 4.1. Los 21 filtros, uno a uno

**Descriptivos**

| Código | Campo Finviz | Condición | Qué busca |
|---|---|---|---|
| `cap_largeunder` | Market Cap | < 200.000 M$ | Todo menos las mega-caps: deja fuera a Apple, Microsoft, Nvidia… |

**Fundamentales — valoración**

| Código | Campo Finviz | Condición | Qué busca |
|---|---|---|---|
| `fa_pe_u30` | P/E | < 30 | No pagar de más por los beneficios actuales |
| `fa_fpe_u20` | Forward P/E | < 20 | Que los beneficios *estimados* también salgan baratos |
| `fa_ps_o2` | P/S | **> 2** | ⚠️ Es un **mínimo**, no un máximo: descarta negocios de mucha venta y poco margen |
| `fa_evsales_u6` | EV/Sales | < 6 | Techo a lo anterior: ni barato de más ni caro de más |

**Fundamentales — calidad del negocio**

| Código | Campo Finviz | Condición | Qué busca |
|---|---|---|---|
| `fa_grossmargin_o10` | Gross Margin | > 10 % | Margen bruto mínimo |
| `fa_opermargin_o5` | Oper. Margin | > 5 % | Que el negocio sea rentable a nivel operativo |

**Fundamentales — solvencia** (de aquí viene el nombre del screener)

| Código | Campo Finviz | Condición | Qué busca |
|---|---|---|---|
| `fa_curratio_o1` | Current Ratio | > 1 | El activo corriente cubre el pasivo corriente |
| `fa_debteq_u1` | Debt/Eq | < 1 | Deuda total menor que los fondos propios |
| `fa_ltdebteq_u1` | LT Debt/Eq | < 1 | Lo mismo para la deuda a largo plazo |

Estos tres ratios de solvencia (liquidez corriente y apalancamiento) son indicadores clásicos de análisis fundamental para evaluar la capacidad de una empresa de afrontar sus obligaciones a corto y largo plazo [1].

**Crecimiento y dilución**

| Código | Campo Finviz | Condición | Qué busca |
|---|---|---|---|
| `fa_epsyoyttm_pos` | EPS Y/Y TTM | Positivo | Que el **beneficio por acción** crezca, no solo los ingresos totales. Ver [§5](#5-el-filtro-anti-dilución) |

**Propiedad y liquidez de mercado**

| Código | Campo Finviz | Condición | Qué busca |
|---|---|---|---|
| `sh_instown_o30` | Inst Own | > 30 % | Respaldo de fondos institucionales |
| `sh_float_o1` | Shs Float | > 1 M acciones | Que haya papel suficiente circulando |
| `sh_short_u10` | Short Float | < 10 % | Evitar valores muy atacados por bajistas |
| `sh_relvol_o0.5` | Rel Volume | > 0,5 | Que hoy se negocie con actividad normal |

**Técnicos — tendencia y momento**

| Código | Campo Finviz | Condición | Qué busca |
|---|---|---|---|
| `ta_averagetruerange_o1` | ATR (14) | > 1 | Recorrido diario en $ suficiente |
| `ta_rsi_nos40` | RSI (14) | > 40 (no sobrevendido) | Descartar valores en caída libre |
| `ta_sma20_pa` | SMA20 | Precio **por encima** de la media de 20 días | Tendencia corta alcista |
| `ta_highlow52w_a5h` | 52W Low | **5 % o más por encima del mínimo de 52 semanas** | Que no esté hundido en mínimos anuales |
| `ta_perf2_26wup` | Perf Half Y | Positiva | Va bien a medio plazo (26 semanas) |
| `ta_perf_3yup` | Perf 3Y | Positiva | Y también a 3 años |

### 4.2. Qué tipo de empresa sale de aquí

Los filtros se refuerzan entre sí y el perfil resultante es bastante estrecho:

- **Margen neto implícito alto.** Exigir `P/S > 2` y a la vez `P/E < 30` obliga a un margen neto de aproximadamente `2 / 30 ≈ 6,7 %` como mínimo (relación derivada de `P/S = (P/E) × (margen neto)`, propia de la valoración relativa por múltiplos [2]). Esto elimina de golpe distribución, retail, aerolíneas y cualquier negocio de volumen con margen fino.
- **Balance sano.** Deuda inferior a fondos propios (total y a largo) más liquidez corriente positiva: fuera empresas muy apalancadas, utilities y buena parte del inmobiliario.
- **Rentable ya, no promesa futura.** `Forward P/E < 20` exige beneficios estimados positivos: fuera biotecnológicas sin ingresos y growth sin beneficios.
- **Tamaño medio-grande pero no gigante.** Por debajo de 200.000 M$ y con respaldo institucional > 30 %: fuera micro-caps y chicharros.
- **En tendencia alcista, no en rebote desde mínimos.** Por encima de la SMA20, RSI > 40, positiva a 6 meses y a 3 años, y al menos un 5 % por encima del mínimo anual.

**El resultado práctico** (consulta de septiembre de 2026: **13 empresas**) se concentra en dos bloques muy reconocibles:

- **Transporte marítimo y energía**: `FRO`, `STNG`, `INSW`, `TNK`, `TRMD`, `LPG`, `COP`, `EOG`.
- **Semiconductores**: `NXPI`, `QRVO`, `TEL`.
- Y algún industrial o farma suelto: `VMI`, `NBIX`.

Es decir: **negocios cíclicos maduros, con caja, poca deuda y en la parte buena de su ciclo**. La combinación "márgenes altos + múltiplo bajo + tendencia alcista" es exactamente el perfil de un sector cíclico en pleno pico de beneficios — lo cual es también su principal riesgo: valorar un negocio cíclico por un múltiplo bajo calculado sobre beneficios de pico de ciclo (en vez de sobre beneficios normalizados a lo largo del ciclo) es una fuente conocida de *trampas de valor* [3].

## 5. El filtro anti-dilución

La **dilución del accionista** —emitir acciones nuevas de forma continua— reparte el mismo negocio entre más participaciones: cada acción vale cada vez menos aunque la empresa en conjunto crezca. Es un riesgo que ninguno de los filtros clásicos de valoración detecta.

**Finviz no ofrece un filtro directo de "variación del número de acciones".** Tiene `Shares Outstanding` y `Float`, pero solo como magnitudes absolutas, no como variación en el tiempo. Verificado contra la lista real de filtros del screener.

El proxy nativo que sí funciona es exigir **crecimiento del beneficio por acción (BPA)**, porque es exactamente la magnitud que la dilución destruye: el beneficio por acción se define como el resultado neto entre el número medio ponderado de acciones en circulación, de forma que un aumento de ese denominador reduce el BPA aunque el numerador (el beneficio total) crezca [4].

> Si una empresa emite un 30 % más de acciones y sus beneficios totales solo suben un 10 %, los ingresos y el beneficio agregado crecen, pero el **BPA cae**. El filtro `fa_epsyoyttm_pos` (EPS Y/Y TTM positivo) captura justo ese caso.

Alternativas valoradas, por si se quiere endurecer (cifras sobre las 15 empresas que daba el screener sin este filtro):

| Filtro | Significado | Empresas resultantes |
|---|---|---|
| `fa_epsyoyttm_pos` ← **aplicado** | BPA creciente en los últimos 12 meses | 13 |
| `fa_eps5years_pos` | BPA creciente en los últimos 5 años | 9 |
| `fa_eps5years_pos` + `fa_epsyoyttm_pos` | Ambos: dilución histórica **y** reciente | 7 |
| `fa_eps3years_pos` + `fa_epsyoyttm_pos` | Ventana corta y exigente | 5 |

Se eligió la versión suave (`fa_epsyoyttm_pos`) para no expulsar negocios cíclicos sanos por un mal tramo de 3-5 años.

### 5.1. El proxy no es suficiente: caso `BFRI`

El BPA creciente falla cuando una empresa con pérdidas las va reduciendo a la vez que dispara la emisión de acciones: el BPA mejora (menos pérdida por acción) aunque el número de acciones se dispare. Esto es consistente con la propia definición contable del BPA: una mejora del numerador (menor pérdida neta) puede compensar, en el ratio, un fuerte aumento del denominador (más acciones) [4].

Verificado con `BFRI` (Biofrontera Inc.): en Finviz muestra `EPS Y/Y TTM: +73,13 %` — pasa el filtro `fa_epsyoyttm_pos` sin problema — pero sus acciones en circulación subieron de 10.138.567 (30-jun-2025) a 14.206.126 (30-jun-2026), un **+40,1 % en un año**, según los propios informes 10-Q/10-K que la empresa presenta a la SEC [5].

## 6. La alerta de dilución real (SEC EDGAR)

Por eso la comparación no depende solo de Finviz para esto: además consulta el histórico real de acciones en circulación en **SEC EDGAR**, el sistema oficial de presentación de informes de la SEC estadounidense, a través de su API pública de datos estructurados XBRL [5][6]. Si el aumento en ~12 meses supera el 20 %, la fila de dilución de la tabla se pinta en rojo para esa empresa (`ALERTA POR DILUCIÓN: +XX% en 1 año`), independientemente de si el resto de filtros del screener están en `CUMPLE`.

El umbral del 20 % es una elección de diseño, no un estándar normativo: separa la dilución rutinaria por compensación en acciones a empleados (habitualmente de un solo dígito bajo al año) de una emisión de capital agresiva como la de `BFRI`.

### 6.1. Caso real verificado: `BFRI`

Datos reales de SEC EDGAR (CIK `1858685`, concepto contable `us-gaap:CommonStockSharesOutstanding`) [5]:

| Fecha (fin de periodo) | Acciones en circulación | Informe |
|---|---|---|
| 2025-06-30 | 10.138.567 | 10-Q |
| 2026-06-30 | 14.206.126 | 10-Q |

`(14.206.126 - 10.138.567) / 10.138.567 = +40,1 %` → supera el umbral del 20 % → **se dispara la alerta**, pese a que Finviz muestra `EPS Y/Y TTM: +73,13 %` (positivo, pasa el filtro anti-dilución del screener).

### 6.2. Limitaciones funcionales de la alerta

- ***Splits*: descontados antes de dar por buena una alerta.** Un desdoblamiento de acciones no diluye: reparte el mismo valor en más títulos. SEC EDGAR guarda cada dato tal como se presentó, así que una misma fecha puede aparecer dos veces: sin ajustar, en el informe original, y ajustada por el split en los informes posteriores, que reexpresan el año anterior. La alerta usa siempre el dato del informe más reciente de cada fecha (`ultimoDatoPorFecha` en `docs/logica.js`), y así compara dos cifras ajustadas. Caso real: IESC hizo un split 2 por 1 en agosto de 2026 y su 10-K de 2025-11-21 declaraba 19.854.463 acciones a 2025-09-30, mientras que el de 2026-11-20 reexpresa esa fecha en 39.708.926. Al mezclar las dos cifras salía una falsa alerta de +100,6 %; ahora sale +0,3 %. Eso no basta siempre: un 10-Q compara el balance con el cierre del ejercicio, no con el mismo trimestre del año anterior, así que la cifra de hace un año puede quedarse sin reexpresar; y la etiqueta de portada `dei:EntityCommonStockSharesOutstanding` no se reexpresa nunca. Por eso, desde el 2026-12-26, si salta la alerta se piden a Yahoo los *splits* de la empresa y cada cifra se multiplica por los posteriores a la **presentación** de su informe (`calculaDilucionConSplits`); si con las cifras ajustadas no se llega al 20 %, no hay alerta. Las escisiones, que Yahoo anota como *splits* con factores como 1281:1000, no se descuentan, porque no cambian el número de acciones. Si Yahoo no responde, la alerta se mantiene y el log dice que está sin comprobar. Límite: solo se revisan las alertas, así que un *contrasplit* (1 por 10) aún puede tapar una dilución real.
- **Solo cubre empresas que presentan ante la SEC.** No aplica a extranjeras que cotizan como ADR sin obligación de presentar 10-K/10-Q. En ese caso, como en cualquier otro sin datos suficientes, la celda sale en rojo con `(SIN DATOS: ver a mano)`: no resta puntos (no se asume dilución), pero la ausencia de dato no se presenta como ausencia de riesgo y hay que revisarla a mano.
- **El umbral es fijo (20 %) y global**, no se ajusta por sector; sectores intensivos en I+D en fase pre-beneficio (biotecnología, minería junior) diluyen con más frecuencia como parte normal de su modelo de financiación. En la puntuación (§7.5) la alerta manda la empresa al final del ranking, pero su columna sigue visible con todos sus datos: es una señal de atención para revisar a mano, no un veto automático de inversión.

## 7. Puntuación y orden de las empresas

Con muchas empresas a la vez (p. ej. los 55 tickers del email de DIIA), leer la tabla columna a columna no escala. La fila **Orden por filtros cumplidos** resume cada columna en un número que **prima la solvencia** y permite ordenarlas de mejor a peor. Los pesos están en `PESOS_FILTROS` (`docs/logica.js`).

### 7.1. Por qué pesos distintos, y por qué la solvencia pesa más

Una suma de señales binarias con el mismo peso, como el *F-score* de Piotroski [7], trata igual el endeudamiento que el RSI. Si el objetivo es **evitar empresas con riesgo de impago**, los criterios no valen lo mismo. La literatura de predicción de quiebras coincide en que el **apalancamiento**, la **liquidez** y la **rentabilidad** son los mejores predictores:

- Beaver [12]: los ratios de deuda y cash-flow sobre deuda ya distinguen a las empresas que quiebran hasta 5 años antes.
- Altman [13] (*Z-score*): combina liquidez (capital circulante), rentabilidad operativa (EBIT) y apalancamiento.
- Ohlson [14] (*O-score*): lo confirma con un modelo probabilístico.
- Campbell, Hilscher y Szilagyi [15]: el apalancamiento, la rentabilidad reciente y las caídas sostenidas de la cotización son los predictores más fuertes del riesgo de impago.

La valoración y los técnicos dicen poco sobre la capacidad de pago, así que quedan como desempate. El reparto resultante sobre el máximo posible (26,31 puntos) es:

- **Solvencia pura** (LT Debt/Eq, Debt/Eq, Current Ratio): 10 puntos, ≈38 %.
- **Capacidad de pago** (margen operativo, BPA, margen bruto): 6,5 puntos más, así que el bloque fundamental de pago suma ≈63 %.
- **Resto**: valoración, propiedad y técnicos.

LT Debt/Eq sigue siendo el criterio individual que más pesa (+4) y la solvencia, el bloque que más pesa. Criterio a criterio hay una excepción: un margen operativo de "mucho" (+3,25) supera el máximo de Debt/Eq y de Current Ratio (+3). Se acepta porque es coherente con la literatura citada, donde la rentabilidad operativa está entre los mejores predictores [13][15].

Que los pesos sean de criterio experto y no estimados con datos no es un problema grave: los modelos lineales con pesos "impropios" (subjetivos, pero con el signo correcto) predicen casi tan bien como los ajustados y no se sobreajustan a una muestra [8].

### 7.2. Pesos por criterio

Cada criterio distingue cuánto cumple o incumple: "mucho" suma o resta casi el doble que "poco" (el porqué y la calibración, en §7.7).

| Filtro | Bloque | Cumple mucho | Cumple poco | N/A | Incumple poco | Incumple mucho | Motivo |
|---|---|---|---|---|---|---|---|
| LT Debt/Eq < 1 | Solvencia | <0,3: **+4** | <0,6: +3; <1: +1,5 | **−1** | ≤2: −2 | >2: **−4** | Deuda estructural: el mayor riesgo de insolvencia a largo plazo |
| Debt/Eq < 1 | Solvencia | <0,5: **+3** | <1: +1,5 | **−1** | ≤2: −1,5 | >2: **−3** | Apalancamiento total, incluida la deuda a corto que hay que refinanciar |
| Current Ratio > 1 | Solvencia | ≥2: **+3** | ≥1,5: +2,5; >1: +1,5 | **−1** | ≥0,8: −1,5 | <0,8: **−3** | Liquidez: pagar lo que vence en 12 meses |
| Oper. Margin > 5 % | Capacidad de pago | ≥20 %: +3,25 | >5 %: +1,75 | −0,5 | ≥0: −1,75 | <0: −3,25 | El beneficio operativo es lo que paga los intereses; por debajo de 0 hay pérdida operativa |
| EPS Y/Y TTM > 0 % | Capacidad de pago | ≥40 %: +1,95 | >0: +1,05 | 0 | ≥−50 %: −1,05 | <−50 %: −1,95 | BPA creciente: mejora la cobertura de la deuda |
| Gross Margin > 10 % | Capacidad de pago | ≥45 %: +1,3 | >10 %: +0,7 | 0 | ≥0: −0,7 | <0: −1,3 | Colchón ante caídas de ventas; por debajo de 0 se vende a pérdida |
| Forward P/E < 20 | Valoración | <12: +1,3 | <20: +0,7 | **−1** | ≤30: −0,35 | >30: −0,65 | Finviz pone `-` si hay pérdidas esperadas |
| P/E < 30 | Valoración | <15: +0,95 | <30: +0,55 | **−1** | ≤50: −0,35 | >50: −0,65 | Finviz pone `-` si hay pérdidas actuales; 15 es el máximo de Graham para el inversor defensivo [17] |
| EV/Sales < 6 | Valoración | <2: +0,65 | <6: +0,35 | 0 | ≤10: −0,35 | >10: −0,65 | Poco relevante para la solvencia |
| P/S > 2 | Valoración | +0,25 (sin grados) | +0,25 | 0 | −0,25 | −0,25 (sin grados) | Irrelevante para la solvencia; un P/S mayor es más caro, no mejor |
| Short Float < 10 % | Propiedad | <4 %: +1,3 | <10 %: +0,7 | 0 | ≤15 %: −0,7 | >15 %: −1,3 | Los bajistas suelen detectar antes el deterioro financiero [16] |
| Inst Own > 30 % | Propiedad | ≥85 %: +0,65 | >30 %: +0,35 | 0 | ≥15 %: −0,35 | <15 %: −0,65 | Supervisión de inversores profesionales |
| Shs Float > 1 M | Propiedad | ≥100 M: +0,32 | >1 M: +0,18 | 0 | ≥0,5 M: −0,18 | <0,5 M: −0,32 | Liquidez bursátil, no financiera |
| Rel Volume > 0,5 | Propiedad | +0,25 (sin grados) | +0,25 | 0 | 0 | 0 | Ruido diario: un pico de volumen no es mejor. Tras una media sesión se da por cumplido (§7.6) |
| Market Cap < 200 B | Descriptivo | 2–50 B: +1,3 | <2 B o 50–200 B: +0,7 | 0 | ≤500 B: −0,7 | >500 B: **−1,3** | Criterio del usuario: se descartan las mega-caps, coherente con el efecto tamaño (a igual riesgo, las empresas grandes rinden menos [18]); por debajo de 2 B vale menos porque el tamaño pequeño aumenta el riesgo de quiebra [14] |
| Perf 3Y > 0 % | Técnico | ≥75 %: +0,65 | >0: +0,35 | 0 | **0** | **0** | Criterio del usuario: suma si sube, pero una caída a 3 años no resta, sea poca o mucha, aunque las caídas sostenidas anticipan deterioro [15] |
| Perf Half Y > 0 % | Técnico | ≥15 %: +0,65 | >0: +0,35 | 0 | ≥−20 %: −0,35 | <−20 %: −0,65 | Las caídas sostenidas anticipan deterioro [15] |
| 52W Low > 5 % | Técnico | ≥40 %: +0,65 | >5 %: +0,35 | 0 | ≥2 %: −0,35 | <2 %: −0,65 | En mínimos anuales el mercado puede estar descontando problemas |
| RSI (14) > 40 | Técnico | 55–70: +0,32 | 40–55 o >70: +0,18 | 0 | ≥30: −0,18 | <30: −0,32 | Momento de corto plazo; por encima de 70 vale menos por sobrecompra (convención del análisis técnico, sin respaldo académico específico) |
| SMA20 > 0 % | Técnico | ≥5 %: +0,32 | >0: +0,18 | 0 | ≥−8 %: −0,18 | <−8 %: −0,32 | Momento de corto plazo |
| ATR (14) > 1 | Técnico | +0,25 (sin grados) | +0,25 | 0 | 0 | 0 | Volatilidad en dólares: depende del precio de la acción y no mide solvencia |
| Dilución SEC < 20 % | Veto | 0 | 0 | 0 | **−99** | **−99** | Ver §7.5 |

**LT Debt/Eq y Market Cap destacados.** Cuando una empresa incumple cualquiera de los dos (también con fondos propios negativos, §7.4), su casilla lleva borde oscuro y negrita, para que salte a la vista aunque incumpla por poco. El color de esa casilla sigue midiendo el grado (§7.8), y nada de esto cambia los puntos de la tabla de arriba (`FILTROS_CRITICOS` en `docs/logica.js`).

**N/A negativo en solvencia (prudencia).** Que falte el dato de deuda o liquidez resta un punto. En P/E y Forward P/E el N/A también resta porque Finviz muestra `-` cuando el beneficio es negativo: ese N/A casi siempre es una mala noticia. En el resto de criterios el N/A es neutro.

**Sin ficha = 0.** Una casilla vacía porque la descarga está pendiente o falló (`(descargando)`, `(sin datos)`) vale 0 en todos los filtros. Un fallo del proxy no dice nada de la empresa, así que no se castiga como un N/A.

Un filtro de un screener propio que la app no soporta (sin entrada en `PESOS_FILTROS`) vale 0.

### 7.3. Tramos en los ratios de solvencia

Con un umbral binario, un LT Debt/Eq de 0,1 puntuaría igual que uno de 0,95. Por eso los tres ratios de solvencia puntúan **por tramos** según su valor (el resto de criterios también tiene tramos, con otra regla: §7.7). El tramo superior sigue la regla de Graham para el inversor defensivo: activo corriente de al menos el doble del pasivo corriente (Current Ratio ≥ 2) y deuda a largo plazo moderada frente al capital [17].

| LT Debt/Eq | Puntos | | Debt/Eq | Puntos | | Current Ratio | Puntos |
|---|---|---|---|---|---|---|---|
| < 0,3 | +4 | | < 0,5 | +3 | | ≥ 2 | +3 |
| 0,3 – < 0,6 | +3 | | 0,5 – < 1 | +1,5 | | 1,5 – < 2 | +2,5 |
| 0,6 – < 1 | +1,5 | | 1 – 2 | −1,5 | | > 1 – < 1,5 | +1,5 |
| 1 – 2 | −2 | | > 2 | −3 | | 0,8 – 1 | −1,5 |
| > 2 | −4 | | | | | < 0,8 | −3 |

- **Límites alineados con el screener.** Cada límite coincide con la condición del screener (`< 1`, `> 1`), así que un tramo positivo es siempre una casilla verde y uno negativo, una roja. Un ratio exactamente igual a 1 incumple y cae en el primer tramo negativo.
- **LT Debt/Eq y Debt/Eq se combinan.** La deuda a largo es parte de la deuda total, así que LT Debt/Eq ≤ Debt/Eq. Por eso la combinación distingue a quien tiene poca deuda de todo tipo (ambos altos) de quien la tiene concentrada a corto plazo, que es un riesgo de refinanciación (LT bajo, total alto).

### 7.4. Fondos propios negativos

Cuando los fondos propios son negativos, **Finviz no publica Debt/Eq ni LT Debt/Eq**: muestra `-`, igual que si faltara el dato. Comprobado el 30-sep-2026 con `MCD` (Book/sh −1,45) y `SBUX` (Book/sh −6,73). Dejarlo como N/A (−1) premiaría el caso más arriesgado frente a una empresa con Debt/Eq de 1,5 (−1,5). Unos fondos propios negativos significan que el pasivo supera al activo contable, que es justo lo que miden los modelos de quiebra: por ejemplo, el indicador de pasivo mayor que activo del *O-score* [14].

Por eso, si `Book/sh` es negativo (o el propio ratio llega negativo), las casillas de **Debt/Eq y LT Debt/Eq**:
- se pintan en el **rojo más oscuro** con el texto `- (patrimonio negativo)`;
- valen el **peor tramo** (−3 y −4).

En empresas maduras con recompras masivas (MCD, SBUX), los fondos propios negativos no implican una quiebra inminente, pero sí un apalancamiento que obliga a mirar la columna con atención. Es la misma lógica de "señal de atención" que la alerta de dilución.

### 7.5. Dilución como veto (−99)

Las emisiones de acciones predicen rendimientos futuros inferiores de forma persistente:
- las empresas que amplían capital rinden menos que empresas comparables durante años [9];
- la variación del número de acciones en circulación predice los rendimientos futuros con signo negativo, con más fuerza que el tamaño o la relación valor contable/precio [10].

En clave de solvencia, además, diluir con fuerza suele delatar una necesidad de financiación. Por eso la alerta no se trata como "un filtro más", sino como una regla no compensatoria (lexicográfica): primero se separa a quien diluye fuerte y solo después se ordena por el resto de criterios [11]. Como la suma máxima es 26,31 puntos, −99 garantiza que ninguna combinación de casillas compense la alerta. La dilución en verde o `(SIN DATOS: ver a mano)` no suma ni resta: no diluir no es un mérito extra, y la falta de dato se señala en rojo para revisarla a mano en vez de castigarla.

### 7.6. Orden y limitaciones

- **"Orden por filtros cumplidos"** ordena de más a menos puntos; a igualdad de puntos se respeta el orden de entrada.
- **"Orden entrada"** respeta el orden del campo "Ticker de empresas". La fila del mismo nombre deja ver ese orden original también cuando las columnas están ordenadas por puntos.
- **Umbral de compra: 16 puntos.** Con las empresas que llegan desde el email FUTURO de [bolsa](https://github.com/carlostechinnovation/bolsa), el usuario compra solo las que tienen 16 puntos o más e ignora el resto (también las que salen sin ficha, que valen 0). Por eso las casillas por debajo de 16 llevan `(poco)` (`PUNTOS_MINIMOS_COMPRA` en `docs/logica.js`). Es un criterio de uso, no estimado con datos: 16 de un máximo de 26,31 exige, en la práctica, aprobar con holgura los tres ratios de solvencia y la capacidad de pago. Bolsa mide a posteriori la rentabilidad de esas compras (su `diseno_funcional.md`), que es lo que permitirá validar o ajustar el umbral.

Limitaciones:
- **Depende del screener elegido.** La puntuación compara empresas **entre sí** frente a ese screener; no mide calidad absoluta.
- **Pesos pensados para empresas no financieras.** Utilities, bancos, aseguradoras y REITs se financian estructuralmente con deuda. El retail y la restauración operan con capital circulante negativo, y un Current Ratio de 0,8 es normal para ellos. En esos sectores la puntuación de solvencia sale sistemáticamente baja sin que eso indique más riesgo. El filtro "Excluir sectores" permite sacarlos de la comparación (§7.9).
- **Faltan indicadores.** Finviz no ofrece la cobertura de intereses (EBIT / gastos financieros), que sería el mejor indicador de capacidad de pago.
- **Medias sesiones: Rel Volume no se mide.** La bolsa de Nueva York cierra a las 13:00 el viernes tras Acción de Gracias, el 24 de diciembre y el 3 de julio (los dos últimos, solo de lunes a jueves) [41]. Con menos horas, el volumen baja en casi todas las empresas a la vez y el criterio falla por el calendario: en el ciclo del 25-dic-2026, 595 empresas bajaron exactamente 0,25 puntos, lo que vale este criterio, y con esa bajada 4 de ellas (ESE, WTM, LCII y MMS) dejaron de llegar a 16. Desde el 2026-12-26, si la última sesión abierta fue una de esas, un Rel Volume de 0,5 o menos se da por cumplido (+0,25) y la casilla dice `(media sesión: no se mide)`. No se deja en 0 porque eso es justo lo que bajaba la nota de casi todas. Las notas ya guardadas del 27-nov y del 25-dic-2026 no se corrigen: la tabla no guarda el volumen. No cubre el modo UE, donde cada bolsa tiene su calendario.
- **Las columnas se mueven mientras se descarga.** Las casillas pendientes valen 0, así que con el orden por puntos activo las columnas pueden cambiar de sitio a medida que llegan datos.

### 7.7. Por qué "poco" y "mucho", y cómo se conserva el umbral de 16

**La regla.** Fuera de los ratios de solvencia, que ya seguían esta idea con sus tramos (§7.3), cumplir o incumplir "poco" vale unas 0,7 veces el peso de referencia y "mucho", unas 1,3 veces: casi el doble (entre 1,7 y 1,9 veces, según el redondeo).

**Por qué graduar:**

1. **Un corte binario pierde información.** Dividir por la mediana una variable normal reduce su correlación con el resultado cerca de un 20 % [19], y esa práctica está muy criticada en regresión [20].
2. **Cerca del umbral, el dato dice poco.** Las empresas gestionan sus resultados para quedar justo por encima de cero [21]. Con los grados, cruzar el umbral cambia la nota un 30 % menos (de 2 a 1,4 veces el peso).
3. **El riesgo no es lineal, pero conviene acotarlo.** La probabilidad de impago no crece de forma lineal con el apalancamiento [22], y los ratios extremos distorsionan los modelos, por lo que se suelen truncar [23]. Los tramos monótonos y acotados son la práctica habitual en *credit scoring* [24].

**Por qué no se gradúan P/S, Rel Volume y ATR.** Cumplirlos "mucho" no es mejor: un P/S mayor es más caro, un pico de volumen es ruido y el ATR va en dólares, así que depende del precio de la acción.

**Cómo se conserva el umbral.** El cambio es una dispersión que preserva la media [25]: con ±30 % y cortes cerca de la mediana, la nota esperada de cada criterio apenas cambia, así que el umbral de 16 sigue significando lo mismo aunque el máximo teórico suba de 22,75 a 26,31. Los cortes se fijaron en la mediana de las empresas que cumplen y de las que incumplen, redondeada a valores con sentido económico (P/E 15, margen 0).

**Comprobación con fichas reales** (5-nov-2026, antes y después del cambio, sin dilución):

| | Antes | Después |
|---|---|---|
| Máximo teórico | 22,75 | 26,31 |
| Mínimo teórico | −22 | −24,91 |
| Nota media (105 empresas aleatorias) | 7,94 | 7,86 |
| Máximo observado (105 aleatorias) | 21,5 | 22,02 |
| Empresas con ≥16 (105 aleatorias) | 19 | 19 (18 coinciden) |
| Empresas con ≥16 (120, con 15 elegidas a mano) | 31 | 31 (30 coinciden) |

En la selección sale `BANF` (16,75 → 15,88) y entra `BKE` (15,25 → 16,73). El orden casi no cambia (correlación de rangos de Spearman 0,99). El cambio por empresa es de 0,94 puntos de media y 3,01 como máximo. Con *bootstrap* sobre las 105 aleatorias, la coincidencia entre selecciones (índice de Jaccard) tiene un IC 95 % de 0,75–1,00 y la tasa de selección varía ±2,9 puntos porcentuales.

**Pasar el screener ya no garantiza 16 puntos.** Antes, una empresa que cumplía los 21 filtros tenía como mínimo 17,25 puntos; ahora, si los cumple todos por poco, 13,69. En la muestra no ocurre: las 10 empresas con 0 o 1 casillas sin cumplir superan 16 (la más justa, `ACIW`, con 16,03).

Límites de esta comprobación:
- **Es algo optimista.** Los cortes se ajustaron con la misma muestra, en un solo día.
- **Cobertura parcial.** La lista disponible era parcial (tickers de `A` a `DHR`, 700 empresas del Russell 3000), y 16 de las 136 fichas pedidas llegaron sin datos legibles por el proxy, sin que se haya investigado la causa.
- **No demuestra mayor capacidad predictiva.** Solo demuestra que la selección apenas cambia. Eso solo podrá medirse con la rentabilidad a posteriori de bolsa, cuyas puntuaciones anteriores y posteriores a este cambio no son comparables cerca de 16.

### 7.8. Escala de color

Con un solo verde y un solo rojo, un Current Ratio de 0,95 y otro de 0,2 se veían igual. Ahora cada casilla tiene cuatro niveles de intensidad, tanto si cumple como si incumple, calculados con los mismos tramos de la puntuación (§7.2).

| Nivel | Verde (cumple) | Rojo (incumple) | Cuándo se usa |
|---|---|---|---|
| 1 | `#c8f7c5` | `#f7c5c5` | Primer tercio del recorrido desde el umbral hasta el tramo "mucho" |
| 2 | `#6fe586` | `#ef9488` | Segundo tercio |
| 3 | `#4b916e` | `#df5646` | Último tercio |
| 4 | `#045f42` | `#a81818` | Tramo "mucho": el de más puntos, a favor o en contra |

Por ejemplo, en LT Debt/Eq (umbral 1, "incumple mucho" por encima de 2), un valor de 1,2 es nivel 1, 1,5 es nivel 2, 2 es nivel 3 y 3,14 es nivel 4.

**Casos particulares:**
- **Sin grados, nivel 1.** P/S, Rel Volume y ATR en los dos sentidos, y Perf 3Y al incumplir, porque una caída a 3 años no resta.
- **Pasado el óptimo, verde del nivel 1.** Un RSI sobre 70 o un Market Cap bajo 2 B cumplen, pero puntúan como "poco". Una distancia simple al umbral los pintaría en el verde más oscuro y contradiría los puntos.
- **Fondos propios negativos, rojo del nivel 4**, como el peor tramo (§7.4).
- **Dilución.** La alerta va en rojo del nivel 4, porque es un veto (§7.5). La falta de datos va en rojo del nivel 1 y la ausencia de alerta en verde del nivel 1, porque no diluir no es un mérito extra.
- **N/A, en naranja**, sin escala.

**Por qué el grado dentro de cada filtro, y no los puntos.** Con los puntos, casi todos los filtros técnicos quedarían pálidos por mucho que incumplieran, y el color repetiría lo que ya dice la fila de puntos. El coste es que un P/E en nivel 4 (−0,65) se ve tan oscuro como un Current Ratio en nivel 4 (−3): el color indica cuánto se aleja la empresa del criterio, no cuánto pesa ese criterio. Por eso LT Debt/Eq y Market Cap se destacan con otro recurso visual (§7.2).

**Por qué cuatro niveles fijos.** Los colores de una tabla con muchas celdas salpicadas se comparan peor que los de un degradado contiguo, y pocas clases de un mismo tono se distinguen con más fiabilidad [26]. Los tercios son una convención de presentación, sin respaldo empírico. La frontera que sí tiene significado es la del nivel 4, que coincide siempre con el tramo "mucho" de la puntuación; lo comprueba un test para todos los filtros con grados.

**Alternativas descartadas:**
- **Distancia relativa al umbral** (`|valor − umbral| / |umbral|`): divide por cero en los filtros con umbral 0 (SMA20, EPS Y/Y TTM, Perf).
- **Percentil entre las empresas comparadas:** un mismo valor cambiaría de color según con quién se compare.

**Legibilidad y daltonismo, medidos.** El contraste del texto en los ocho colores va de 5,18:1 a 7,72:1, por encima del mínimo de 4,5:1 de WCAG AA [27]. La separación de colores se ha calculado como ΔE en OKLab ×100, con la simulación de Machado et al. a severidad máxima [28], y aquí se toma 8 como objetivo práctico, sin que sea una norma:

- Dentro de cada escala, los niveles contiguos quedan entre 9,4 y 23,9.
- Un verde puro no servía: su tono más oscuro quedaba a 1,6 del rojo del nivel 3 con deuteranopia. Por eso los verdes medios y oscuros tienden algo al azul y sus luminosidades no coinciden con las de los rojos.
- Tres pares verde/rojo siguen bajo el objetivo: V1/N1 (6,5, el mismo par y el mismo valor que antes de la escala), V2/N1 (6,9) y V2/N2 (7,0). La tabla no añade ningún símbolo a la casilla, así que quien tenga deuteranopia o protanopia debería confirmar esos casos comparando el valor con la columna de condición.
- El borde del filtro destacado contrasta 2,49:1 sobre el rojo del nivel 4, menos que sobre los demás niveles. En ese nivel, lo que más lo distingue es la negrita.

### 7.9. Exclusión de sectores

**Para qué sirve.** La puntuación está pensada para empresas no financieras (§7.6). En bancos, aseguradoras, REITs y utilities, un apalancamiento alto es parte normal del modelo de negocio, y sus ratios de solvencia salen siempre mal sin que eso indique más riesgo. Por eso la literatura empírica de ratios contables los deja fuera de la muestra en vez de compararlos con el resto: Fama y French excluyen las empresas financieras porque *"el alto apalancamiento que es normal en ellas probablemente no tiene el mismo significado que en las no financieras"* [30], y en otros trabajos excluyen también las utilities, cuyos precios y dividendos están regulados [31]. El Z-score de Altman, la referencia de los ratios de quiebra, se estimó solo con empresas industriales [13]. El filtro permite hacer lo mismo aquí, o descartar cualquier otro sector que el usuario no quiera comprar.

**Por qué ocultar la columna y no restar puntos.** Excluir un sector es una decisión sobre **qué empresas se comparan**, no un juicio sobre su calidad. Restar puntos mezclaría las dos cosas: una empresa excluida seguiría compitiendo en el ranking y, además, la nota dejaría de medir solo el ajuste al screener. Ocultarla equivale a sacarla de la muestra, como en [30] y [31]. Los puntos de las demás empresas no cambian, porque cada empresa se puntúa por separado (§7).

**Qué sectores.** Los 11 del desplegable "Sector" del screener de Finviz, consultados el 2026-11-24 y fijados en el código (`SECTORES_FINVIZ` en `docs/logica.js`): Basic Materials, Communication Services, Consumer Cyclical, Consumer Defensive, Energy, Financial, Healthcare, Industrials, Real Estate, Technology y Utilities. No se incluye "Any", que equivale a no filtrar, ni "Custom", que es una selección múltiple solo para cuentas de pago. El sector de cada empresa es el que muestra su ficha de Finviz, así el filtro usa la misma clasificación que el screener.

**Parámetro de URL.** `?excluir_sectores=energy,financial` marca esas casillas al abrir la página. Usa los códigos de Finviz (los nombres en minúsculas y sin espacios, p. ej. `realestate`), separados por comas y sin distinguir mayúsculas. Un código desconocido se ignora y el log lo avisa, con la lista de códigos válidos. Sin el parámetro no se excluye nada.

**Limitaciones:**
- **Empresa sin sector conocido, visible.** Si la ficha de Finviz no llega o no trae el sector, la empresa no se oculta: no se puede saber si pertenece a un sector excluido. En la fila Sector sale `(desconocido)`.
- **La clasificación es la de Finviz.** Puede no coincidir con GICS ni con otras clasificaciones sectoriales, así que una misma empresa puede caer en sectores distintos según la fuente.
- **Lectura automática.** Las empresas ocultas no tienen celda en la fila de puntos, así que tampoco tienen marcas `data-*`. Si [bolsa](https://github.com/carlostechinnovation/bolsa) usara el parámetro, no recibiría nada de ellas; hoy no lo usa, porque el parámetro es nuevo.
- **La lista de sectores no se actualiza sola.** Si Finviz añade o renombra un sector, hay que editar `SECTORES_FINVIZ`. Mientras tanto, las empresas de un sector nuevo se ven siempre, porque no hay casilla para excluirlas.

## 8. Limitaciones funcionales generales

- **El significado de los códigos de filtro de Finviz no está documentado públicamente.** Se han verificado empíricamente comparando el número de resultados del screener con y sin cada filtro. Así se detectó y corrigió el mapeo de `ta_highlow52w_a5h`, que significa *"5 % o más **por encima del mínimo** de 52 semanas"* y no *"cerca del máximo"* como se interpretaba antes.
- **Solo se soportan los 21 filtros documentados en §4.1.** Un screener con otros códigos mostrará esas filas como `N/A`.
- **La web tiene una caché de 20 minutos, no un histórico.** La ficha de Finviz y la dilución de SEC EDGAR de cada empresa se reutilizan durante 20 minutos en el navegador que las descargó; repetir una comparación en ese plazo no gasta peticiones del cupo del proxy, que es lo que fija la duración de una comparación grande. La caducidad funciona como la frescura por antigüedad de HTTP (`max-age`) [43]. Los 20 minutos son decisión del propietario, y el riesgo de usar un dato viejo es pequeño:
  - Los **datos contables** (deuda, márgenes, BPA…) y las **acciones en circulación** de la dilución solo cambian cuando la empresa presenta un informe, como mucho cada trimestre (formulario 10-Q) [44]: en 20 minutos no cambian.
  - Lo que sí cambia durante la sesión es el **precio** y los criterios que dependen de él (P/E, RSI, SMA20, Rel Volume, ATR…). Un dato de la caché puede ir hasta 20 minutos por detrás. El log indica la hora de cada dato reutilizado, y `?sin_cache` obliga a descargarlo todo.
  - El proceso semanal (§9) abre siempre la web con `?sin_cache`, así que sus puntos y su precio nunca salen de la caché.

  Solo se guardan los resultados buenos: una ficha que no llegó o una dilución sin datos se vuelven a pedir. El seguimiento semanal de la puntuación de todas las empresas lo hace el proceso de [§9](#9-evolución-semanal-de-la-solvencia-de-todo-el-russell-3000), que sí guarda el histórico.
- **Sin capas de datos (Medallion).** Los demás proyectos del propietario separan sus datos en Bronce, Plata y Oro [29]. La web no guarda nada más allá de la caché de 20 minutos: cada comparación es un cálculo en memoria que se descarta al cerrar la página. El proceso semanal (§9) sí persiste, pero en una **sola tabla**, `finvizanalysis.solvencia`, por decisión del propietario. Es un dato ya elaborado (equivalente a Oro), y su Bronce sería la propia página leída, que no se conserva. Lo que bolsa lee de esta web lo sigue guardando bolsa en su schema `finviz_analysis`, expuesto en `bolsa_oro`.
- **Uso de Finviz.** Cada comparación descarga la ficha de cada empresa con un cupo limitado por el proxy (18 peticiones por minuto). [Bolsa](https://github.com/carlostechinnovation/bolsa) abre además la página de forma automática al preparar su email FUTURO, y el proceso semanal (§9) descarga una vez por semana la ficha de las ~2.600 empresas del Russell 3000, al mismo ritmo. No se extrae el screener. Conviene revisar que este uso siga siendo compatible con los términos de finviz.com.

## 9. Evolución semanal de la solvencia de todo el Russell 3000

La web responde a "¿por qué esta empresa no sale en mi screener?" para unas pocas empresas y en un momento dado. El **proceso semanal** (código Python fuera de `docs/`; detalle técnico en [diseno_informatico.md §6](diseno_informatico.md#6-proceso-semanal-de-solvencia-backend)) responde a otra pregunta: **¿cómo evoluciona la solvencia de todas las empresas, y se mueve el precio cuando lo hace la puntuación?** Para eso abre la propia web, con un navegador sin ventana, para todo el universo, y guarda cada semana la puntuación y el precio de cada empresa. Se lanza todas las noches a las 23:00 y cada lanzamiento decide si empieza el ciclo de la semana, reanuda uno que se cortó o no hace nada (§9.3).

### 9.1. Universo: el Russell 3000

"Todas las empresas" es el **Russell 3000**, el índice que cubre en torno al 98 % de la capitalización bursátil invertible de EE. UU. [39]. Es el mismo universo que usa [bolsa](https://github.com/carlostechinnovation/bolsa), así que las dos series se pueden cruzar. Se toma de la cartera completa del ETF iShares IWV, que lo replica y la publica a diario (`permanentes/russell3000_bruto.csv`, ~2.600 líneas), y se aplican los mismos filtros que en bolsa:

- se descartan los futuros, el efectivo y las posiciones sin mercado (`NO MARKET`, `Non-Nms`);
- se descartan los CVR, los *escrow* y los derechos;
- se quitan los tickers repetidos.

Quedan **2.582 tickers**, según la cartera del 2026-10-15. Hay un caso especial: iShares quita el guion en algunas clases de acciones (`BFB`) y Finviz lo necesita (`BF-B`). La repesca (§9.3) prueba la forma con guion cuando el nombre acaba en `CLASS X`. No se aplica de entrada porque `META` ("CLASS A") también acaba en A y no es una clase partida.

Alternativas descartadas:

- **Todos los valores de NYSE/NASDAQ/AMEX** (~6.000). Doblaría la duración (§9.3) y añadiría microcapitalizaciones con fichas de Finviz incompletas.
- **El screener completo de Finviz.** Exigiría cientos de peticiones adicionales por semana.

### 9.2. Qué se guarda: puntos de solvencia y precio

Cada semana se guarda una fila por empresa con `fecha`, `ticker`, `puntos_solvencia` y `precio`.

- **`puntos_solvencia`** son los puntos totales que muestra la web con el screener por defecto, `solventes`, incluido el −99 por dilución (§7.5). No es solo el bloque de deuda. La puntuación de §7 ya está construida para primar la solvencia: LT Debt/Eq, Debt/Eq y Current Ratio forman el bloque que más pesa (§7.1). Además es el número con el que se decide la compra (umbral de 16, §7.6). Guardar otro número obligaría a mantener dos definiciones de "solvente".
- **`precio`** es el campo `Price` de la misma ficha de Finviz y de la misma lectura (marca `data-precio` de la web). Así puntos y precio describen el mismo instante y salen de la misma fuente. Como el ciclo empieza a las 23:00 de Madrid, con la bolsa de Nueva York ya cerrada, es el cierre de ese día (§9.3).
- **`fecha`** es la del inicio del ciclo semanal, aunque los lotes terminen a la mañana siguiente o el ciclo se reanude otro día. Una fila por ciclo, no por día.
- **Empresas sin ficha de Finviz:** tampoco tienen fila tras la repesca. En la web valen 0 puntos (§7.6), pero ese 0 no es una puntuación. Guardarlo fabricaría caídas del 100 % en los `diff_*` y falsas correlaciones.
- **Lecturas sin terminar:** si la página no termina a tiempo, solo se guardan las empresas con ficha y con la dilución ya resuelta, porque sus puntos ya no cambian. Una empresa con la dilución pendiente podría perder 99 puntos después.

### 9.3. Lotes, lanzamiento diario y duración

La web despacha como mucho 18 peticiones por minuto al proxy (diseno_informatico §1). Cada empresa cuesta de 2 a 4: 1 ficha de Finviz y de 1 a 3 consultas a SEC EDGAR.

**Duración estimada.** Por la ley de Little (trabajo / ritmo [34]), 2.582 empresas tardan como mínimo entre (2·2.582 + 1)/18 ≈ 4,8 h y (4·2.582 + 1)/18 ≈ 9,6 h, sin contar los reintentos.

**Lotes.**

- El universo se lee en **lotes de 100**, unos 26 por semana. Cada lote es una apertura de la página con `?sin_cache=1&tickers=`.
- Se guarda en la base de datos al terminar cada lote. Una caída a mitad solo pierde el lote en curso, y el siguiente lanzamiento sigue donde iba.
- La espera máxima por lote es la de bolsa: `min(60, max(20, 2 · (4·N + 1) / 18))` minutos, es decir 45 min para N = 100. El factor 2 cubre que hasta la mitad de las peticiones necesiten un reintento.

**Lanzamiento diario y ciclo semanal.**

- **Por qué diario.** Antes la tarea se lanzaba una vez por semana (sábado 00:01). Si el servidor se reiniciaba durante las 5–10 h del recorrido, nadie relanzaba el proceso hasta la semana siguiente y se perdía la semana. Ahora la tarea se lanza todas las noches. Cada lanzamiento mira la fecha más reciente de la tabla y la traza del log, que tiene una línea por empresa leída. Un ciclo cortado se reanuda como mucho 24 h después, desde la última empresa guardada. Es la técnica clásica de punto de control y reanudación (*checkpoint/restart*) [42]: el progreso queda en almacenamiento persistente tras cada unidad de trabajo, aquí cada lote de 100.
- **Ciclo semanal.** Empieza un ciclo nuevo cuando el dato más reciente tiene 7 días o más. Con "7 o más", y no "más de 7", el ciclo cae siempre la misma noche de la semana. Si un ciclo no termina en esos 7 días, se abandona: sus filas se quedan en la tabla y el siguiente empieza de cero.
- **Por qué a las 23:00 (hora de Madrid).** La bolsa de Nueva York cotiza de 9:30 a 16:00, hora de Nueva York [41]. En hora de Madrid, cierra a las 22:00 y abre a las 15:30; una hora antes (21:00 y 14:30) en las semanas de marzo y de octubre-noviembre en que solo uno de los dos países ha cambiado de hora. A las 23:00 el mercado ya está cerrado y quedan al menos 15 h hasta la apertura siguiente. Un ciclo normal, de 5–10 h, lee todas las empresas con un único cierre: el del día de inicio.
- **Lo que se pierde respecto al fin de semana.** Las empresas leídas en una reanudación miden el cierre de otro día. Es el precio de no perder la semana, y solo afecta a los ciclos cortados. Si se quiere que el ciclo mida el cierre del viernes, como antes, el primer ciclo debe empezar un viernes por la noche. El día de la semana lo fija el primer ciclo, y se desplaza un día si un ciclo cae antes de guardar su primer lote.
- **Tope por lanzamiento: 22 h.** Un lanzamiento no empieza lotes pasadas 22 h, así que nunca se solapa con el de la noche siguiente. Si alguna vez lo alcanza, lo que falte lo sigue ese siguiente lanzamiento.
- **Email.** Se envía una vez por ciclo, al terminarlo, con la tabla completa. Si el envío falla, el ciclo no se da por terminado y la noche siguiente se reintenta.
- **Cupo de r.jina.ai.** El cupo es por IP. Los días laborables el ciclo puede coincidir con otros procesos del mismo servidor que abran la web (bolsa). Los bloqueos del proxy se ven en el resumen.

**Repesca.** Tras la pasada principal hay dos rondas, a los 2 y a los 4 minutos, solo con las empresas que siguen sin ficha: los fallos de red llegan a rachas.

**Bloqueos del proxy.** Tras un lote con bloqueo de r.jina.ai se esperan 16 minutos. El bloqueo solía durar unos 15 minutos para todos sus usuarios anónimos, pero el 22-dic-2026 Jina encadenó bloqueos de una hora (diseno_informatico §5). Desde entonces, las fichas de Finviz se piden primero al proxy propio, con Jina como respaldo. Desde el 23-dic también la SEC, que limitaba a las IP de Jina y dejaba la dilución sin datos (diseno_informatico §1). El proxy propio pide de una en una, con una espera al azar de 0,8 a 2 s, como bolsa, para no lanzar ráfagas contra Finviz ni la SEC. La SEC pide expresamente a los clientes automáticos que se identifiquen y no pasen de 10 peticiones por segundo (SEC, *Accessing EDGAR Data*, https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data). Los datos y los puntos son los mismos: la misma ficha de Finviz, leída por otro camino.

### 9.4. Variaciones `diff_*`

Para cada empresa, a partir de su **último dato conocido** (puntos *P* en la fecha *F*), `diff_X` = (*P* − *P*<sub>ref</sub>) / |*P*<sub>ref</sub>| × 100. *P*<sub>ref</sub> es el dato más reciente de esa empresa con fecha ≤ *F* − X, para X = 1 semana y 1, 3, 6, 9 y 12 meses de calendario.

- **Tolerancia de 6 días.** El dato de referencia no puede ser más de 6 días anterior a *F* − X. Con ejecuciones semanales, una semana sin dato deja el `diff` vacío en vez de comparar en silencio con hace dos semanas.
- **Base cero o negativa.** Con *P*<sub>ref</sub> = 0 la celda queda vacía. Con *P*<sub>ref</sub> negativo se divide por su valor absoluto, para que el signo del `diff` siga diciendo si la puntuación sube o baja. Es una convención: la variación porcentual no es simétrica y se dispara con bases pequeñas [36]. Con el −99 por dilución salen porcentajes muy grandes (pasar de 20 a −79 es −495 %). Por eso el top y el bottom 10 del resumen se eligen y se ordenan por la diferencia en puntos (§9.6); el % va en su columna.
- **Formato y redondeo.** Siempre con un decimal, en tanto por cien y con redondeo comercial (`+3,0 %`).

### 9.5. Tabla de detalle (HTML adjunto)

El adjunto empieza con tres líneas:

- `PROYECTO:` el nombre del proyecto;
- `EJECUCIÓN:` el periodo, de la primera a la última descarga de empresa, en formato `dd-mmm-aaaa hh:mm` (p. ej. `de 27-nov-2026 23:00 a 28-nov-2026 04:54`);
- `OBJETIVO:` "guardar PUNTOS DE SOLVENCIA de todas las empresas y calcular CAMBIOS en los puntos de cada empresa." (el del modo UE, en §10.6).

Debajo van la leyenda, los filtros y la tabla de detalle, con una fila por empresa:

- `ticker`, con un enlace a la web con esa empresa;
- `Sector`, uno de los 11 de Finviz, o `(desconocido)`;
- `Nombre`, el de la empresa en el universo, tal cual. En EE. UU. viene en mayúsculas y abreviado por iShares (`APPLE INC`; como mucho unos 34 caracteres). Los nombres muy largos se cortan con `…` para no ensanchar la tabla, y el completo se ve al pasar el ratón;
- `puntos_solvencia`, de su último dato;
- `Dilución`, el resultado de la comprobación de §6 en esta ejecución: `ok`, `alerta` (lleva el −99, en rojo claro) o `sin datos` (no se pudo comprobar, que no es lo mismo que `ok`). Vacío si el dato es de una ejecución anterior;
- `fecha` de su último dato;
- `diff_last_week_puntos`, la variación semanal en puntos, con la misma referencia que `diff_last_week`;
- los seis `diff_*`, en %;
- `Correlación Δpuntos semana VS incremento_precio semana siguiente`, la correlación predictiva de §9.7. Su cabecera se parte en dos líneas para no ensanchar la columna.

Las columnas `Dilución`, `diff_*` y la de correlación solo salen si alguna empresa tiene dato; la leyenda dice cuáles faltan. Con pocas ejecuciones, casi todas estarían vacías.

Al abrirlo, se ordena por `diff_last_week_puntos` de mayor a menor, con las celdas vacías al final. No por `diff_last_week`, porque el % se dispara con notas cercanas a 0 (§9.4): el 25-dic-2026 los extremos eran +2.500 % y −2.500 %, y no eran grandes cambios.

**Cambiar el orden.** Al pinchar en un campo de la cabecera, la tabla se ordena por él; al pinchar otra vez, se invierte. La primera vez, los números y la fecha van de mayor a menor, y `ticker`, `Sector` y `Nombre`, de la A a la Z y sin distinguir mayúsculas (en la UE hay nombres como `adidas AG`). Una flecha en la cabecera indica la columna y el sentido. Las celdas sin dato (y el sector `(desconocido)`) van al final en los dos sentidos, y los empates se ordenan por ticker. Se compara el valor sin redondear, no el que se muestra. Los filtros se mantienen al ordenar.

Colores, con escalas secuenciales y divergentes de un solo tono según ColorBrewer [26]:

- **Puntos de 16 o más:** escala de verdes, más intensa cuantos más puntos, del umbral al máximo teórico de 26,31 (§7.1; 25,01 en el modo UE, §10.5). La escala es fija para que un color signifique lo mismo todas las semanas.
- **Puntos por debajo de 16:** fondo gris claro, sin el sufijo `(poco)` de la web (§7.6). El umbral es el mismo: 16 exacto ya va en verde. El sufijo sobra en la tabla: el propio número dice si está por debajo de 16, así que el color no es la única forma de leer el dato [27], y sin él la columna es más estrecha.
- **`diff_*`:** rojos si son negativos y verdes si son positivos, más intensos cuanto mayor es |diff|, con saturación en ±100 % (±5 puntos en `diff_last_week_puntos`, el mismo valor que avisa de un salto, §9.6). El texto pasa a blanco sobre los fondos oscuros para mantener el contraste [27].
- **Correlación:** la misma escala divergente, con blanco en 0, rojo si es negativa y verde si es positiva, saturada en ±1, el máximo de ρ. Lleva un `*` si es significativa tras Benjamini-Hochberg (§9.7). Así el color no es la única forma de leerla [27], y se separa lo que puede ser azar de lo que no: con 8 pares, |ρ| < 0,74 no es significativa al 5 % ni siquiera antes de corregir [35], por intenso que sea el color. Al pasar el ratón, la celda dice cuántos pares tiene la empresa y si es significativa, o cuántos le faltan.

La leyenda, encima de la tabla, dice:

- "Puntos: gris si < 16; escala de verdes >= 16. Máximo teórico: 26,31" (25,01 en el modo UE).
- "Diferenciales (diff): variación en % del último dato de cada empresa frente al de hace una semana, 1, 3, 6, 9 y 12 meses. El semanal va también en puntos (diff_last_week_puntos), porque el % se dispara con notas cercanas a 0. Colores rojo a verde."
- "En gris y cursiva: empresas sin dato en esta ejecución. Se muestra el último conocido, con su fecha, y sus diferenciales son los de entonces."
- Si sale la columna: "Dilución: "alerta" = las acciones en circulación crecen un 20 % o más en un año (−99 puntos); "sin datos" = no se pudo comprobar."
- Si falta alguna: "Columnas que aún no salen, por no tener ningún dato: …"
- "Correlación Δpuntos semana VS incremento_precio semana siguiente: rho de Spearman, con todo el histórico de cada empresa, entre la variación SEMANAL de los puntos y la del precio la SEMANA SIGUIENTE. Colores rojo (negativa), blanco (0) y verde (positiva); * = significativa tras Benjamini-Hochberg. Requiere al menos 8 pares de semanas consecutivas (10 ejecuciones seguidas); al pasar el ratón se ve cuántos tiene."

**Filtros.** Hay cuatro, encima de la tabla, y se suman: una empresa se ve solo si pasa los cuatro.

- **Buscar ticker o nombre.** Una caja de texto encima de la tabla deja ver solo las empresas cuyo ticker **empieza por** lo escrito o cuyo nombre lo **contiene**, sin distinguir mayúsculas: `AA` muestra AA, AAL, AAPL…, y `apple` muestra AAPL aunque no se recuerde el ticker. Vacía, no filtra.
- **Con 16 puntos o más.** Casilla **marcada al abrir el fichero**: por debajo del umbral la empresa no es candidata (§7.6), así que de partida solo se ven las solventes, las mismas en las que se centra el resumen (§9.6). Al desmarcarla se ven todas.
- **Ocultar las que no tienen dato en esta ejecución.** Casilla **marcada al abrir**, con cuántas son. El detalle parte del último dato conocido de cada empresa, que puede ser de hace semanas (p. ej. si ha dejado de cotizar): sin este filtro, una nota antigua de 16 o más parecería de una solvente actual. Al desmarcarla salen en gris y cursiva, sin verdes ni rojos. El título de la tabla las cuenta aparte.
- **Excluir sectores.** El mismo filtro que la web (§7.9): una casilla por sector, todas sin marcar, que oculta las empresas de los sectores marcados. Las de sector desconocido no se ocultan. Es el único filtro de la web que se puede trasladar: el screener se aplica al puntuar, y aquí los puntos ya vienen calculados con `solventes`.

Debajo, un contador dice cuántas empresas se ven y, de las buscadas, cuántas oculta cada filtro: `0 de 2549 empresas (ocultas: 1 por tener menos de 16 puntos)`. Así, al buscar una empresa que no llega a 16 puntos se ve que está oculta, no que falta.

**De dónde salen el sector y el nombre.** No se guardan en la tabla de puntos: se leen del universo al hacer el informe, sin peticiones extra. El nombre es la columna `Name` del universo, en EE. UU. y en la UE.

- **EE. UU.:** el sector GICS de la cartera del IWV (§9.1), traducido a los nombres de Finviz con la misma tabla que bolsa: Materials → Basic Materials, Communication → Communication Services, Consumer Discretionary → Consumer Cyclical, Consumer Staples → Consumer Defensive, Financials → Financial, Health Care → Healthcare e Information Technology → Technology; Energy, Industrials, Real Estate y Utilities se llaman igual.
- **UE:** el sector de Yahoo, el mismo que muestra la web (§10.4).

En EE. UU. **puede no coincidir con el de la web**, que es el de la ficha de Finviz (§7.9): la traducción iguala los nombres, no el reparto de empresas. Se prefirió a leer el sector de la web en cada ciclo (decisión del propietario, 2026-12-19) porque no cambia la web ni las tablas y vale también para los informes de ciclos ya hechos. GICS es además una clasificación contrastada: agrupa mejor que SIC, NAICS y Fama-French las empresas con rentabilidades, múltiplos y ratios financieros parecidos [53]. Una empresa que ya no está en el universo sale como `(desconocido)`.

**Tabla compacta.** Cada empresa ocupa una sola línea aunque la ventana sea estrecha: las celdas no parten el texto y la tabla va dentro de un marco con barra de desplazamiento horizontal y vertical. La cabecera queda fija al bajar.

### 9.6. Resumen ejecutivo (cuerpo del email)

**Asunto:** `SOLVENCIA - <mercado> - Puntos <empresas con puntos> empresas (<fecha del ciclo>)`, p. ej. `SOLVENCIA - EEUU - Puntos 2565 empresas (27-nov-2026)`. El mercado (`EEUU` o `UE`, §10.6) dice de qué universo es el informe. Si el proceso falla, el aviso lleva el asunto `SOLVENCIA - <mercado> - ERROR en el proceso de solvencia`.

**Cuerpo.** Empieza por un **encabezado** con el nombre del proyecto y el mismo objetivo que el adjunto (§9.5; el del modo UE, en §10.6), con las etiquetas en negrita, para que quien lo reciba sepa de un vistazo de qué proyecto es y para qué sirve:

> **Proyecto:** finviz_analysis<br>
> **Objetivo:** guardar PUNTOS DE SOLVENCIA de todas las empresas y calcular CAMBIOS en los puntos de cada empresa.

Después va en secciones `TÍTULO: texto`, cada una con sus viñetas, y en este orden:

- **`AVISOS:`** solo si hay tickers sin pedir o lotes fallidos.
- **`EJECUCIÓN:`**
  - periodo, de la primera a la última descarga, en formato `dd-mmm-aaaa hh:mm`;
  - duración total, con el número de lotes;
  - estadísticas de los lotes de 100: duración mínima, media, máxima y desviación típica;
  - número de lotes con bloqueo del proxy.
- **`EMPRESAS:`** `total=` tickers pedidos, cuántos tienen puntos y cuántos no tienen ficha en Finviz (en Yahoo, en el modo UE); si los hay, cuántos no se llegaron a pedir.
- **`PUNTUACIONES:`**
  - remite al HTML adjunto para el detalle;
  - mínimo, media, máximo y desviación típica (muestral) de la última ejecución, **solo de las empresas con 16 puntos o más** (las solventes, §7.6), con cuántas son y de cuántas con puntos: `En la última ejecución (sólo empresas >= 16 puntos): Mínimo …, media …, máximo …, desviación típica … (439 empresas tienen >=16 puntos, de 2558 empresas disponibles).`;
  - cuántas empresas tienen 16 puntos o más, con la nota `--> Sólo nos interesan éstas, que son solventes. El resto no las miro ya.`: por debajo del umbral la empresa no es candidata y su evolución no se sigue en el resumen (sí en el adjunto);
  - **Top 10 que más suben y que ahora tienen >=16 puntos** y **Bottom 10 que más bajan y que continúan con >=16 puntos**, entre la última y la penúltima ejecución, cada uno con su tabla debajo (`Ticker`, `Sector` y `Nombre` (los de §9.5), `Puntos antes`, `Puntos ahora`, `Dif. puntos` y `Dif.% última semana`). Esta última es el `diff_last_week` del adjunto mientras los ciclos sean semanales. Si entre las dos últimas ejecuciones pasaran más de 13 días, el resumen seguiría comparándolas (las fechas van en el título de la tabla) y `diff_last_week` quedaría vacío (§9.4). Solo entran las empresas con dato en las dos y con 16 puntos o más en la última: el top recoge las que siguen siendo solventes o lo acaban de ser, y el bottom las solventes que se debilitan sin haber caído todavía del umbral. Las 10 filas se eligen y se ordenan por la diferencia en puntos (§9.4): el top, de la que más sube a la que menos, y el bottom, de la que más baja a la que menos. El ticker enlaza a la ficha de la empresa en Finviz (`https://finviz.com/stock?t=<ticker>&p=w`), o en Yahoo en el modo UE (§10.6). Con una sola ejecución, las dos viñetas dicen "Hace falta una segunda ejecución para comparar";
  - **Entran en >=16 puntos** y **Salen de >=16 puntos**: todas las empresas con dato en las dos últimas ejecuciones que cruzan el umbral de compra, con la misma tabla. Es el cambio que más importa para decidir, y el top y el bottom no lo recogen: una empresa puede cruzarlo por 0,25 puntos, y las que salen no están en el bottom;
  - **Saltos de 5 puntos o más, conviene revisarlos**: empresas de cualquier puntuación que cambian mucho en una semana, con el estado de la dilución. Los datos contables cambian poco de una semana a otra, así que un salto suele ser un informe nuevo, una alerta de dilución que aparece o desaparece, o un dato erróneo de la fuente. El umbral (`analisis.aviso_salto_puntos`) se fijó con el ciclo del 25-dic-2026: solo 2 empresas de 2.548 llegaban a 5 puntos (HY, −16,64, y PRM, −5,25). Si hay más de 10, salen las 10 mayores y cuántas son en total. Con una sola ejecución no salen ni los cruces ni los saltos.
- **`CORRELACIÓN "PUNTUACIÓN VS PRECIO":`** el estudio de §9.7.
- **`ESPACIO EN DISCO:`**
  - la carpeta de datos del proceso (estados, informes y logs);
  - la tabla en MariaDB (datos más índices, según `information_schema`; en InnoDB es una estimación).

  No incluye el entorno Conda, que ocupa unos cientos de MB y casi no cambia.

### 9.7. ¿Si la puntuación sube, sube el precio?

**La medida.** Para cada empresa se calculan sus pasos semanales: entre dos ejecuciones consecutivas, como mucho 10 días entre ellas.

- Δ*p*<sub>t</sub> es la variación de los puntos y *r*<sub>t</sub> la rentabilidad del precio en el mismo paso.
- Se mide con el **coeficiente de Spearman** [32]. Es de rangos, así que no supone linealidad ni normalidad y aguanta los saltos de −99 por dilución y las colas gruesas de las rentabilidades.

**Por qué predictiva.** La que se publica por empresa (columna `Correlación Δpuntos semana VS incremento_precio semana siguiente` del adjunto; `corr_puntos_precio` en el código) es la **predictiva**: Δ*p*<sub>t</sub> frente a *r*<sub>t+1</sub>, es decir, si la puntuación sube esta semana, ¿sube el precio la semana siguiente?

**Qué no es.** No compara el `diff_last_week` de una empresa (una sola semana, en %) con la variación de su precio en esa misma semana. Un solo par no da una correlación. Además, Δ*p* va en puntos y no en %: dentro de una misma empresa los puntos ya están en la misma escala, y el % se dispara con el −99 por dilución y con bases cercanas a 0 (§9.4). Por eso la cabecera dice "semana" y "semana siguiente" (decisión del propietario, 2026-12-21, frente a "Diff_puntos VS incremento_precio (last_week)").

- **La simultánea está contaminada.** Varios criterios del screener dependen del propio precio: precio sobre la SMA20, Perf 26W, Perf 3Y, distancia al mínimo de 52 semanas, RSI y, a través del precio, P/E, P/S y EV/Sales. Una correlación simultánea saldría positiva en parte de forma mecánica. Se muestra solo como referencia.
- **La predictiva es la pregunta útil.** Si los mercados descuentan de inmediato la información pública [38], no debería haber relación predictiva. La evidencia de deriva tras la publicación de resultados [37] y de que las señales contables predicen rentabilidades [7] justifica buscarla.

**Mínimo de datos.** Cada empresa necesita **8 pares** (10 ejecuciones seguidas). Con *n* = 8 hace falta |ρ| ≥ 0,74 para ser significativa al 5 % [35]. Con menos, el coeficiente es demasiado ruidoso y la celda queda vacía. Hasta tener ese histórico, el resumen dice "datos insuficientes" y cuántas ejecuciones hay.

**Muchas empresas a la vez.** Con unas 2.600 empresas, al 5 % saldrían unas 130 "significativas" por azar. Se corrige con **Benjamini-Hochberg** [33], que controla la proporción esperada de falsos descubrimientos (5 %). Es el mismo criterio que bolsa usa para publicar subgrupos. El resumen da:

- cuántas empresas tienen datos suficientes;
- la mediana de ρ;
- el % con ρ > 0;
- cuántas son significativas, positivas y negativas, tras la corrección.

**Correlación conjunta.** Además se calcula una correlación con todos los pares de todas las empresas. Su *p* es optimista, porque las empresas de una misma semana comparten el movimiento del mercado y los pares no son independientes [40]. Se lee como indicación, no como contraste formal.

### 9.8. Limitaciones del proceso semanal

- **El universo es una foto.** La cartera de IWV se actualiza a mano (diseno_informatico §10.2). Las altas y bajas del índice no entran solas, y las empresas que dejan de cotizar salen "sin ficha".
- **La puntuación evoluciona con la web.** Si cambian los pesos de §7, las series antes y después del cambio no son comparables. Habría que anotar la fecha del cambio al interpretar los `diff_*`.
- **Precio de Finviz.** Es el último cotizado que muestra la ficha, sin ajustar por dividendos. La rentabilidad semanal de las empresas que reparten dividendo se infravalora ligeramente en la semana del pago.
- **Correlación no es causalidad.** Una relación predictiva positiva diría que la puntuación anticipa el precio, no que lo cause. Con pocas semanas por empresa el estudio tiene poca potencia: que no se detecte relación no prueba que no exista.

### 9.9. ¿Cuántas apuestas distintas hay entre las solventes?

El screener prima el mismo tipo de empresa, así que muchas solventes pueden moverse juntas. El resumen dice a cuántas apuestas equivalen, con el rango efectivo de su matriz de correlaciones [52]: *n*² / Σρ². Vale *n* si ninguna se mueve con otra y 1 si todas se mueven igual.

- **Datos:** rentabilidades semanales menos la media de todas las empresas esa semana. ρ² es el R² ajustado, que descuenta el ruido de tener pocas semanas.
- **Mínimo:** 26 semanas por empresa (`analisis.min_semanas_apuestas`). Hasta tenerlas, el email no dice nada. Es una cifra orientativa y no cambia los puntos.

## 10. Modo UE (`?mercado=ue`)

Finviz solo cubre acciones de EE. UU. El **modo UE** aplica la misma puntuación de solvencia a las empresas europeas de [BOLSA UE](https://github.com/carlostechinnovation/bolsa) y responde a las mismas dos preguntas que en EE. UU.: "¿por qué esta empresa no sale?" (la web, con `?mercado=ue`) y "¿cómo evoluciona la solvencia de todas?" (el proceso semanal con `config/configuracion_ue.yml`). Sin el parámetro, o con `?mercado=eeuu`, la web es exactamente la de siempre. Un valor desconocido avisa y usa EE. UU.

Decisiones del propietario (2026-12-02 y 2026-12-13):

- **Mismo repositorio y misma lógica.** Filtros, pesos, tramos, dilución, orden, sectores y cola del proxy son los de `docs/logica.js`. Solo cambia la **fuente de la ficha**: Finviz y SEC EDGAR en EE. UU., Yahoo en la UE. Las dos fuentes entregan la ficha con las mismas etiquetas que la de Finviz (P/E, Debt/Eq, LT Debt/Eq…), así que la puntuación, la escala de color y las marcas `data-*` que leen bolsa y el proceso semanal no cambian.
- **Mismos pesos y mismo umbral de 16 puntos** en esta primera versión, con una revisión tras unos 8 ciclos (FA-UE-CALIBRACION en `mejoras.json`, §10.7).
- **Ningún dato se publica.** Como con Finviz, cada navegador pide los datos de Yahoo a través del proxy propio, con `r.jina.ai` de respaldo (diseno_informatico §14.1); en el repositorio solo está la tabla de sectores (§10.4), que se genera del universo de bolsa.

Por qué tiene sentido trasladar la puntuación sin reestimarla:

- Las regularidades de las acciones de EE. UU. (tamaño, valor, momento) aparecen también en Europa [45][46].
- El apalancamiento, la liquidez y la rentabilidad operativa predicen la insolvencia con independencia del mercado [12][13].
- La emisión de acciones predice peores rentabilidades también fuera de EE. UU., en 41 países [47], así que el veto por dilución (§7.5) conserva su fundamento.
- Un modelo lineal con pesos de criterio experto funciona casi tan bien como uno estimado [8]. Lo que no se sabe todavía es si el umbral de 16 corta en el mismo sitio de la distribución europea (§10.5).

### 10.1. Universo: las bolsas de la zona euro de BOLSA UE

Las empresas del mercado principal de las bolsas de **14 países de la zona euro** (Alemania, Francia, Italia, Finlandia, Grecia, España, Países Bajos, Bélgica, Austria, Portugal, Lituania, Estonia, Irlanda y Letonia) que tienen datos de solvencia en Yahoo: 1.537 el 31-dic-2026 (en `permanentes/indices_ue.csv`, el mismo fichero de bolsa, copiado fuera de git como el del Russell 3000). Es el mismo universo que el FUTURO UE de bolsa, así que las dos series se pueden cruzar. Los tickers llevan el sufijo de Yahoo (`SAP.DE`, `ITX.MC`, `ENEL.MI`, `OMV.VI`…).

Hasta el 1-ene-2027 eran las 195 de los seis índices (DAX, CAC 40, IBEX 35, FTSE MIB, ATX y AEX). Se amplió a la vez que bolsa, por decisión del propietario. Las nuevas son sobre todo empresas pequeñas: habrá más empresas "sin ficha" y precios de valores que apenas se negocian, cuyos criterios técnicos significan poco. La primera semana, las nuevas no tienen cambio de puntos, porque no hay dato anterior. Solo hay acciones en euros.

### 10.2. Fuente: tres peticiones a Yahoo por empresa

| Petición | Qué trae | Para qué |
|---|---|---|
| Gráfico diario de 5 años, con dividendos y *splits* | Velas, precio y *splits* | Precio, criterios técnicos y ajuste de la dilución |
| Series fundamentales (3 años) | Balance y acciones ordinarias (trimestrales y anuales); ingresos, beneficio bruto y operativo de 12 meses; beneficio neto trimestral | LT Debt/Eq, dilución y los ratios que falten en la página de estadísticas |
| Página de estadísticas clave | Ratios ya calculados por Yahoo, ingresos y beneficio bruto | Market Cap, P/E, P/S, márgenes, Debt/Eq, Current Ratio… |

En EE. UU. una empresa cuesta de 2 a 4 peticiones; aquí siempre 3, porque la dilución reutiliza las series y el gráfico de la ficha. Cuando Yahoo ya publica un ratio calculado se toma tal cual; solo se calculan los que no publica (FA-UE).

**Ratios que faltan en la página.** Yahoo deja a veces vacías (`--`) las cuentas de una empresa en la página de estadísticas y las publica en las series. El 2026-12-23 pasaba en más de la mitad de una muestra de 40 empresas (Inditex, BMW, Air Liquide…). Esos ratios se calculan con las series, con numerador y denominador de la misma fecha; lo que la página sí trae no se toca:

| Ratio | Cálculo de respaldo |
|---|---|
| Oper. Margin | Beneficio operativo / ingresos, 12 meses (la definición de Finviz; la página de Yahoo da el del último trimestre) |
| Gross Margin | Beneficio bruto / ingresos, 12 meses |
| EPS Y/Y TTM | Beneficio neto del último trimestre frente al del mismo trimestre del año anterior, solo si aquel fue positivo |
| Debt/Eq | Deuda total / patrimonio neto. No en bancos y aseguradoras (sin pasivo corriente en su balance): Yahoo no se lo da y sigue en N/A |
| Current Ratio | Activo corriente / pasivo corriente |
| Book/sh | Patrimonio neto / acciones ordinarias |

Float e Inst Own no están en las series: siguen en N/A (0 puntos). P/S y EV/Sales no se calculan, porque algunas empresas publican sus cuentas en una divisa distinta de la de cotización. El log dice qué ratios se han calculado.

**Empresa sin ficha.** Una empresa sale "sin ficha" (0 puntos, como en EE. UU.) si Yahoo no conoce el ticker o si, después de calcular los ratios que faltan, tiene menos de 6 de los 15 datos que se leen. Sin esa regla, una empresa sin cuentas saldría con unos pocos puntos de criterios técnicos que parecerían una puntuación. El 2026-12-23 le pasaba a Banca Mediolanum (`BMED.MI`, 5 de 15). Michelin (`ML.PA`), que antes salía sin ficha, ya la tiene gracias a las series. La celda dice el motivo ("Yahoo no publica los fundamentales de la empresa (N de 15 estadísticas clave con dato)").

### 10.3. La ficha UE, filtro a filtro

Las definiciones de lo que se calcula son las mismas que usa bolsa en `ratios_ue.py`, para que una empresa no tenga un RSI en un proyecto y otro distinto en el otro.

| Campo | De dónde sale en la UE |
|---|---|
| Market Cap, P/E, Forward P/E, P/S, EV/Sales, Oper. Margin, Current Ratio, Shs Float, Book/sh | Estadísticas clave de Yahoo, tal cual |
| Debt/Eq | Estadísticas clave (*Total Debt/Equity*), que Yahoo da en %: se divide entre 100 |
| Inst Own | *% Held by Institutions* de Yahoo |
| LT Debt/Eq | Deuda a largo plazo con arrendamientos (si no hay, deuda a largo plazo) / patrimonio neto (si no hay, el de los accionistas comunes), del último balance |
| Gross Margin | Beneficio bruto / ingresos, de los últimos 12 meses. Si son iguales (bancos y aseguradoras, que no tienen coste de ventas) es N/A, no un 100 % |
| EPS Y/Y TTM | Aproximación: crecimiento interanual del beneficio del último trimestre (*Quarterly Earnings Growth (yoy)*). El TTM interanual necesita 8 trimestres y Yahoo da 5 |
| Short Float | Sin dato en Europa: N/A, vale 0 (FA-UE-CORTOS) |
| Price | Último cierre del gráfico |
| SMA20 | Distancia del precio a la media de los últimos 20 cierres |
| RSI (14) | Wilder [52], con su media exponencial de factor 1/14 |
| ATR (14) | Media simple del rango verdadero de las últimas 14 sesiones |
| Rel Volume | Volumen de la última sesión / media de las últimas 63 |
| 52W Low | Distancia al mínimo de las últimas 252 sesiones |
| Perf Half Y, Perf 3Y | Rentabilidad de 126 y de 756 sesiones |
| Dilución | Acciones ordinarias de hoy frente a las de hace unos 12 meses (§10.4) |

Las velas sin cierre se descartan antes de calcular: Yahoo publica a veces una vela del día en curso con el cierre vacío, que en bolsa ya hizo perder subgrupos enteros.

### 10.4. Dilución y sectores

**Dilución.** Sustituye a SEC EDGAR (§6). Se compara el número de acciones ordinarias del último dato con el de hace unos 12 meses, con el mismo cálculo de `calculaDilucion`, el mismo umbral del 20 % y el mismo −99 (§7.5). Antes se ajusta la cifra antigua por los *splits* del gráfico: sin ese ajuste, un *split* 2:1 parecería una emisión del 100 %, el falso positivo que en EE. UU. dio IESC. Sin datos suficientes sale "(SIN DATOS: ver a mano)", como en EE. UU. Las emisiones de acciones predicen peores rentabilidades también en Europa [47].

**Sectores.** Los de Yahoo son los de Finviz con un nombre distinto ("Financial Services" es "Financial"), así que el filtro "Excluir sectores" (§7.9) funciona igual. Para no gastar una petición más por empresa, el sector sale de `docs/sectores_ue.csv`, generado del universo de bolsa. Un ticker que no está en él sale como "(desconocido)" y no se oculta. Hoy le faltan `ML.PA`, `DISL.BR` e `IGR1R.RG`, que no tienen sector en el universo de bolsa.

### 10.5. Puntuación, umbral y máximo

- **Mismos pesos y tramos que en EE. UU.** (§7.2 y §7.3).
- **Máximo teórico: 25,01**, no 26,31. Short Float no tiene dato en Europa y su fila vale 0, así que se pierden sus +1,3 puntos posibles. Por eso la escala de verdes del informe UE (§9.5) llega a 25,01.
- **Umbral: 16 puntos**, el mismo que en EE. UU. (decisión del propietario, 2026-12-13). En proporción del máximo, 16 sobre 25,01 es más exigente que 16 sobre 26,31: equivale a unos 16,8 en la escala de EE. UU. Es intencionado mientras no haya datos: con el mismo número, las compras UE y EE. UU. de bolsa se pueden comparar sin una conversión que aún no se puede validar.
- **Primera observación.** En una muestra de 27 empresas del universo leídas el 2026-12-13, todas tuvieron ficha y solo 4 llegaron a 16 (SAP.DE 16,66; ITX.MC 17,12). Es una muestra pequeña, pero apunta a que en Europa pasarán el umbral menos empresas que en EE. UU. (§10.7). No se corrige el umbral sin datos: lo decidirá FA-UE-CALIBRACION.

### 10.6. Proceso semanal UE

Es el mismo proceso de §9 con `--config config/configuracion_ue.yml`. Comparte el código y cambia solo la configuración:

- **Universo:** el de §10.1, 1.537 empresas en 16 lotes.
- **Datos propios:** tabla `finvizanalysis.solvencia_ue` (mismas columnas que `solvencia`), carpeta `C:\finvizanalysis\ue\` y logs `finvizanalysis_ue.log` y `finvizanalysis_ue_lanzamiento.log`. El ciclo se reanuda leyendo las líneas `CICLO` y `TICKER` del log (§9.3), así que los dos mercados no pueden compartirlo.
- **Email:** `SOLVENCIA - UE - Puntos N empresas (dd-mmm-aaaa)`, con el objetivo "guardar PUNTOS DE SOLVENCIA de las empresas de las bolsas de 14 países de la zona euro y calcular CAMBIOS en los puntos de cada empresa". Los tickers enlazan a su ficha de Yahoo. La escala de verdes llega a 25,01 y el umbral es 16.
- **Duración.** Por la ley de Little [34], con el proxy propio, 3 · 1.537 peticiones de 1,2 a 2,4 s son de 1,5 a 3 h por ciclo. Si todo va por `r.jina.ai`, 3 · 1.537 / 18 ≈ 4 h 20 min como mínimo, más repescas: no cabe en un lanzamiento y el ciclo sigue al día siguiente. La espera máxima por lote es `min(60, max(20, 2 · (3·100 + 1) / 18))` ≈ 33 min.

**Calendario: lanzamiento diario a las 12:00 (hora de Madrid) y ciclo en sábado.**

- **Cierre del viernes, como en EE. UU.** Ninguna bolsa del universo cierra su sesión continua después de las 17:30, hora de Madrid [50]. El sábado a las 12:00 todas las empresas se leen con el cierre del viernes, el mismo día de la semana que mide el ciclo de EE. UU. (viernes a las 23:00, §9.3). Así una semana UE y una semana EE. UU. terminan el mismo día.
- **Sin solaparse en el cupo de `r.jina.ai`, que es por IP** (el respaldo si falla el proxy propio). En el servidor ya hay, entre otras, el FUTURO UE de bolsa (01:00), el FUTURO EE. UU. (06:00), Solana (08:30, de lunes a viernes), los PASADO de bolsa (17:00, el primer sábado y el primer domingo de mes) y el ciclo EE. UU. (viernes 23:00 → sábado hacia las 05:00). A las 12:00 no hay nada, y el tope por lanzamiento es de 4,5 h: un lanzamiento UE nunca empieza lotes después de las 16:30.
- **Lanzamiento diario por la misma razón que en EE. UU.** (§9.3): si el sábado se corta, el lanzamiento del día siguiente reanuda. Esas empresas se leen un día laborable a mediodía, con el mercado abierto: su precio es de media sesión. Solo afecta a los ciclos cortados.
- **El primer ciclo debe empezar en sábado.** Con la tabla vacía, el primer lanzamiento empieza ciclo, y el día de la semana lo fija ese primer ciclo (§9.3). Por eso la tarea se crea con fecha de inicio en sábado (`diseno_informatico.md` §11).

### 10.7. Limitaciones del modo UE

- **Ratios de dos procedencias.** Los calculados con las series pueden diferir un poco de los de la página (SAP, 2026-12-23: Debt/Eq 0,23 frente a 0,2279), y el margen operativo es de 12 meses en vez de un trimestre. Si Yahoo rellena o vacía la página de una empresa entre dos semanas, sus puntos pueden moverse sin que cambien sus cuentas. Hay que tenerlo en cuenta en FA-UE-CALIBRACION.
- **Yahoo no tiene API oficial.** Las tres peticiones usan páginas y servicios internos de Yahoo que pueden cambiar de formato o bloquearse sin aviso; bolsa ya depende de ellos para sus velas. La página de estadísticas clave devuelve a veces una página de seguimiento de Yahoo en lugar de los datos (de un 20 a un 33 % de las veces en las pruebas). Es transitorio y se reintenta, pero alarga el ciclo.
- **Aproximaciones.** EPS Y/Y TTM es el crecimiento de un solo trimestre, más ruidoso que el TTM de Finviz. Inst Own es el *% Held by Institutions* de Yahoo, que en las empresas europeas sale bajo (muchas tienen accionistas de control, familias o Estados, que no son "instituciones"), así que el criterio suele restar.
- **Umbrales en dólares leídos en euros.** Market Cap < 200.000 M y ATR > 1 están pensados en dólares; en la UE se aplican al importe en euros sin convertir. Con el euro por encima del dólar, el corte de Market Cap es algo más permisivo y el de ATR algo más exigente; afecta a pocas empresas.
- **NIIF 16.** Las empresas europeas llevan los arrendamientos al balance como deuda [48]. Debt/Eq y LT Debt/Eq salen más altos que en una empresa de EE. UU. comparable con US GAAP, sobre todo en distribución, aerolíneas y telecomunicaciones.
- **Cuentas semestrales.** Muchas empresas europeas solo publican cuentas cada semestre [49], así que sus ratios contables cambian con menos frecuencia que los de EE. UU.
- **Sin Short Float.** El máximo baja a 25,01 (§10.5). Las posiciones cortas netas que publican los supervisores desde el 0,5 % del capital [51] darían una cota inferior; es la mejora FA-UE-CORTOS.
- **Por todo lo anterior, 16 puntos en la UE no son todavía 16 en EE. UU.** Tras unos 8 ciclos se compararán las distribuciones de puntos y de cada ratio por sector, UE frente a EE. UU., y, cuando exista, la rentabilidad a posteriori que medirá bolsa (BOLSA-UE-FINVIZ). Cualquier cambio de pesos o de umbral se aplicará solo con `?mercado=ue` y se anotará su fecha, porque rompe la comparabilidad de la serie.

## Referencias

[1] Análisis de ratios de solvencia y liquidez (current ratio, debt-to-equity) como indicadores fundamentales de la capacidad de pago de una empresa: B. Graham y D. Dodd, *Security Analysis*, McGraw-Hill (edición original 1934, reeditada con actualizaciones posteriores).

[2] Relación entre P/E, P/S y margen neto en la valoración relativa por múltiplos: A. Damodaran, *Investment Valuation: Tools and Techniques for Determining the Value of Any Asset*, Wiley; material equivalente disponible públicamente en las notas de valoración por múltiplos del propio autor, NYU Stern School of Business (pages.stern.nyu.edu/~adamodar).

[3] Riesgo de valorar negocios cíclicos sobre beneficios de pico de ciclo ("trampa de valor" / normalización de beneficios): A. Damodaran, *Investment Valuation*, op. cit., capítulos sobre valoración de empresas cíclicas y beneficios normalizados.

[4] Definición contable del beneficio por acción (EPS) y su cálculo como resultado neto entre acciones en circulación (ponderadas, en el caso del EPS diluido): Financial Accounting Standards Board (FASB), *Accounting Standards Codification* Topic 260, "Earnings Per Share" (asc.fasb.org).

[5] U.S. Securities and Exchange Commission, SEC EDGAR, API `companyconcept` (XBRL Frames API): `https://data.sec.gov/api/xbrl/companyconcept/CIK{cik}/{taxonomia}/{concepto}.json`. Documentación oficial: `https://www.sec.gov/edgar/sec-api-documentation`. Datos de `BFRI` consultados en `https://data.sec.gov/api/xbrl/companyconcept/CIK0001858685/us-gaap/CommonStockSharesOutstanding.json`.

[6] U.S. Securities and Exchange Commission, mapeo oficial ticker → CIK: `https://www.sec.gov/files/company_tickers.json`.

[7] J. D. Piotroski, "Value Investing: The Use of Historical Financial Statement Information to Separate Winners from Losers", *Journal of Accounting Research*, 38 (Supplement), 2000, pp. 1-41.

[8] R. M. Dawes, "The robust beauty of improper linear models in decision making", *American Psychologist*, 34(7), 1979, pp. 571-582.

[9] T. Loughran y J. R. Ritter, "The New Issues Puzzle", *The Journal of Finance*, 50(1), 1995, pp. 23-51.

[10] J. Pontiff y A. Woodgate, "Share Issuance and Cross-sectional Returns", *The Journal of Finance*, 63(2), 2008, pp. 921-945.

[11] P. C. Fishburn, "Lexicographic Orders, Utilities and Decision Rules: A Survey", *Management Science*, 20(11), 1974, pp. 1442-1471.

[12] W. H. Beaver, "Financial Ratios as Predictors of Failure", *Journal of Accounting Research*, 4 (Empirical Research in Accounting: Selected Studies), 1966, pp. 71-111.

[13] E. I. Altman, "Financial Ratios, Discriminant Analysis and the Prediction of Corporate Bankruptcy", *The Journal of Finance*, 23(4), 1968, pp. 589-609.

[14] J. A. Ohlson, "Financial Ratios and the Probabilistic Prediction of Bankruptcy", *Journal of Accounting Research*, 18(1), 1980, pp. 109-131.

[15] J. Y. Campbell, J. Hilscher y J. Szilagyi, "In Search of Distress Risk", *The Journal of Finance*, 63(6), 2008, pp. 2899-2939.

[16] P. M. Dechow, A. P. Hutton, L. Meulbroek y R. G. Sloan, "Short-sellers, fundamental analysis, and stock returns", *Journal of Financial Economics*, 61(1), 2001, pp. 77-106.

[17] B. Graham, *The Intelligent Investor*, 4.ª ed. revisada, Harper & Row, 1973, cap. 14 ("Stock Selection for the Defensive Investor").

[18] R. W. Banz, "The relationship between return and market value of common stocks", *Journal of Financial Economics*, 9(1), 1981, pp. 3-18.

[19] J. Cohen, "The cost of dichotomization", *Applied Psychological Measurement*, 7(3), 1983, pp. 249-253.

[20] P. Royston, D. G. Altman y W. Sauerbrei, "Dichotomizing continuous predictors in multiple regression: a bad idea", *Statistics in Medicine*, 25(1), 2006, pp. 127-141.

[21] D. Burgstahler e I. Dichev, "Earnings management to avoid earnings decreases and losses", *Journal of Accounting and Economics*, 24(1), 1997, pp. 99-126.

[22] R. C. Merton, "On the pricing of corporate debt: the risk structure of interest rates", *The Journal of Finance*, 29(2), 1974, pp. 449-470.

[23] T. Shumway, "Forecasting bankruptcy more accurately: a simple hazard model", *The Journal of Business*, 74(1), 2001, pp. 101-124.

[24] L. C. Thomas, D. B. Edelman y J. N. Crook, *Credit Scoring and Its Applications*, SIAM, 2002.

[25] M. Rothschild y J. E. Stiglitz, "Increasing risk: I. A definition", *Journal of Economic Theory*, 2(3), 1970, pp. 225-243.

[26] M. Harrower y C. A. Brewer, "ColorBrewer.org: an online tool for selecting colour schemes for maps", *The Cartographic Journal*, 40(1), 2003, pp. 27-37.

[27] W3C, *Web Content Accessibility Guidelines (WCAG) 2.2*, criterios 1.4.1 "Use of Color" y 1.4.3 "Contrast (Minimum)", recomendación del 5 de octubre de 2023.

[28] G. M. Machado, M. M. Oliveira y L. A. F. Fernandes, "A physiologically-based model for simulation of color vision deficiency", *IEEE Transactions on Visualization and Computer Graphics*, 15(6), 2009, pp. 1291-1298.

[29] M. Armbrust, A. Ghodsi, R. Xin y M. Zaharia, "Lakehouse: A New Generation of Open Platforms that Unify Data Warehousing and Advanced Analytics", *Conference on Innovative Data Systems Research (CIDR)*, 2021.

[30] E. F. Fama y K. R. French, "The Cross-Section of Expected Stock Returns", *The Journal of Finance*, 47(2), 1992, pp. 427-465.

[31] E. F. Fama y K. R. French, "Disappearing dividends: changing firm characteristics or lower propensity to pay?", *Journal of Financial Economics*, 60(1), 2001, pp. 3-43.

[32] C. Spearman, "The proof and measurement of association between two things", *The American Journal of Psychology*, 15(1), 1904, pp. 72-101.

[33] Y. Benjamini e Y. Hochberg, "Controlling the false discovery rate: a practical and powerful approach to multiple testing", *Journal of the Royal Statistical Society, Series B*, 57(1), 1995, pp. 289-300.

[34] J. D. C. Little, "A proof for the queuing formula: L = λW", *Operations Research*, 9(3), 1961, pp. 383-387.

[35] J. H. Zar, "Significance testing of the Spearman rank correlation coefficient", *Journal of the American Statistical Association*, 67(339), 1972, pp. 578-580.

[36] L. Törnqvist, P. Vartia e Y. O. Vartia, "How should relative changes be measured?", *The American Statistician*, 39(1), 1985, pp. 43-46.

[37] V. L. Bernard y J. K. Thomas, "Post-earnings-announcement drift: delayed price response or risk premium?", *Journal of Accounting Research*, 27 (Supplement), 1989, pp. 1-36.

[38] E. F. Fama, "Efficient capital markets: a review of theory and empirical work", *The Journal of Finance*, 25(2), 1970, pp. 383-417.

[39] FTSE Russell, *Russell US Indexes Construction and Methodology* (ftserussell.com), y BlackRock, *iShares Russell 3000 ETF (IWV)*, cartera completa ("Detailed Holdings and Analytics") publicada a diario en ishares.com.

[40] M. A. Petersen, "Estimating standard errors in finance panel data sets: comparing approaches", *The Review of Financial Studies*, 22(1), 2009, pp. 435-480.

[41] New York Stock Exchange, *Holidays and Trading Hours* (nyse.com/markets/hours-calendars): sesión regular de 9:30 a 16:00, hora de Nueva York. NASDAQ tiene el mismo horario regular.

[42] E. N. Elnozahy, L. Alvisi, Y.-M. Wang y D. B. Johnson, "A survey of rollback-recovery protocols in message-passing systems", *ACM Computing Surveys*, 34(3), 2002, pp. 375-408.

[43] R. Fielding, M. Nottingham y J. Reschke (eds.), *HTTP Caching*, RFC 9111, IETF, junio de 2022, §4.2 ("Freshness").

[44] U.S. Securities and Exchange Commission, 17 CFR § 240.13a-13, *Quarterly reports on Form 10-Q*.

[45] E. F. Fama y K. R. French, "Size, value, and momentum in international stock returns", *Journal of Financial Economics*, 105(3), 2012, pp. 457-472.

[46] K. G. Rouwenhorst, "International Momentum Strategies", *The Journal of Finance*, 53(1), 1998, pp. 267-284.

[47] R. D. McLean, J. Pontiff y A. Watanabe, "Share issuance and cross-sectional returns: International evidence", *Journal of Financial Economics*, 94(1), 2009, pp. 1-17.

[48] International Accounting Standards Board (IASB), *NIIF 16 Arrendamientos*, enero de 2016; adoptada en la UE por el Reglamento (UE) 2017/1986 de la Comisión, de 31 de octubre de 2017.

[49] Directiva 2013/50/UE del Parlamento Europeo y del Consejo, de 22 de octubre de 2013, que modifica la Directiva 2004/109/CE (transparencia) y suprime la obligación de publicar declaraciones intermedias trimestrales.

[50] Horarios de negociación de las bolsas: Deutsche Börse, *Xetra trading hours*; Euronext, *Trading hours* (París, Ámsterdam y Milán); BME, *Horario del mercado continuo*; Wiener Börse, *Trading hours*. Sesión continua hasta las 17:30, hora central europea.

[51] Reglamento (UE) n.º 236/2012 del Parlamento Europeo y del Consejo, de 14 de marzo de 2012, sobre las ventas en corto, art. 6 (publicación de posiciones cortas netas desde el 0,5 % del capital).

[52] J. W. Wilder, *New Concepts in Technical Trading Systems*, Trend Research, 1978.

[53] S. Bhojraj, C. M. C. Lee y D. K. Oler, "What's My Line? A Comparison of Industry Classification Schemes for Capital Market Research", *Journal of Accounting Research*, 41(5), 745-774, 2003.

[52] C. S. Bretherton, M. Widmann, V. P. Dymnikov, J. M. Wallace e I. Bladé, "The effective number of spatial degrees of freedom of a time-varying field", *Journal of Climate*, 12(7), 1999, pp. 1990-2009.
