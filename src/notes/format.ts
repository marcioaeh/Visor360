import type { Note } from './types';

/** 75.4 -> "1:15", 3725 -> "1:02:05" */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** Acepta "1:15", "01:02:05" o "75" y devuelve segundos; null si no es válido. */
export function parseTime(input: string): number | null {
  const parts = input.trim().split(':');
  if (parts.length === 0 || parts.length > 3) return null;
  let total = 0;
  for (const p of parts) {
    if (!/^\d+(\.\d+)?$/.test(p)) return null;
    total = total * 60 + Number(p);
  }
  return total;
}

export function firstLine(text: string, max = 80): string {
  const line = text.split('\n')[0].trim();
  return line.length > max ? line.slice(0, max - 1) + '…' : line;
}

export function toMarkdown(notes: Note[], title = 'Notas del recorrido'): string {
  const out = [`# ${title}`, '', `${notes.length} nota${notes.length === 1 ? '' : 's'}`, ''];
  for (const n of notes) {
    const view = n.view ? ` _(vista ${Math.round(n.view.yaw)}°, ${Math.round(n.view.pitch)}°)_` : '';
    const [head, ...rest] = n.text.split('\n');
    out.push(`- **${formatTime(n.time)}** ${head}${view}`);
    for (const r of rest) out.push(`  ${r}`);
  }
  return out.join('\n') + '\n';
}
