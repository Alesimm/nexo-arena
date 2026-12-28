import type { LcuMatchDetail, LcuMatchDetailPlayer, LcuMatchItem } from '../bridge/client';
import { img, type ChampData } from '../data/ddragon';

const W = 1200;
const H = 675;

function loadImageSafe(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 3500);
    im.onload = () => {
      window.clearTimeout(timer);
      resolve(im);
    };
    im.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    im.src = url;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function fmtDur(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function truncText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let out = text;
  while (out.length > 3 && ctx.measureText(`${out}…`).width > maxW) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function drawPlayerRow(
  ctx: CanvasRenderingContext2D,
  p: LcuMatchDetailPlayer,
  x: number,
  y: number,
  w: number,
  h: number,
  isBlue: boolean,
  maxDmg: number,
  mins: number,
  champs: ChampData | null,
  champImg: HTMLImageElement | null,
  itemImgs: (HTMLImageElement | null)[],
  focusLabel: string,
) {
  const champ = champs?.byKey[String(p.championKey)] ?? champs?.byKey[p.championKey];
  const champName = champ?.name ?? String(p.championKey);

  // Row background
  roundRect(ctx, x, y, w, h, 8);
  if (p.isMe) {
    ctx.fillStyle = isBlue ? 'rgba(56, 189, 248, 0.16)' : 'rgba(248, 113, 113, 0.16)';
    ctx.fill();
    ctx.strokeStyle = isBlue ? 'rgba(56, 189, 248, 0.55)' : 'rgba(248, 113, 113, 0.55)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.032)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // Champion portrait
  const av = 34;
  const ax = x + 8;
  const ay = y + (h - av) / 2;
  ctx.save();
  roundRect(ctx, ax, ay, av, av, 6);
  ctx.clip();
  if (champImg) {
    ctx.drawImage(champImg, ax, ay, av, av);
  } else {
    ctx.fillStyle = isBlue ? '#1e3a5f' : '#5b2121';
    ctx.fillRect(ax, ay, av, av);
    ctx.fillStyle = '#e5e7eb';
    ctx.font = '700 12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(champName.slice(0, 2).toUpperCase(), ax + av / 2, ay + av / 2);
  }
  ctx.restore();

  // Level badge
  ctx.fillStyle = '#0b0d12';
  roundRect(ctx, ax + av - 14, ay + av - 12, 15, 13, 4);
  ctx.fill();
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 9px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(p.level), ax + av - 6.5, ay + av - 5.5);

  // Player name & champ
  const tx = ax + av + 10;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.isMe ? '#ffffff' : '#f0eee9';
  ctx.font = p.isMe ? '700 13px Inter, system-ui, sans-serif' : '600 12.5px Inter, system-ui, sans-serif';
  const rawName = p.riotId || (p.isMe ? focusLabel : champName);
  ctx.fillText(truncText(ctx, rawName, 140), tx, y + 20);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 10.5px Inter, system-ui, sans-serif';
  ctx.fillText(truncText(ctx, champName, 120), tx, y + 36);

  // KDA
  const kdaX = x + 200;
  const kdaRatio = ((p.k + p.a) / Math.max(1, p.d)).toFixed(2);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 12.5px Inter, system-ui, sans-serif';
  ctx.fillText(`${p.k} / ${p.d} / ${p.a}`, kdaX, y + 20);
  ctx.fillStyle = Number(kdaRatio) >= 3 ? '#34d399' : '#94a3b8';
  ctx.font = '600 10.5px Inter, system-ui, sans-serif';
  ctx.fillText(`${kdaRatio} KDA`, kdaX, y + 36);

  // Damage bar
  const dmgX = x + 286;
  const barW = 86;
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  ctx.fillText(p.damage.toLocaleString('es'), dmgX, y + 19);
  roundRect(ctx, dmgX, y + 26, barW, 7, 3.5);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fill();
  const fillW = Math.max(4, Math.round((p.damage / Math.max(1, maxDmg)) * barW));
  roundRect(ctx, dmgX, y + 26, fillW, 7, 3.5);
  ctx.fillStyle = isBlue ? '#38bdf8' : '#f87171';
  ctx.fill();

  // CS
  const csX = x + 388;
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '700 11.5px Inter, system-ui, sans-serif';
  ctx.fillText(`${p.cs} CS`, csX, y + 20);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 10px Inter, system-ui, sans-serif';
  ctx.fillText(`${(p.cs / mins).toFixed(1)}/m`, csX, y + 36);

  // Items (up to 6)
  const ix0 = x + 440;
  const isz = 21;
  const gap = 3;
  for (let i = 0; i < 6; i++) {
    const ix = ix0 + i * (isz + gap);
    const iy = y + (h - isz) / 2;
    const im = itemImgs[i];
    ctx.save();
    roundRect(ctx, ix, iy, isz, isz, 4);
    ctx.clip();
    if (im) {
      ctx.drawImage(im, ix, iy, isz, isz);
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fillRect(ix, iy, isz, isz);
    }
    ctx.restore();
  }
}

export async function renderMatchSummaryCanvas({
  detail,
  match,
  queueLabel,
  champs,
  focusLabel = 'Tú',
}: {
  detail: LcuMatchDetail;
  match: LcuMatchItem;
  queueLabel: string;
  champs: ChampData | null;
  focusLabel?: string;
}): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D no disponible.');

  const version = champs?.version ?? null;
  const blueTeam = detail.teams.blue;
  const redTeam = detail.teams.red;
  const bluePlayers = detail.players.filter((p) => p.teamId === 100).slice(0, 5);
  const redPlayers = detail.players.filter((p) => p.teamId === 200).slice(0, 5);
  const maxDmg = Math.max(1, ...detail.players.map((p) => p.damage));
  const mins = Math.max(1, detail.durationSec / 60);

  // Background — Obsidian Editorial
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#0b0d12');
  bgGrad.addColorStop(0.55, '#11141c');
  bgGrad.addColorStop(1, '#090a0e');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle accent glow top-left & top-right
  const leftGlow = ctx.createRadialGradient(180, 90, 10, 180, 90, 340);
  leftGlow.addColorStop(0, match.win ? 'rgba(16, 185, 129, 0.16)' : 'rgba(248, 113, 113, 0.16)');
  leftGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = leftGlow;
  ctx.fillRect(0, 0, W, H);

  // Header container
  roundRect(ctx, 28, 22, W - 56, 76, 14);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Brand square + VeyraLoL
  roundRect(ctx, 48, 44, 14, 14, 4);
  ctx.fillStyle = '#e07c18';
  ctx.fill();
  ctx.fillStyle = '#f0eee9';
  ctx.font = '800 18px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('VeyraLoL', 70, 51);
  ctx.fillStyle = '#64748b';
  ctx.font = '600 11px Inter, system-ui, sans-serif';
  ctx.fillText('RESUMEN DE PARTIDA', 70, 72);

  // Center result badge
  const pillText = match.win ? 'VICTORIA' : 'DERROTA';
  const pillColor = match.win ? '#10b981' : '#f87171';
  roundRect(ctx, W / 2 - 92, 39, 184, 42, 10);
  ctx.fillStyle = match.win ? 'rgba(16, 185, 129, 0.18)' : 'rgba(248, 113, 113, 0.18)';
  ctx.fill();
  ctx.strokeStyle = pillColor;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = pillColor;
  ctx.font = '800 19px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(pillText, W / 2, 60);

  // Right match metadata
  ctx.textAlign = 'right';
  ctx.fillStyle = '#f0eee9';
  ctx.font = '700 14px Inter, system-ui, sans-serif';
  ctx.fillText(`${queueLabel} · ${fmtDur(detail.durationSec)}`, W - 48, 50);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 12px Inter, system-ui, sans-serif';
  ctx.fillText(new Date(match.at).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }), W - 48, 72);

  // Objective comparison strip
  const sumY = 114;
  roundRect(ctx, 28, sumY, W - 56, 60, 12);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.stroke();

  const bKills = blueTeam?.kills ?? bluePlayers.reduce((s, p) => s + p.k, 0);
  const rKills = redTeam?.kills ?? redPlayers.reduce((s, p) => s + p.k, 0);
  const bGold = bluePlayers.reduce((s, p) => s + p.gold, 0);
  const rGold = redPlayers.reduce((s, p) => s + p.gold, 0);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#38bdf8';
  ctx.font = '800 16px Inter, system-ui, sans-serif';
  ctx.fillText(`Equipo Azul  ${blueTeam?.win ? '· Victoria' : ''}`, 48, sumY + 23);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  ctx.fillText(
    `Torres ${blueTeam?.towers ?? 0}  ·  Dragones ${blueTeam?.dragons ?? 0}  ·  Barones ${blueTeam?.barons ?? 0}  ·  ${(bGold / 1000).toFixed(1)}k oro`,
    48,
    sumY + 44,
  );

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 24px Inter, system-ui, sans-serif';
  ctx.fillText(`${bKills}  —  ${rKills}`, W / 2, sumY + 32);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#f87171';
  ctx.font = '800 16px Inter, system-ui, sans-serif';
  ctx.fillText(`${redTeam?.win ? 'Victoria ·  ' : ''}Equipo Rojo`, W - 48, sumY + 23);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  ctx.fillText(
    `${(rGold / 1000).toFixed(1)}k oro  ·  Barones ${redTeam?.barons ?? 0}  ·  Dragones ${redTeam?.dragons ?? 0}  ·  Torres ${redTeam?.towers ?? 0}`,
    W - 48,
    sumY + 44,
  );

  // Preload all champion & item images in parallel (with timeout/fallback)
  const allPlayers = [...bluePlayers, ...redPlayers];
  const loaded = await Promise.all(
    allPlayers.map(async (p) => {
      const champ = champs?.byKey[String(p.championKey)] ?? champs?.byKey[p.championKey];
      const champImg = await loadImageSafe(champ && version ? img.square(version, champ.id) : null);
      const itemImgs = await Promise.all(
        Array.from({ length: 6 }, (_, i) => {
          const itemId = p.items[i] ?? 0;
          return itemId > 0 && version ? loadImageSafe(img.item(version, itemId)) : Promise.resolve(null);
        }),
      );
      return { champImg, itemImgs };
    }),
  );

  // Two team columns
  const colW = 592;
  const colGap = 16;
  const leftX = (W - (colW * 2 + colGap)) / 2;
  const rightX = leftX + colW + colGap;
  const rowH = 58;
  const rowGap = 10;
  const rowsY = 196;

  // Column labels
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = '700 10.5px Inter, system-ui, sans-serif';
  ctx.fillText('JUGADOR / CAMPEÓN', leftX + 52, rowsY - 6);
  ctx.fillText('K / D / A', leftX + 200, rowsY - 6);
  ctx.fillText('DAÑO', leftX + 286, rowsY - 6);
  ctx.fillText('CS', leftX + 388, rowsY - 6);
  ctx.fillText('OBJETOS', leftX + 440, rowsY - 6);

  ctx.fillText('JUGADOR / CAMPEÓN', rightX + 52, rowsY - 6);
  ctx.fillText('K / D / A', rightX + 200, rowsY - 6);
  ctx.fillText('DAÑO', rightX + 286, rowsY - 6);
  ctx.fillText('CS', rightX + 388, rowsY - 6);
  ctx.fillText('OBJETOS', rightX + 440, rowsY - 6);

  bluePlayers.forEach((p, i) => {
    const asset = loaded[i];
    drawPlayerRow(ctx, p, leftX, rowsY + i * (rowH + rowGap), colW, rowH, true, maxDmg, mins, champs, asset.champImg, asset.itemImgs, focusLabel);
  });

  redPlayers.forEach((p, i) => {
    const asset = loaded[bluePlayers.length + i];
    drawPlayerRow(ctx, p, rightX, rowsY + i * (rowH + rowGap), colW, rowH, false, maxDmg, mins, champs, asset.champImg, asset.itemImgs, focusLabel);
  });

  // Footer
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = '500 11.5px Inter, system-ui, sans-serif';
  ctx.fillText('Generado localmente con VeyraLoL · 100 % gratuito y sin APIs pagas', 32, H - 24);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 11.5px Inter, system-ui, sans-serif';
  ctx.fillText(version ? `Parche ${version}` : 'League of Legends', W - 32, H - 24);

  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('No se pudo generar el PNG.'));
    }, 'image/png');
  });
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function downloadMatchSummaryPng(opts: Parameters<typeof renderMatchSummaryCanvas>[0]): Promise<void> {
  const canvas = await renderMatchSummaryCanvas(opts);
  const blob = await canvasToBlob(canvas);
  const stamp = new Date(opts.match.at).toISOString().slice(0, 10);
  triggerDownload(blob, `veyralol-partida-${stamp}-${opts.match.id}.png`);
}

export async function copyMatchSummaryPng(opts: Parameters<typeof renderMatchSummaryCanvas>[0]): Promise<'copied' | 'downloaded'> {
  const canvas = await renderMatchSummaryCanvas(opts);
  const blob = await canvasToBlob(canvas);
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.write === 'function') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    } catch {
      /* fallback a descarga si el navegador/WebView bloquea el portapapeles */
    }
  }
  const stamp = new Date(opts.match.at).toISOString().slice(0, 10);
  triggerDownload(blob, `veyralol-partida-${stamp}-${opts.match.id}.png`);
  return 'downloaded';
}
