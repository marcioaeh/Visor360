import type { Note } from './types';
import type { ExportContext } from './exporters';
import { PdfDoc, wrapText } from './pdf';
import { formatTime } from './format';
import { categoryById, countByCategory } from './categories';
import { noteColor } from './colors';
import { formatDecimal, formatUtm } from './geo';
import { dataUrlBytes } from './shots';

/**
 * Informe PDF de la inspección: portada con el resumen por tipo, plano de la ruta con las notas
 * numeradas, índice de notas y una ficha por nota (capturas del 360 y del mapa, PK, coordenadas).
 */

export interface ReportMeta {
  titulo: string;
  proyecto?: string;
  autor?: string;
  /** Líneas de detalle (videos, GPX, eje…). */
  archivos?: string[];
  /** Texto del filtro aplicado (si se exporta solo una parte). */
  filtro?: string;
  /** Pedir las teselas satelitales para el fondo del plano. */
  satelite?: boolean;
}

const M = 40; // margen
const DARK = '#1f2a37';
const MUTED = '#5b6573';
const LINE = '#d0d5dc';

/** Color legible sobre papel (el blanco de las notas pasa a gris). */
function ink(hex: string): string {
  return hex.toLowerCase() === '#e6edf3' ? '#8b949e' : hex;
}

// --- plano de la ruta (canvas, Web Mercator) ---

const TILE = 256;
function mercX(lon: number, z: number): number {
  return ((lon + 180) / 360) * TILE * 2 ** z;
}
function mercY(lat: number, z: number): number {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
}

function loadImage(url: string, ms: number): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const t = setTimeout(() => resolve(null), ms);
    img.onload = () => {
      clearTimeout(t);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(t);
      resolve(null);
    };
    img.src = url;
  });
}

export interface PlanInput {
  ruta?: [number, number][];
  eje?: [number, number][];
  notes: readonly Note[];
  numberOf: (n: Note) => number;
}

/**
 * Dibuja el plano: fondo satelital (si se pide y llega), ruta, eje y notas numeradas,
 * con flecha de norte y barra de escala. Devuelve un JPEG (data URL) o undefined si no hay nada que dibujar.
 */
