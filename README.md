# Picking QR — escáner de flejes para bodega

**App web (PWA) que reemplazó el pistoleo manual en una bodega de última milla en Chile.**
El bodeguero apunta la cámara del celular al QR del fleje y en menos de un segundo ve la letra
de destino del bulto y el detalle de productos del pedido.

🔗 **Demo en vivo:** https://rauddymedina.github.io/picking-qr/

> **English summary** — A zero-build PWA that replaced a physical barcode gun that could not read
> QR codes. Warehouse pickers scan the QR on a shipping label with their own phone and instantly
> get the destination bay letter and the order's product list. Static front-end on GitHub Pages,
> Google Apps Script as a REST API, Google Sheets as the database. Written in vanilla JS — no
> framework, no build step, no server to pay for. The interesting parts are the fallback chain
> (live camera → photo decode → manual entry, plus `fetch` → JSONP) and a service worker tuned
> for *freshness* rather than offline use. See **Decisiones de ingeniería** below.

---

## El problema

En la bodega, cada bulto que llega debe ir a una zona ("letra de destino") antes de salir a ruta.
El proceso era: pistolear la etiqueta con una pistola física → la pistola **no lee QR**, solo
código de barras → el bodeguero terminaba buscando el número a mano en una planilla impresa.

La etiqueta que sí traen todos los bultos (fleje *Smart Picking Easy* de Beetrack) tiene un QR con
un texto como:

```
SMART PICKING EASY CABECERA Nº SubOrden: 1759917001 Tipo: DD ...
```

Toda la información necesaria ya estaba en un Google Sheet de planificación diaria. Faltaba
conectar las dos cosas con algo que el bodeguero pudiera usar **con el celular que ya tiene en el
bolsillo**, sin instalar nada y sin capacitación.

---

## Cómo funciona

```
Abrir la app
   └─ la cámara arranca sola (html5-qrcode)
        └─ apuntar al QR del fleje
             └─ detección instantánea + vibración de confirmación
                  └─ extraerSO() saca el N° SubOrden del texto del QR
                       └─ GET al backend:  .../exec?so=1759917001
                            └─ pantalla de resultado
```

**Pantalla de resultado:**

| Color | Significado | Qué muestra |
|---|---|---|
| 🟢 Verde | El SubOrden tiene letra asignada | La letra en 110 px + lista de productos (nombre, SKU, cantidad) |
| 🟠 Naranja | Está en la base pero sin letra | `—` + "SIN LETRA ASIGNADA" |
| 🔴 Rojo | No existe, o error técnico | Mensaje con la causa concreta |

Si un mismo SubOrden aparece en **varias rutas**, la app no adivina: muestra un selector
`🚚 Ruta X — N producto(s)` para que el bodeguero elija la suya.

---

## Arquitectura

```
┌───────────────────────────────┐    GET ?so=NNNN     ┌──────────────────────────────┐
│  PWA estática (este repo)     │ ──────────────────▶ │  Google Apps Script          │
│  GitHub Pages                 │                     │  doGet() en modo API         │
│                               │ ◀────────────────── │  lookupSO(soNumber)          │
│  • html5-qrcode (cámara viva) │    JSON / JSONP     │                              │
│  • jsQR (fallback por foto)   │                     └──────────────┬───────────────┘
│  • ingreso manual del número  │                                    │
│  • service worker + manifest  │                                    ▼
└───────────────────────────────┘                     ┌──────────────────────────────┐
                                                      │  Google Sheets               │
                                                      │  • letra destino por pedido  │
                                                      │  • productos por SubOrden    │
                                                      └──────────────────────────────┘
```

Costo de infraestructura: **$0**. GitHub Pages sirve el front-end, Apps Script corre el backend
dentro de la cuenta de Google que ya usa la operación, y el Sheet es el mismo que el equipo
mantiene todos los días — nadie tuvo que cambiar su forma de trabajar para alimentar la app.

---

## Decisiones de ingeniería

### 1. Sacar la app de Google Apps Script fue el cambio que la hizo usable

La primera versión vivía **dentro** de Apps Script como Web App. Ahí la cámara en vivo es
imposible: el iframe en que GAS sirve el HTML bloquea `getUserMedia` (`NotAllowedError:
Permission denied`), así que lo único viable era "tomar una foto y esperar". Lento e inestable.

La solución fue partir la app en dos: el front-end se movió a GitHub Pages como sitio estático
—donde `getUserMedia` funciona sin problema— y Apps Script quedó **solo como API** (`?so=`,
respuesta JSON). El escaneo pasó de tomar foto y esperar, a detección instantánea apuntando.

### 2. Cadena de fallbacks, porque en bodega siempre falla algo

El bodeguero no puede quedarse bloqueado. Hay tres niveles:

