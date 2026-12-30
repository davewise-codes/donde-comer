# Decisiones técnicas, coste y despliegue

Estado a 29 de diciembre de 2026. Precios de Cloudflare comprobados en su documentación ese mismo día.

## Resumen

Una web estática (HTML, CSS y JavaScript, sin compilar) que lee los restaurantes de un CSV y los dibuja
sobre un mapa de OpenStreetMap alojado por nosotros. Los datos salen de las listas de Google Maps de Pablo
mediante un importador. Se mantiene desde Google Maps, desde una hoja de cálculo o con un asistente (MCP).

**Coste previsto: 0 € al mes en alojamiento, más un dominio (unos 10 € al año).**

## Decisiones

| # | Decisión | Por qué | Lo que cuesta a cambio |
|---|---|---|---|
| 1 | Web estática, sin framework ni paso de compilación | Se aloja gratis en cualquier sitio, no se rompe con el tiempo y cualquier agente de código la entiende y la modifica | Lo que necesite servidor (cuentas de usuario, comentarios) habrá que añadirlo aparte |
| 2 | Los datos en un único CSV (`data/restaurantes.csv`) | Se abre con Excel o Google Sheets, lo editan igual una persona, el importador o el MCP, y git guarda el historial (se puede deshacer cualquier cambio) | Con muchos editores a la vez habría conflictos; para una sola persona no es un problema |
| 3 | Importar las listas de Google Maps con la llamada interna que usa la propia web de Google | Pablo sigue trabajando como siempre; Google no ofrece API de listas | No es oficial: puede dejar de funcionar y tocar arreglarlo. Si falla, la web sigue con la última copia. Plan B: Google Takeout o mantener el CSV a mano |
| 4 | Mapa propio: MapLibre GL JS + ficheros PMTiles de Protomaps (datos de OpenStreetMap) | Sin claves, sin pagar por visita y sin depender de Google o Mapbox. Un único fichero, sin servidor de mapas | El fichero pesa unos 2 GB (España y Portugal) y 2,3 GB (Italia). Hay que regenerarlo una o dos veces al año. Es obligatorio citar a OpenStreetMap |
| 5 | Librerías copiadas en `vendor/`, no enlazadas a un CDN | Ninguna dependencia externa en tiempo de ejecución; la web no cambia si un tercero cambia algo | Actualizarlas es manual (rara vez hará falta) |
| 6 | Estilo del mapa "white" de Protomaps, recortado (sin iconos ni calles menores rotuladas) | Encaja con la estética minimalista y reduce lo que hay que alojar (sin sprites) | Tipografía de rótulos solo para alfabeto latino |
| 7 | "Cómo llegar" abre la ficha del sitio en Google Maps (enlace por identificador de lugar) | Es la parte que sí funciona bien de Google y la que la gente usa para navegar | — |
| 8 | Servidor MCP propio, sin dependencias (`mcp/servidor.mjs`), con modo público y modo de administración | Pablo mantiene el mapa hablando con un asistente y cualquiera puede consultarlo desde el suyo; unas 300 líneas, fácil de auditar | Hoy funciona en local. Para usarlo desde el móvil o desde ChatGPT hay que alojarlo (ver más abajo) |
| 9 | Web instalable (manifiesto e icono), sin modo sin conexión | Icono en la pantalla de inicio, que es lo que pedía Pablo | Sin conexión no funciona; se puede añadir más adelante |

### Riesgos a tener presentes

- **Importador no oficial (decisión 3).** Es el punto más frágil. La web nunca se rompe por ello, pero los
  sitios nuevos dejarían de entrar hasta arreglarlo.
- **Condiciones de Google Maps.** Guardamos nombre, dirección y coordenadas que vienen de Google. Son las listas
  públicas del propio Pablo y se consultan una vez al día, pero conviene saberlo. Si se quisiera evitar del todo,
  el CSV podría guardar solo el nombre y el enlace, y tomar las coordenadas de OpenStreetMap.
- **Datos incompletos.** Cocina, precio e imprescindible aún están vacíos; la localidad falta en algunos sitios.