export async function renderPlan(input: PlanInput, wPx: number, hPx: number, satellite: boolean): Promise<string | undefined> {
  const pts: [number, number][] = [...(input.ruta ?? []), ...(input.eje ?? []), ...input.notes.filter((n) => n.coords).map((n) => [n.coords!.lon, n.coords!.lat] as [number, number])];
  if (!pts.length || typeof document === 'undefined') return undefined;
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lon, lat] of pts) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const pad = 60;
  // Zoom fraccionario que encaja todo; las teselas se piden al zoom entero inferior y se escalan.
  let z = 19;
  for (; z > 1; z -= 0.25) {
    const w = mercX(maxLon, z) - mercX(minLon, z);
    const h = mercY(minLat, z) - mercY(maxLat, z);
    if (w <= wPx - 2 * pad && h <= hPx - 2 * pad) break;
  }
  const cx = (mercX(minLon, z) + mercX(maxLon, z)) / 2;
  const cy = (mercY(minLat, z) + mercY(maxLat, z)) / 2;
  const x0 = cx - wPx / 2;
  const y0 = cy - hPx / 2;
  const px = (lon: number, lat: number): [number, number] => [mercX(lon, z) - x0, mercY(lat, z) - y0];

  const c = document.createElement('canvas');
  c.width = wPx;
  c.height = hPx;
  const ctx = c.getContext('2d');
  if (!ctx) return undefined;
  ctx.fillStyle = '#eef1f4';
  ctx.fillRect(0, 0, wPx, hPx);

  let sat = false;
  if (satellite) {
    const zi = Math.min(19, Math.floor(z));
    const k = 2 ** (z - zi); // escala de la tesela entera al zoom del plano
    const tx0 = Math.floor(x0 / k / TILE);
    const ty0 = Math.floor(y0 / k / TILE);
    const tx1 = Math.floor((x0 + wPx) / k / TILE);
    const ty1 = Math.floor((y0 + hPx) / k / TILE);
    const n = 2 ** zi;
    const jobs: Promise<void>[] = [];
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 80) {
      for (let tx = tx0; tx <= tx1; tx++) {
        for (let ty = ty0; ty <= ty1; ty++) {
          if (ty < 0 || ty >= n) continue;
          const wx = ((tx % n) + n) % n;
          jobs.push(
            loadImage(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zi}/${ty}/${wx}`, 8000).then((img) => {
              if (!img) return;
              ctx.drawImage(img, tx * TILE * k - x0, ty * TILE * k - y0, TILE * k + 0.5, TILE * k + 0.5);
              sat = true;
            }),
          );
        }
      }
      await Promise.all(jobs);
    }
  }

  const path = (coords: [number, number][]) => {
    ctx.beginPath();
    coords.forEach(([lon, lat], i) => {
      const [x, y] = px(lon, lat);
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
  };
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (input.eje?.length) {
    path(input.eje);
    ctx.strokeStyle = sat ? 'rgba(13,17,23,0.6)' : 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.setLineDash([14, 8]);
    ctx.strokeStyle = '#f2b705';
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (input.ruta?.length) {
    path(input.ruta);
    ctx.strokeStyle = 'rgba(13,17,23,0.55)';
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.strokeStyle = '#2f81f7';
    ctx.lineWidth = 5;
    ctx.stroke();
    // Inicio (verde) y fin (rojo) de la ruta.
    for (const [i, col] of [[0, '#2da44e'], [input.ruta.length - 1, '#cf222e']] as const) {
      const [x, y] = px(...input.ruta[i]);
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
  }
  // Notas numeradas, color de su tipo.
  ctx.font = 'bold 20px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const n of input.notes) {
    if (!n.coords) continue;
    const [x, y] = px(n.coords.lon, n.coords.lat);
    const label = String(input.numberOf(n));
    const r = Math.max(15, ctx.measureText(label).width / 2 + 7);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = noteColor(n);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0d1117';
    ctx.stroke();
    ctx.fillStyle = noteColor(n).toLowerCase() === '#e6edf3' || noteColor(n).toLowerCase() === '#f2b705' ? '#0d1117' : '#fff';
    ctx.fillText(label, x, y + 1);
  }

  // Flecha de norte.
  const nx = wPx - 50;
  const ny = 60;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.beginPath();
  ctx.arc(nx, ny, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0d1117';
  ctx.beginPath();
  ctx.moveTo(nx, ny - 26);
  ctx.lineTo(nx + 11, ny + 8);
  ctx.lineTo(nx, ny + 2);
  ctx.lineTo(nx - 11, ny + 8);
  ctx.closePath();
  ctx.fill();
  ctx.font = 'bold 18px Helvetica, Arial, sans-serif';
  ctx.fillText('N', nx, ny + 20);

  // Barra de escala (metros por píxel del plano en la latitud media).
  const latMid = (minLat + maxLat) / 2;
  const mPerPx = (156543.03392 * Math.cos((latMid * Math.PI) / 180)) / 2 ** z / (TILE / 256);
  const target = mPerPx * wPx * 0.22;
  const nice = [1, 2, 5].flatMap((b) => [1, 10, 100, 1000, 10000].map((e) => b * e)).sort((a, b) => a - b);
  const meters = nice.reduce((best, v) => (v <= target ? v : best), nice[0]);
  const barPx = meters / mPerPx;
  const bx = 30;
  const by = hPx - 36;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillRect(bx - 12, by - 30, barPx + 24 + 90, 48);
  ctx.fillStyle = '#0d1117';
  ctx.fillRect(bx, by, barPx, 8);
  ctx.fillStyle = '#fff';
  ctx.fillRect(bx + barPx / 2, by + 1.5, barPx / 2 - 1.5, 5);
  ctx.fillStyle = '#0d1117';
  ctx.textAlign = 'left';
  ctx.font = '18px Helvetica, Arial, sans-serif';
  ctx.fillText(meters >= 1000 ? `${meters / 1000} km` : `${meters} m`, bx + barPx + 10, by + 4);
  ctx.fillText('0', bx - 4, by - 14);
  if (sat) {
    ctx.font = '13px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText('Imagen: Esri, Maxar, Earthstar Geographics', wPx - 10, hPx - 10);
  }
  ctx.strokeStyle = '#9aa3ad';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, wPx - 2, hPx - 2);
  return c.toDataURL('image/jpeg', 0.85);
}

// --- documento ---

export async function buildReport(notes: readonly Note[], ctx: ExportContext, meta: ReportMeta): Promise<Uint8Array> {
  const pdf = new PdfDoc();
  const W = pdf.w;
  const H = pdf.h;
  const CW = W - 2 * M;
  const pk = (n: Note) => ctx.pk?.(n);
  const pks = notes.map(pk).filter((v): v is string => !!v);
  const today = new Date().toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });

  // ---------- Portada ----------
  pdf.addPage();
  pdf.rect(0, 0, W, 210, { fill: DARK });
  pdf.text('INFORME DE INSPECCIÓN VIAL', M, 70, { size: 11, bold: true, color: '#f2b705' });
  let y = pdf.paragraph(meta.titulo || 'Recorrido', M, 105, CW, { size: 26, bold: true, color: '#ffffff', lineHeight: 31, maxLines: 2 });
  if (meta.proyecto) pdf.paragraph(meta.proyecto, M, y + 4, CW, { size: 13, color: '#d0d7de', maxLines: 2 });
  pdf.text(today, M, 190, { size: 10, color: '#d0d7de' });

  y = 250;
  const field = (label: string, value: string) => {
    pdf.text(label.toUpperCase(), M, y, { size: 8, bold: true, color: MUTED });
    y = pdf.paragraph(value, M + 120, y, CW - 120, { size: 10.5 }) + 6;
  };
  if (meta.autor) field('Elaborado por', meta.autor);
  field('Fecha del informe', today);
  field('Notas', `${notes.length}${meta.filtro ? ` (filtro: ${meta.filtro})` : ''}`);
  if (pks.length) field('Tramo con notas', `PK ${pks[0]} a PK ${pks[pks.length - 1]}`);
  if (notes.length) field('Tiempo del video', `${formatTime(notes[0].time)} a ${formatTime(notes[notes.length - 1].time)}`);
  for (const line of meta.archivos ?? []) {
    const i = line.indexOf(':');
    if (i > 0) field(line.slice(0, i), line.slice(i + 1).trim());
    else field('Dato', line);
  }

  // Resumen por tipo.
  y += 16;
  pdf.text('Resumen por tipo', M, y, { size: 14, bold: true, color: DARK });
  y += 14;
  const counts = countByCategory(notes);
  const rowH = 22;
  pdf.rect(M, y, CW, rowH, { fill: '#eef1f4' });
  pdf.text('Tipo', M + 30, y + 15, { size: 9, bold: true, color: MUTED });
  pdf.text('Notas', M + CW - 110, y + 15, { size: 9, bold: true, color: MUTED, align: 'right' });
  pdf.text('%', M + CW - 10, y + 15, { size: 9, bold: true, color: MUTED, align: 'right' });
  y += rowH;
  const maxCount = Math.max(1, ...counts.map((c) => c.count));
  for (const c of counts) {
    pdf.rect(M + 10, y + 7, 10, 10, { fill: ink(c.color) });
    pdf.text(c.name, M + 30, y + 15, { size: 10.5 });
    // Barra proporcional.
    pdf.rect(M + 230, y + 8, ((CW - 380) * c.count) / maxCount, 8, { fill: ink(c.color) });
    pdf.text(String(c.count), M + CW - 110, y + 15, { size: 10.5, bold: true, align: 'right' });
    pdf.text(`${Math.round((c.count / Math.max(1, notes.length)) * 100)}%`, M + CW - 10, y + 15, { size: 10, color: MUTED, align: 'right' });
    pdf.line(M, y + rowH, M + CW, y + rowH, LINE);
    y += rowH;
  }
  pdf.text('Total', M + 30, y + 15, { size: 10.5, bold: true });
  pdf.text(String(notes.length), M + CW - 110, y + 15, { size: 10.5, bold: true, align: 'right' });

  // ---------- Plano de la ruta ----------
  const plan = await renderPlan({ ...(ctx.routeLines ?? {}), notes, numberOf: ctx.numberOf }, 1545, 1800, meta.satelite !== false);
  if (plan) {
    pdf.addPage();
    pdf.text('Plano de la ruta', M, M + 14, { size: 16, bold: true, color: DARK });
    pdf.text('Notas numeradas con el color de su tipo · ruta GPX en azul · eje en amarillo discontinuo · inicio verde, fin rojo', M, M + 32, { size: 8.5, color: MUTED });
    const ph = (CW * 1800) / 1545;
    pdf.image(dataUrlBytes(plan), M, M + 44, CW, ph);
    // Leyenda de tipos.
    let lx = M;
    const ly = M + 44 + ph + 18;
    for (const c of counts) {
      const label = `${c.name} (${c.count})`;
      const w = 16 + label.length * 4.8 + 14;
      if (lx + w > M + CW) break;
      pdf.circle(lx + 5, ly - 3, 4.5, { fill: ink(c.color) });
      pdf.text(label, lx + 14, ly, { size: 8.5 });
      lx += w;
    }
  }

  // ---------- Índice de notas ----------
  pdf.addPage();
  pdf.text('Índice de notas', M, M + 14, { size: 16, bold: true, color: DARK });
  y = M + 34;
  const cols = [
    { t: 'N°', x: M + 4, w: 24 },
    { t: 'Tiempo', x: M + 30, w: 44 },
    { t: 'PK', x: M + 76, w: 50 },
    { t: 'Tipo', x: M + 128, w: 100 },
    { t: 'Nota', x: M + 232, w: CW - 232 - 4 },
  ];
  const header = () => {
    pdf.rect(M, y, CW, 18, { fill: '#eef1f4' });
    for (const c of cols) pdf.text(c.t, c.x, y + 12.5, { size: 8.5, bold: true, color: MUTED });
    y += 18;
  };
  header();
  for (const n of notes) {
    const lines = wrapText(n.text, cols[4].w, 9).slice(0, 3);
    const h = Math.max(18, lines.length * 11.5 + 6.5);
    if (y + h > H - M - 20) {
      pdf.addPage();
      y = M;
      header();
    }
    const cat = categoryById(n.categoria);
    pdf.circle(cols[0].x + 3, y + 9, 3, { fill: ink(noteColor(n)) });
    pdf.text(String(ctx.numberOf(n)), cols[0].x + 9, y + 12.5, { size: 9, bold: true });
    pdf.text(formatTime(n.time), cols[1].x, y + 12.5, { size: 9 });
    pdf.text(pk(n) ?? '', cols[2].x, y + 12.5, { size: 9 });
    pdf.paragraph(cat?.name ?? 'Sin categoría', cols[3].x, y + 12.5, cols[3].w, { size: 8.5, color: cat ? DARK : MUTED, maxLines: 2, lineHeight: 10.5 });
    lines.forEach((l, i) => pdf.text(l + (i === 2 && wrapText(n.text, cols[4].w, 9).length > 3 ? '…' : ''), cols[4].x, y + 12.5 + i * 11.5, { size: 9 }));
    y += h;
    pdf.line(M, y, M + CW, y, LINE);
  }

  // ---------- Fichas ----------
  pdf.addPage();
  pdf.text('Fichas de notas', M, M + 14, { size: 16, bold: true, color: DARK });
  y = M + 30;
  for (const n of notes) {
    const col = ink(noteColor(n));
    const cat = categoryById(n.categoria);
    const shots = (['v360', 'mapa'] as const)
      .map((k) => n.fotos?.[k])
      .filter((u): u is string => !!u && u.startsWith('data:image/jpeg'))
      .map((u) => {
        const b = dataUrlBytes(u);
        const s = PdfDoc.imageSize(b);
        return s ? { b, ratio: s.width / s.height } : null;
      })
      .filter((v): v is { b: Uint8Array; ratio: number } => !!v);
    // Capturas en una fila con la misma altura.
    const gap = 8;
    const sumRatio = shots.reduce((a, s) => a + s.ratio, 0);
    const imgH = shots.length ? Math.min(210, (CW - gap * (shots.length - 1)) / sumRatio) : 0;
    const textLines = wrapText(n.text, CW - 16, 10.5);
    const dataLines = [
      n.coords ? `Coordenadas: ${formatDecimal(n.coords)}${n.utm ? `   ·   UTM ${formatUtm(n.utm)}` : ''}` : '',
      `${n.view ? `Vista 360: ${Math.round(n.view.yaw)}°, ${Math.round(n.view.pitch)}°   ·   ` : ''}Creada: ${new Date(n.createdAt).toLocaleString('es')}`,
    ].filter(Boolean);
    const cardH = 30 + (imgH ? imgH + 10 : 0) + textLines.length * 13.5 + 6 + dataLines.length * 11 + 12;
    if (y + cardH > H - M - 20 && y > M + 40) {
      pdf.addPage();
      y = M;
    }
    const top = y;
    pdf.rect(M, top, CW, 26, { fill: '#f3f5f7' });
    pdf.rect(M, top, 4, cardH, { fill: col });
    pdf.circle(M + 22, top + 13, 10, { fill: col });
    const num = String(ctx.numberOf(n));
    const dark = ['#f2b705', '#8b949e'].includes(col.toLowerCase());
    pdf.text(num, M + 22, top + 16.5, { size: num.length > 2 ? 8 : 10, bold: true, color: dark ? '#0d1117' : '#ffffff', align: 'center' });
    pdf.text(`Nota ${num}`, M + 40, top + 17, { size: 11.5, bold: true, color: DARK });
    let hx = M + 40 + 60;
    if (pk(n)) {
      pdf.text(`PK ${pk(n)}`, hx, top + 17, { size: 11.5, bold: true, color: DARK });
      hx += 80;
    }
    pdf.text(cat?.name ?? 'Sin categoría', hx, top + 17, { size: 10, color: cat ? col : MUTED, bold: !!cat });
    pdf.text(`Video ${formatTime(n.time)}`, M + CW - 10, top + 17, { size: 10, color: MUTED, align: 'right' });
    y = top + 34;
    if (imgH) {
      let x = M + 8;
      for (const s of shots) {
        const w = imgH * s.ratio;
        pdf.image(s.b, x, y, w, imgH);
        pdf.rect(x, y, w, imgH, { stroke: LINE });
        x += w + gap;
      }
      y += imgH + 10;
    }
    y = pdf.paragraph(n.text, M + 10, y + 9, CW - 16, { size: 10.5, lineHeight: 13.5 });
    y += 2;
    for (const l of dataLines) {
      pdf.text(l, M + 10, y + 6, { size: 8.5, color: MUTED });
      y += 11;
    }
    y = top + cardH + 14;
  }

  // ---------- Pie de página ----------
  const total = pdf.pageCount;
  for (let i = 0; i < total; i++) {
    pdf.goToPage(i);
    if (i > 0) pdf.line(M, H - 30, W - M, H - 30, LINE);
    pdf.text(`${meta.titulo || 'Informe de inspección'}`, M, H - 18, { size: 8, color: i ? MUTED : '#9aa3ad' });
    pdf.text(`Página ${i + 1} de ${total}`, W - M, H - 18, { size: 8, color: i ? MUTED : '#9aa3ad', align: 'right' });
  }
  return pdf.toBytes({ title: meta.titulo });
}
