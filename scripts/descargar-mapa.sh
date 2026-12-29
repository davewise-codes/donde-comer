#!/bin/sh
# Descarga el mapa de fondo (datos de OpenStreetMap, compilados por Protomaps) a mapa/.
# Necesita la herramienta pmtiles: https://github.com/protomaps/go-pmtiles  (brew install pmtiles)
# Solo descarga la zona pedida, no el planeta entero. Repetirlo de vez en cuando actualiza calles y nombres.
set -e
FUENTE=https://build.protomaps.com/$(date -v-1d +%Y%m%d 2>/dev/null || date -d yesterday +%Y%m%d).pmtiles

# Maqueta: mapa general ligero (hasta zoom 7) + detalle de Madrid como muestra.
pmtiles extract "$FUENTE" mapa/general.pmtiles --bbox=-18.5,27.5,18.7,47.2 --maxzoom=7
pmtiles extract "$FUENTE" mapa/madrid.pmtiles  --bbox=-3.80,40.36,-3.62,40.48 --minzoom=9 --maxzoom=15

# Versión completa (para alojar en Cloudflare R2 o similar, no en el repo):
#   España + Portugal, detalle de calle:  --bbox=-18.5,27.5,4.5,44 --maxzoom=14   (~2 GB)
#   Italia:                               --bbox=6.5,36.5,18.6,47.1 --maxzoom=14  (~2,3 GB)