1. **Cámara en vivo** (`html5-qrcode`) — el camino normal.
2. **Foto del QR** (`jsQR`) — si el navegador no da permiso de cámara. La foto se decodifica en
   **tres resoluciones (1500 → 2500 → 800 px)** con `inversionAttempts: 'attemptBoth'`, porque una
   sola escala falla demasiado seguido con flejes arrugados o mal impresos. El escalado no es
   opcional: decodificar una foto de 12 MP directo agota la RAM del teléfono.
3. **Ingreso manual** — si el QR está rayado o ilegible, se escribe el N° SubOrden a mano.

Lo mismo en la capa de red: **`fetch` primero, JSONP después.** Apps Script responde a través de un
redirect a `script.googleusercontent.com` y los headers CORS no son confiables; cuando el `fetch`
falla, la app inyecta un `<script>` con `&callback=` y resuelve por JSONP, con timeout de 15 s. El
usuario nunca se entera de que hubo un plan B.

### 3. El service worker está afinado para *frescura*, no para offline

Es el error clásico de PWA: cachear todo agresivamente y dejar a la gente pegada en una versión
vieja. En bodega hay wifi; el problema real es el despliegue. Por eso:

- **HTML/navegación → network-first**, con el caché solo como red de seguridad si no hay conexión.
- **Librerías CDN → cache-first**, porque sus URLs ya están versionadas y nunca cambian.
- **Llamadas a `script.google.com` → nunca se cachean**, siempre datos frescos del Sheet.
- `APP_VERSION` se bumpea en cada deploy (en `index.html` y `sw.js`) para invalidar cachés viejos,
  y la app tiene un botón de "forzar actualización" que manda `SKIP_WAITING` al worker.

### 4. Un regex tolerante en vez de un parser estricto

El texto del QR no siempre viene igual. `extraerSO()` prueba tres patrones en orden: `SubOrden: N`,
`Nº SubOrden: N` y, como último recurso, el primer número de 7+ dígitos. Es deliberadamente
permisivo: es preferible acertar el número con un formato inesperado que rechazar un fleje válido y
mandar al bodeguero a buscar la planilla impresa.

### 5. Escapado de HTML en todo lo que viene del Sheet

Los nombres de producto y SKU se inyectan con `innerHTML` para armar las tarjetas, así que pasan
por `escapeHtml()`. El Sheet lo edita gente distinta todos los días — es una entrada no confiable
aunque venga "de la casa".

### Lo que se probó y no funcionó

Vale la pena dejarlo escrito para que nadie lo repita:

| Intento | Por qué se descartó |
|---|---|
| `BarcodeDetector` API nativa | `NotSupportedError: Barcode Detection not implemented` en los Android de la operación |
| `html5-qrcode` en modo cámara dentro de GAS | El iframe de Apps Script bloquea `getUserMedia` |
| `html5-qrcode` `scanFile()` dentro de GAS | Falla en silencio; internamente también toca `getUserMedia` |
| `jsQR` sin escalar la imagen | Fotos de 12 MP agotan la memoria del teléfono |
| Abrir la cámara con `.click()` desde JS | Chrome en Android lo bloquea; hay que usar `<label for="...">` |

---

## Stack

- **Front-end:** HTML + CSS + JavaScript vanilla. Sin framework, sin bundler, sin build step —
  3 archivos, ~970 líneas, se despliega con `git push`.
- **Escaneo:** [`html5-qrcode@2.3.8`](https://github.com/mebjas/html5-qrcode) (cámara),
  [`jsQR@1.4.0`](https://github.com/cozmo/jsQR) (foto).
- **PWA:** Web App Manifest + Service Worker (instalable en Android/iOS desde el navegador).
- **Backend:** Google Apps Script como API REST.
- **Base de datos:** Google Sheets.
- **Deploy:** GitHub Pages (automático al hacer push a `main`).

## Estructura

| Archivo | Qué es |
|---|---|
| `index.html` | La app completa: UI, escaneo, llamadas a la API, manejo de vistas |
| `manifest.json` | Manifiesto PWA — instalable como app nativa, `standalone`, portrait |
| `sw.js` | Service worker: network-first para HTML, cache-first para CDN, sin caché para la API |

## Configuración

Este repo contiene únicamente el front-end público. El backend de Apps Script y el Google Sheet
con los datos operativos son privados y no forman parte de este repositorio. Para correr tu propia
copia necesitas desplegar un Apps Script que responda a `GET ?so=<numero>` con:

```json
{ "found": true, "letra": "A", "productos": [{ "sku": "...", "nombre": "...", "cantidad": "..." }] }
```

y apuntar `API_URL` en `index.html` a la URL `/exec` de tu despliegue.
