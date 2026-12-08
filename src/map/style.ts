import type { StyleSpecification } from 'maplibre-gl';

/**
 * Estilo "híbrido": imagen satelital + calles + nombres de lugares, y relieve para la vista 3D.
 * Fuentes públicas sin clave:
 *  - Satélite, calles y etiquetas: Esri World Imagery y capas de referencia (ArcGIS Online).
 *  - Relieve: Terrain Tiles (Mapzen/AWS Open Data, formato terrarium).
 * Todas necesitan internet; sin conexión queda el fondo liso con la ruta encima.
 */
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';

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
    sources: {
      sat: raster('World_Imagery', '© Esri, Maxar, Earthstar Geographics'),
      roads: raster('Reference/World_Transportation', '', 18),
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
      { id: 'labels', type: 'raster', source: 'labels' },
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
