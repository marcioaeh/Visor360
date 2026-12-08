/**
 * Dibuja en un canvas los elementos HTML que el mapa pone encima del WebGL (marcadores de
 * nombres del KML, marcas de PK, notas, posición, recuadro del PK actual). No salen en el
 * canvas de MapLibre, así que para la captura se copian a mano: fondo, borde izquierdo,
 * bordes redondeados y texto (con su halo si tiene text-shadow).
 */

function visible(el: Element): boolean {
  const cs = getComputedStyle(el);
  return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
}

function transparent(c: string): boolean {
  return !c || c === 'transparent' || /rgba?\([^)]*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * Copia `els` (y sus descendientes) sobre `ctx`. `origin` es el rectángulo en pantalla que
 * corresponde al (0,0) del canvas y `k` los píxeles del canvas por píxel CSS.
 */
export function drawOverlays(ctx: CanvasRenderingContext2D, els: Iterable<Element>, origin: DOMRect, k: number): void {
  const X = (v: number) => (v - origin.left) * k;
  const Y = (v: number) => (v - origin.top) * k;
  const drawBox = (el: Element) => {
    if (!visible(el)) return;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.right < origin.left || r.left > origin.right || r.bottom < origin.top || r.top > origin.bottom) return;
    ctx.save();
    ctx.globalAlpha = Number(cs.opacity) || 1;
    const radius = parseFloat(cs.borderTopLeftRadius) || 0;
    const x = X(r.left);
    const y = Y(r.top);
    const w = r.width * k;
    const hgt = r.height * k;
    const rad = cs.borderTopLeftRadius.endsWith('%') ? Math.min(w, hgt) / 2 : radius * k;
    if (!transparent(cs.backgroundColor)) {
      roundRect(ctx, x, y, w, hgt, rad);
      ctx.fillStyle = cs.backgroundColor;
      ctx.fill();
    }
    // Borde uniforme (puntos de notas, posición, recuadro del PK) o solo el izquierdo (marcas de PK).
    const bw = parseFloat(cs.borderTopWidth) || 0;
    const lw = parseFloat(cs.borderLeftWidth) || 0;
    if (bw > 0 && cs.borderTopStyle !== 'none' && !transparent(cs.borderTopColor)) {
      roundRect(ctx, x + (bw * k) / 2, y + (bw * k) / 2, w - bw * k, hgt - bw * k, Math.max(0, rad - (bw * k) / 2));
      ctx.lineWidth = bw * k;
      ctx.strokeStyle = cs.borderTopColor;
      ctx.stroke();
    } else if (lw > 0 && cs.borderLeftStyle !== 'none' && !transparent(cs.borderLeftColor)) {
      ctx.fillStyle = cs.borderLeftColor;
      ctx.fillRect(x, y, lw * k, hgt);
    }
    // Texto propio del elemento (no el de sus hijos, que se dibujan aparte).
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const tr = range.getBoundingClientRect();
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${parseFloat(cs.fontSize) * k}px ${cs.fontFamily}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      const text = node.textContent.trim();
      const tx = X(tr.left);
      const ty = Y(tr.top + tr.height / 2);
      if (cs.textShadow && cs.textShadow !== 'none') {
        const m = cs.textShadow.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}|\b[a-z]+\b/i);
        ctx.lineWidth = 3 * k;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = m ? m[0] : '#000';
        ctx.strokeText(text, tx, ty);
      }
      ctx.fillStyle = cs.color;
      ctx.fillText(text, tx, ty);
    }
    ctx.restore();
    for (const child of el.children) drawBox(child);
  };
  for (const el of els) drawBox(el);
}
