import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';

/**
 * Estilo "híbrido": imagen satelital + calles + nombres de lugares, y relieve para la vista 3D.
 * Fuentes públicas sin clave:
 *  - Satélite, calles y etiquetas: Esri World Imagery y capas de referencia (ArcGIS Online).
 *  - Relieve: Terrain Tiles (Mapzen/AWS Open Data, formato terrarium).
 *  - Etiquetas detalladas (calles, lugares de interés, barrios, ríos, cerros): teselas vectoriales
 *    de OpenStreetMap servidas por OpenFreeMap (esquema OpenMapTiles), con sus fuentes de texto.
 * Todas necesitan internet; sin conexión queda el fondo liso con la ruta encima.
 */
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const OFM = 'https://tiles.openfreemap.org';

/** Capas de etiquetas de OpenStreetMap (se muestran u ocultan juntas con el botón «Etiquetas»). */
export const LABEL_LAYERS = ['lbl-water', 'lbl-road', 'lbl-peak', 'lbl-poi', 'lbl-place'] as const;

const NAME: ExpressionSpecification = ['coalesce', ['get', 'name:es'], ['get', 'name:latin'], ['get', 'name']];
const HALO = { 'text-halo-color': 'rgba(0,0,0,0.85)', 'text-halo-width': 1.4, 'text-halo-blur': 0.3 };
const FONT = ['Noto Sans Regular'];
const BOLD = ['Noto Sans Bold'];
const ITALIC = ['Noto Sans Italic'];

export function buildStyle(): StyleSpecification {
  const raster = (path: string, attribution: string, maxzoom = 19) => ({
    type: 'raster' as const,
    tiles: [`${ESRI}/${path}/MapServer/tile/{z}/{y}/{x}`],
    tileSize: 256,
    maxzoom,
    attribution,
  });
  return {
    version: 8,
    glyphs: `${OFM}/fonts/{fontstack}/{range}.pbf`,
    sources: {
      osm: {
        type: 'vector',
        url: `${OFM}/planet`,
        attribution: '© OpenFreeMap © OpenMapTiles · datos © OpenStreetMap',
      },
      // Esri no tiene imagen a zoom 18–19 en muchas zonas rurales: en vez de una tesela vacía
      // ("Map data not yet available"), se pide hasta el 17 y MapLibre amplía esa imagen al acercarse.
      sat: raster('World_Imagery', '© Esri, Maxar, Earthstar Geographics', 17),
      roads: raster('Reference/World_Transportation', '', 17),
      labels: raster('Reference/World_Boundaries_and_Places', '', 18),
      dem: {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        maxzoom: 15,
        encoding: 'terrarium',
        attribution: 'Relieve: Mapzen/AWS',
      },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#2d333b' } },
      { id: 'sat', type: 'raster', source: 'sat' },
      { id: 'roads', type: 'raster', source: 'roads', paint: { 'raster-opacity': 0.85 } },
      // Etiquetas generales de Esri: solo si se apagan las de OpenStreetMap no hacen falta (ver MapPanel).
      { id: 'labels', type: 'raster', source: 'labels', layout: { visibility: 'none' } },
      {
        id: 'lbl-water',
        type: 'symbol',
        source: 'osm',
        'source-layer': 'water_name',
        layout: { 'text-field': NAME, 'text-font': ITALIC, 'text-size': 12, 'symbol-placement': 'point' },
        paint: { 'text-color': '#9fd3ff', ...HALO },
      },
      {
        id: 'lbl-road',
        type: 'symbol',
        source: 'osm',
        'source-layer': 'transportation_name',
        minzoom: 13,
        layout: {
          'text-field': ['coalesce', NAME, ['get', 'ref']],
          'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 18, 14],
          'symbol-placement': 'line',
          'text-max-angle': 30,
          'symbol-spacing': 300,
        },
        paint: { 'text-color': '#ffffff', ...HALO },
      },
      {
        id: 'lbl-peak',
        type: 'symbol',
        source: 'osm',
        'source-layer': 'mountain_peak',
        minzoom: 11,
        layout: {
          'text-field': ['concat', '▲ ', NAME, ['case', ['has', 'ele'], ['concat', ' (', ['to-string', ['get', 'ele']], ' m)'], '']],
          'text-font': FONT,
          'text-size': 11,
        },
        paint: { 'text-color': '#ffd9a8', ...HALO },
      },
      {
        id: 'lbl-poi',
        type: 'symbol',
        source: 'osm',
        'source-layer': 'poi',
        minzoom: 14,
        filter: ['has', 'name'],
        layout: {
          'text-field': ['concat', '● ', NAME],
          'text-font': FONT,
          'text-size': 11,
          'text-anchor': 'left',
          'text-justify': 'left',
          'text-offset': [-0.4, 0],
          'text-max-width': 10,
          'symbol-sort-key': ['get', 'rank'],
        },
        paint: { 'text-color': '#ffe08a', ...HALO },
      },
      {
        id: 'lbl-place',
        type: 'symbol',
        source: 'osm',
        'source-layer': 'place',
        layout: {
          'text-field': NAME,
          'text-font': BOLD,
          'text-size': ['match', ['get', 'class'], ['city'], 18, ['town'], 15, ['village', 'suburb'], 13, 11],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.05,
          'text-max-width': 8,
        },
        paint: { 'text-color': '#ffffff', ...HALO },
      },
    ],
    sky: {
      'sky-color': '#88b4e0',
      'horizon-color': '#d6e4f0',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.8,
      'fog-color': '#c8d6e4',
      'fog-ground-blend': 0.85,
    },
  };
}