## Uso desde Claude, ChatGPT y otros asistentes

Es la parte más diferencial: el mapa no es solo una web, también es una fuente de recomendaciones que cualquier
asistente de IA puede consultar, y Pablo lo mantiene hablando con ese asistente.

| | Pablo (administración) | Cualquier persona (público) |
|---|---|---|
| Qué hace | Dicta sitios nuevos, correcciones y reseñas largas | Pregunta dónde comer y recibe recomendaciones de la selección de Pablo |
| Herramientas | Las públicas, más `anadir_sitio`, `editar_sitio`, `escribir_resena`, `quitar_sitio`, `leer_web_oficial`, `etiquetar`, `editar_etiquetas`, `editar_fuentes` | `buscar_sitios`, `ver_sitio`, `ver_listas`, `ver_etiquetas`, `fuentes_de_confianza` (solo lectura) |
| Acceso | Dirección secreta: `https://<dominio>/admin/<clave>` | Abierto: `https://<dominio>/mcp` |
| Dónde | Conector personalizado en Claude o ChatGPT (o local: `node mcp/servidor.mjs --admin`) | Conector personalizado en cualquier asistente compatible con MCP |

**Fuentes de confianza.** `data/fuentes.csv` es una lista corta de guías y críticos que Pablo considera fiables
(de partida: Guía Michelin, Guía Repsol, The World's 50 Best y Gambero Rosso; él la completa). El servidor no copia
contenido de esas fuentes: le indica al asistente que contraste solo con ellas usando su propia búsqueda web y que cite
cada dato. Así se cruzan las recomendaciones de Pablo con otras opiniones sin almacenar contenido de terceros.

**Autoría.** Todas las respuestas del servidor llevan `autor: Pablo Briones`, y las instrucciones piden al asistente
que diga que los sitios son suyos y que separe lo que dice Pablo de lo que dicen otras fuentes.

**Fichas completas sin trabajo manual.** Cuando Pablo dice "añade este sitio", el asistente busca la web oficial,
la lee con `leer_web_oficial` (foto, teléfono, Instagram, enlace de reservas y horario si la web los publica de forma
estructurada), contrasta con las fuentes de confianza y guarda todo con `editar_sitio`. Solo datos verificables: lo que
no puede confirmar lo deja vacío, y la foto solo puede venir de la web oficial. Si descubre que el sitio ha cerrado, lo
propone y lo marca con `quitar_sitio` (motivo `cerrado`).

**Puntuaciones de terceros.** La ficha muestra notas de Google Maps, TheFork o Tripadvisor y distinciones de Michelin
o Repsol, cada una enlazada y con la fecha de consulta. Las rellena el asistente. Límite conocido: Google, TheFork,
Tripadvisor y Repsol bloquean la lectura automática, así que el asistente solo consigue lo que ve en su búsqueda web.
La vía fiable para la nota de Google es la API oficial de Google Places (gratuita hasta cierto volumen, pide una clave)
en el importador diario.

**Filtros.** Cada lista muestra como filtros las etiquetas de `data/etiquetas.csv` que tienen sus sitios. El vocabulario
sale de cómo anota Pablo (qué pedir, paradas de carretera, desayunos, recomendaciones de chefs), no de categorías
estándar. Un script propone etiquetas a partir del nombre y las notas; el asistente las afina con `etiquetar` (varias a la vez).

**Reseñas.** Se guardan en la columna `resena` del CSV, tal como Pablo las dicta (con párrafos). La web las muestra
en la ficha, firmadas.

**Seguridad.**
- El modo público no tiene herramientas de escritura: aunque alguien lo intente, el servidor no las ofrece.
- El de administración está en una dirección secreta (`/admin/<clave>`). Se eligió por sencillez: Pablo solo tiene
  que pegar un enlace como conector, sin cuentas ni contraseñas. Quien tenga el enlace puede editar, así que no se
  comparte; si se filtra, se cambia la clave (`npx wrangler secret put ADMIN_CLAVE`) y el enlace anterior deja de
  funcionar. Si hiciera falta más seguridad, el siguiente paso es OAuth con un código por email.
- Los cambios se guardan en Cloudflare KV (gratis, sin tarjeta) y se ven al momento, en la web y en el MCP público.
  Cada cambio guarda antes una copia de lo que había (las últimas 30), y la herramienta `deshacer` la recupera.
  Se descartó guardarlos como commits en GitHub: exigía dos tokens y una Action para volver a publicar.
- KV es la fuente de verdad de lo publicado; `data/` en el repositorio es una copia. `scripts/datos.sh bajar` trae lo
  último para hacer commit, y `scripts/datos.sh subir` publica lo editado a mano o importado.
- Las herramientas son las mismas en local y en el Worker (`mcp/herramientas.mjs`); solo cambia dónde se guardan los datos.

## Coste de alojamiento

| Pieza | Dónde | Límite gratuito | Uso previsto | Coste |
|---|---|---|---|---|
| Web (HTML, CSS, JS, CSV) | Cloudflare Pages | Peticiones a ficheros estáticos gratuitas e ilimitadas; 25 MiB por fichero; 20.000 ficheros | Unos 25 ficheros, el mayor de 1 MB | 0 € |
| Mapa con detalle de calle | Cloudflare R2 | 10 GB al mes de almacenamiento; 10 millones de lecturas al mes; salida de datos gratuita | ~4,3 GB; cada visita lee entre 100 y 300 trozos del mapa | 0 € hasta unas 30.000–100.000 visitas al mes |
| Importación diaria | GitHub Actions | 2.000 minutos al mes en repositorios privados | ~2 minutos al día | 0 € |
| MCP remoto (opcional) | Cloudflare Workers | 100.000 peticiones al día | Unas pocas al día | 0 € |
| Dominio | Cloudflare Registrar u otro | — | Necesario para servir el mapa desde R2 en producción | ~10 € al año |

Si el proyecto creciera mucho: R2 cobra 0,36 $ por millón de lecturas adicionales y 0,0185 $ por GB al mes
(nuevas cuentas desde enero de 2027). Activar la caché de Cloudflare delante del dominio del mapa reduce las lecturas.
Workers de pago empieza en 5 $ al mes, solo si hiciera falta.

## Despliegue paso a paso

1. **Repositorio.** Subir el proyecto a GitHub (puede ser privado). Los `.pmtiles` de la maqueta caben;
   el mapa completo no va en el repositorio.
2. **Web.** En Cloudflare, *Workers & Pages → Crear → Pages → Conectar con Git*. Sin comando de compilación;
   directorio de salida: la raíz. Cada `git push` publica la web.
3. **Dominio.** Comprarlo o pasarlo a Cloudflare y asociarlo al proyecto de Pages (p. ej. `dondecomer.es`).
4. **Mapa completo.**
   - Generarlo con `pmtiles extract` (ver `scripts/descargar-mapa.sh`): España + Portugal e Italia, hasta zoom 14.
   - Crear un bucket de R2 (`mapa`) y subirlo con `pmtiles upload` o `rclone` (son ficheros de más de 300 MB).
   - Asociar un subdominio al bucket (p. ej. `mapa.dondecomer.es`); el subdominio `r2.dev` está limitado y
     Cloudflare lo desaconseja para producción.
   - Regla CORS en el bucket: permitir `GET` y `HEAD` desde el dominio de la web, con la cabecera `Range`.
   - En `app.js`, apuntar `MAPAS` a esas URL y usar `new pmtiles.PMTiles(url)` en lugar de la clase `Fichero`.
5. **Importación automática.** El flujo `.github/workflows/importar.yml` ejecuta el importador cada día y, si hay
   cambios, hace commit del CSV; Pages publica solo. (Sin probar aún desde los servidores de GitHub: Google podría
   tratar esas peticiones de otra forma.)
6. **MCP remoto.** Un Worker de Cloudflare con dos rutas: `/mcp` (público, solo lectura, lee el CSV publicado) y
   `/admin/mcp` (OAuth, solo Pablo). Las escrituras hacen commit del CSV en GitHub con un token guardado como secreto
   del Worker; Pages publica el cambio en uno o dos minutos. Después: añadirlo como conector en Claude y en ChatGPT.

## Imágenes de terceros

La columna `foto` guarda la URL de una imagen de la web oficial del restaurante y la web la muestra desde allí. Es
cómodo, pero depende de que esa web no cambie y la imagen no es nuestra. Antes de publicar, conviene decidir entre
(a) seguir enlazando, (b) descargar una copia a `img/sitios/` con permiso del local, o (c) que Pablo use sus propias fotos.

## Tema abierto con Pablo: el mantenimiento de los datos

Tener su propia base de datos (el CSV) es lo que permite fichas ricas, filtros, reseñas y el uso desde asistentes, pero
tiene una consecuencia: alguien tiene que mantenerla. Google Maps se mantiene solo; esto no. Hay que hablarlo con él:

- Qué se mantiene solo: la importación diaria de sus listas (sitios nuevos y retirados) y las etiquetas automáticas.
- Qué envejece: horarios, puntuaciones, webs y cierres. Las fichas que completa un agente son una foto del momento.
- Opciones: (a) que lo haga su propio asistente cuando él quiera; (b) un agente programado cada semana que proponga
  cambios para que él los acepte; (c) mostrar solo lo que no caduca (web, Instagram, descripción) y dejar horario y notas
  a Google Maps.
- Decidir también quién revisa los cierres antes de quitar un sitio.

## Precios de las cartas

- **Qué**: las cartas con precio que publica cada restaurante en su web y, para el histórico, las copias de esas mismas
  páginas guardadas en Internet Archive (una por año). Cada línea: plato, vino o bebida, precio, unidad y un nombre común
  para comparar entre sitios. Siempre con la fecha en que se vio y el enlace a la carta.
- **Cómo**: una herramienta fuera del proyecto (`precios.mjs` en la carpeta de carga) lee las cartas (HTML o PDF), un modelo
  de NaN saca las líneas y se descarta lo que no aparece literalmente en el texto. `precios-publicar.py` genera `data/precios/`.
  El proceso de Pablo no depende de nada de esto.
- **Sin servidor**: son ficheros JSON estáticos y repartidos (uno por sitio, el resumen en trozos por nombre, uno por zona),
  para que la web y el MCP solo carguen lo que necesitan y el Worker no supere el límite de cómputo del plan gratuito.
  Si las consultas se quedan cortas, el siguiente paso sería SQLite en el navegador (sql.js, copiado en `vendor/`).
- **Precio orientativo**: entrante (a medias), principal y postre, con los cuartiles de la última carta; sin bebida.
  Es una aproximación y se presenta como tal.

## Navegación de la web

- **Dos modos de explorar**, elegidos en la cabecera: *Sitios* (las listas de Pablo) y *Platos y vinos* (los precios de las
  cartas). El sitio es el punto común: su ficha enseña unos platos de su carta, y cada plato lleva a compararlo con otros sitios.
- **Dónde frente a qué**: la navegación es el «dónde» (todas las listas → una lista → un sitio). Los filtros son el «qué» y
  afinan lo que se está viendo: un botón con icono en la fila del título, los activos debajo y el recuento a la derecha.
  Dentro de un grupo basta con una opción; entre grupos, todas. Las etiquetas de Pablo son el grupo «Esta lista» y se quitan al salir de ella.
- **Un solo buscador** (a la derecha en escritorio, lupa en móvil) que devuelve listas, platos y vinos, y sitios.
- **Móvil**: la tarjeta es una hoja inferior con tres alturas; cabecera en burbujas compactas (avatar, modo y lupa).
- **Direcciones**: `#zona`, `#s-<id>`, `#platos`, `#platos/<nombre>` (las antiguas `#precios/…` siguen funcionando).
- Las familias de cocina del filtro se deducen de la columna `cocina` (texto libre) con reglas en `app.js`. Si el filtro se
  queda, conviene normalizar esa columna en el CSV.
