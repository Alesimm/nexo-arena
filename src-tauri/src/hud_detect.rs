//! Localiza en pantalla las ranuras Q/W/E/R y el minimapa de LoL a partir de sus bordes.
//! `PersistedSettings.json` da la escala, pero el juego no siempre la guarda al momento y su
//! fórmula exacta no es pública: medir los bordes reales evita que el HUD quede desfasado.

use serde_json::{json, Value};

/// Recorte de la ventana de LoL en BGRA. `left` y `top` son su esquina; las funciones trabajan
/// siempre con coordenadas de la ventana completa (`full_width` × alto).
pub struct Strip<'a> {
    pub px: &'a [u8],
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
    pub full_width: i32,
}

/// Centro del bloque Q/W/E/R, separación entre ranuras y lado de cada una (px físicos).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Skills {
    pub cx: f64,
    pub cy: f64,
    pub step: f64,
    pub size: f64,
}

/// Área jugable del minimapa, sin el marco (px físicos).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Minimap {
    pub left: f64,
    pub top: f64,
    pub size: f64,
    pub flip: bool,
}

// Medidas del HUD a escala 100 % y 1080p.
const SLOT_STEP: f64 = 66.0;
const SLOT_SIZE: f64 = 58.0;
const BLOCK_LEFT: f64 = 100.6;
const BLOCK_BOTTOM: f64 = 102.0;
const MIN_SKILL_SCORE: f64 = 70.0;

/// Zona de la ventana de LoL: x, y, ancho y alto (px físicos).
pub type Zone = (i32, i32, i32, i32);

fn clip(x0: f64, y0: f64, x1: f64, y1: f64, w: i32, h: i32) -> Zone {
    let (x0, y0) = ((x0.floor() as i32).max(0), (y0.floor() as i32).max(0));
    let (x1, y1) = ((x1.ceil() as i32).min(w), (y1.ceil() as i32).min(h));
    (x0, y0, x1 - x0, y1 - y0)
}

/// Lo único que hay que capturar para encontrar Q/W/E/R a cualquier escala.
pub fn skills_zone(w: i32, h: i32) -> Zone {
    let (hr, mid) = (h as f64 / 1080.0, w as f64 / 2.0);
    clip(mid - 262.0 * hr - 12.0, h as f64 - 146.0 * hr - 12.0, mid + 31.0 * hr + 12.0, h as f64 - 40.0 * hr + 12.0, w, h)
}

/// Lo único que hay que capturar para encontrar el minimapa a cualquier escala.
pub fn minimap_zone(w: i32, h: i32, flip: bool) -> Zone {
    let side = 492.0 * h as f64 / 1080.0 + 12.0;
    let (x0, x1) = if flip { (0.0, side) } else { (w as f64 - side, w as f64) };
    clip(x0, h as f64 - side, x1, h as f64, w, h)
}

impl<'a> Strip<'a> {
    pub fn of(px: &'a [u8], (left, top, width, height): Zone, full_width: i32) -> Self {
        Self { px, left, top, width, height, full_width }
    }

    fn is_frame(&self, x: i32, y: i32) -> bool {
        let (x, y) = (x - self.left, y - self.top);
        if x < 0 || y < 0 || x >= self.width || y >= self.height {
            return false;
        }
        let i = ((y * self.width + x) * 4) as usize;
        let near = |v: u8, t: i32| (v as i32 - t).abs() <= 4;
        near(self.px[i], 27) && near(self.px[i + 1], 28) && near(self.px[i + 2], 16)
    }
}

/// Contraste de cada píxel con sus vecinos, ya sumado por columnas (`down`) y por filas (`across`):
/// así medir un borde entero cuesta dos lecturas y se pueden probar miles de posiciones en un instante.
struct Edges {
    left: i32,
    top: i32,
    width: i32,
    height: i32,
    down: Vec<i32>,
    across: Vec<i32>,
}

impl Edges {
    fn new(s: &Strip) -> Self {
        let (w, h) = (s.width as usize, s.height as usize);
        let sum: Vec<i32> = s.px.chunks_exact(4).take(w * h).map(|p| p[0] as i32 + p[1] as i32 + p[2] as i32).collect();
        let edge = |a: i32, b: i32, c: i32| (b - a).abs().max((c - b).abs()).min(120);
        let (mut down, mut across) = (vec![0; w * (h + 1)], vec![0; (w + 1) * h]);
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                let ex = if x > 0 && x + 1 < w { edge(sum[i - 1], sum[i], sum[i + 1]) } else { 0 };
                let ey = if y > 0 && y + 1 < h { edge(sum[i - w], sum[i], sum[i + w]) } else { 0 };
                down[i + w] = down[i] + ex;
                across[y * (w + 1) + x + 1] = across[y * (w + 1) + x] + ey;
            }
        }
        Self { left: s.left, top: s.top, width: s.width, height: s.height, down, across }
    }

    fn slot_score(&self, step: f64, half: f64, cx: f64, cy: f64) -> f64 {
        let (cx, cy) = (cx - self.left as f64, cy - self.top as f64);
        let (y0, y1) = ((cy - half).round() as i32, (cy + half).round() as i32);
        let left = (cx - 1.5 * step - half).round() as i32;
        let right = (cx + 1.5 * step + half).round() as i32;
        if left < 2 || right >= self.width - 2 || y0 < 2 || y1 >= self.height - 2 {
            return 0.0;
        }
        let w = self.width as usize;
        let col = |x: i32, a: i32, b: i32| self.down[b as usize * w + x as usize] - self.down[a as usize * w + x as usize];
        let row = |y: i32, a: i32, b: i32| self.across[y as usize * (w + 1) + b as usize] - self.across[y as usize * (w + 1) + a as usize];
        let mut total = 0.0;
        for i in 0..4 {
            let c = cx + (i as f64 - 1.5) * step;
            let (l, r) = ((c - half).round() as i32, (c + half).round() as i32);
            let (ya, yb, xa, xb) = (y0 + 3, y1 - 3, l + 3, r - 3);
            let s = col(l, ya, yb) + col(r, ya, yb) + row(y0, xa, xb) + row(y1, xa, xb);
            total += s as f64 / (2 * (yb - ya + xb - xa)).max(1) as f64;
        }
        total / 4.0
    }
}

pub fn detect_skills(strip: &Strip, full_height: i32) -> Option<Skills> {
    let hr = full_height as f64 / 1080.0;
    let edges = Edges::new(strip);
    let mut best = (0.0, 0.0, 0.0, 0.0);
    let mut scored: Vec<(f64, f64)> = Vec::new();
    for i in 0..=48 {
        let f = (0.60 + i as f64 * 0.01) * hr;
        let mut top = 0.0;
        for dx in -8..=8 {
            for dy in -8..=8 {
                let cx = strip.full_width as f64 / 2.0 - BLOCK_LEFT * f + dx as f64;
                let cy = full_height as f64 - BLOCK_BOTTOM * f + dy as f64;
                let s = edges.slot_score(SLOT_STEP * f, SLOT_SIZE * f / 2.0, cx, cy);
                // A igual contraste gana la posición más cercana a la teórica.
                let s = s - (dx * dx + dy * dy) as f64 * 0.02;
                if s > top {
                    top = s;
                }
                if s > best.0 {
                    best = (s, f, cx, cy);
                }
            }
        }
        scored.push((f, top));
    }
    // Debe destacar sobre las demás escalas: con la tienda abierta o en carga no hay un ganador claro.
    let rival = scored.iter().filter(|(f, _)| (f - best.1).abs() > 0.07 * hr).map(|(_, s)| *s).fold(0.0, f64::max);
    if best.0 < MIN_SKILL_SCORE || best.0 < rival * 1.12 {
        return None;
    }
    Some(Skills { cx: best.2, cy: best.3, step: SLOT_STEP * best.1, size: SLOT_SIZE * best.1 })
}

/// El marco del minimapa es una banda lisa de 5 px pegada al mapa por los cuatro lados.
pub fn detect_minimap(strip: &Strip, full_height: i32, flip: bool) -> Option<Minimap> {
    let hr = full_height as f64 / 1080.0;
    let band = (2.0 * hr).round().max(1.0) as i32;
    let bottom = full_height - (15.0 * hr).round() as i32;
    let near = (14.0 * hr).round() as i32;
    let max = (bottom - strip.top - 12).min((470.0 * hr) as i32);
    let mut best: Option<(f64, i32)> = None;
    for size in ((130.0 * hr) as i32)..max {
        let top = bottom - size;
        let far = if flip { near + size } else { strip.full_width - near - size };
        // Columna del marco en el lado interior de la pantalla y fila superior del marco.
        let (out_x, in_x) = if flip { (far + band, far - 2) } else { (far - band - 1, far + 1) };
        let mut hit = 0;
        let mut n = 0;
        for k in (size / 8..size * 7 / 8).step_by(3) {
            let x = if flip { near + k } else { far + k };
            hit += (strip.is_frame(out_x, top + k) && !strip.is_frame(in_x, top + k)) as i32;
            hit += (strip.is_frame(x, top - band - 1) && !strip.is_frame(x, top + 1)) as i32;
            n += 2;
        }
        let score = hit as f64 / n.max(1) as f64;
        if best.map_or(true, |(b, _)| score > b) {
            best = Some((score, size));
        }
    }
    let (score, size) = best?;
    if score < 0.8 {
        return None;
    }
    // La banda admite ±2 px: se afina buscando el primer píxel que deja de ser marco.
    let mid = bottom - size / 2;
    let mut edge = if flip { near + size } else { strip.full_width - near - size };
    let step = if flip { -1 } else { 1 };
    edge -= step * 3;
    let mut guard = 0;
    while strip.is_frame(edge, mid) && guard < 12 {
        edge += step;
        guard += 1;
    }
    let refined = if flip { edge + 1 - near } else { strip.full_width - near - edge };
    let size = if (refined - size).abs() <= 4 { refined } else { size };
    Some(Minimap {
        left: if flip { near as f64 } else { (strip.full_width - near - size) as f64 },
        top: (bottom - size) as f64,
        size: size as f64,
        flip,
    })
}

/// Filas del marcador de LoL (Tab): línea central, centro de la primera fila y distancia entre filas.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Board {
    pub cx: f64,
    pub first: f64,
    pub step: f64,
}

impl Board {
    pub fn same(&self, o: &Board) -> bool {
        (self.cx - o.cx).abs() <= 2.5 && (self.first - o.first).abs() <= 2.5 && (self.step - o.step).abs() <= 1.0
    }

    /// En fracciones del alto, como el resto de medidas.
    pub fn to_json(self, height: i32) -> Value {
        let h = height as f64;
        json!({ "cx": self.cx / h, "first": self.first / h, "step": self.step / h })
    }
}

/// Distancia entre filas que se prueba, a 1080p.
const ROW_MIN: f64 = 40.0;
const ROW_MAX: f64 = 104.0;
/// Desvío máximo de la línea central respecto al centro de la pantalla, a 1080p.
const BOARD_SHIFT: f64 = 14.0;
const MIN_BOARD_ICON: f64 = 9.0;

/// Franja central de la pantalla: basta con el último objeto de un equipo y los hechizos del otro.
pub fn board_zone(w: i32, h: i32) -> Zone {
    let (hr, mid) = (h as f64 / 1080.0, w as f64 / 2.0);
    let side = (ROW_MAX * 0.6 + BOARD_SHIFT) * hr + 4.0;
    clip(mid - side, h as f64 * 0.08, mid + side, h as f64 * 0.88, w, h)
}

/// Busca las filas del marcador. A la izquierda de la línea central va el último hueco de objetos y a la
/// derecha los dos hechizos: dibujos con mucho detalle, separados por fondo liso y repetidos a distancia fija.
/// Todo se mide en proporción a esa distancia, así que sirve para cualquier escala.
pub fn detect_board(strip: &Strip, full_height: i32, rows: usize) -> Option<Board> {
    let hr = full_height as f64 / 1080.0;
    let (w, h) = (strip.width as usize, strip.height as usize);
    if rows < 2 || w < 8 || h < 8 || strip.px.len() < w * h * 4 {
        return None;
    }
    let lum: Vec<i32> = strip.px.chunks_exact(4).take(w * h).map(|p| (p[0] as i32 + p[1] as i32 + p[2] as i32) / 3).collect();
    // Detalle acumulado (tabla de sumas): cada caja cuesta cuatro lecturas.
    let mut sum = vec![0i64; (w + 1) * (h + 1)];
    for y in 0..h {
        let mut row = 0i64;
        for x in 0..w {
            let i = y * w + x;
            let gx = if x + 1 < w { (lum[i + 1] - lum[i]).abs() } else { 0 };
            let gy = if y + 1 < h { (lum[i + w] - lum[i]).abs() } else { 0 };
            row += (gx + gy).min(90) as i64;
            sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
        }
    }
    let mean = |x0: f64, x1: f64, y0: f64, y1: f64| -> f64 {
        let (x0, x1) = ((x0.round().max(0.0) as usize).min(w), (x1.round().max(0.0) as usize).min(w));
        let (y0, y1) = ((y0.round().max(0.0) as usize).min(h), (y1.round().max(0.0) as usize).min(h));
        if x1 <= x0 || y1 <= y0 {
            return 0.0;
        }
        let at = |x: usize, y: usize| sum[y * (w + 1) + x];
        (at(x1, y1) - at(x0, y1) - at(x1, y0) + at(x0, y0)) as f64 / ((x1 - x0) * (y1 - y0)) as f64
    };
    // Dibujo menos fondo de una fila, a cada lado. Se queda con la peor: tienen que cumplir todas.
    let fit = |cx: f64, first: f64, p: f64| -> (f64, f64, f64) {
        let (mut total, mut icon, mut back) = (0.0, f64::MAX, 0.0f64);
        for i in 0..rows {
            let y = first + i as f64 * p;
            let spells = mean(cx + 0.13 * p, cx + 0.45 * p, y - 0.34 * p, y + 0.34 * p);
            let item = mean(cx - 0.52 * p, cx - 0.2 * p, y - 0.16 * p, y + 0.25 * p);
            let below = mean(cx + 0.13 * p, cx + 0.45 * p, y + 0.39 * p, y + 0.61 * p).max(mean(cx - 0.52 * p, cx - 0.2 * p, y + 0.34 * p, y + 0.76 * p));
            let beside = mean(cx + 0.485 * p, cx + 0.56 * p, y - 0.3 * p, y + 0.3 * p);
            total += spells + item - 1.6 * below - 0.6 * beside;
            icon = icon.min(spells).min(item);
            back = back.max(below);
        }
        (total / rows as f64, icon, back)
    };
    let (mid, top) = (strip.full_width as f64 / 2.0 - strip.left as f64, strip.top as f64);
    let mut best = (0.0, Board { cx: mid, first: 0.0, step: 0.0 });
    let mut try_at = |cx: f64, first: f64, p: f64| {
        if first - 0.4 * p < 0.0 || first + (rows as f64 - 0.4) * p > h as f64 {
            return;
        }
        let s = fit(cx, first, p).0;
        if s > best.0 {
            best = (s, Board { cx, first, step: p });
        }
    };
    let steps = |from: f64, to: f64, by: f64| (0..=((to - from) / by).floor() as i32).map(move |i| from + i as f64 * by);
    for p in steps(ROW_MIN * hr, ROW_MAX * hr, hr) {
        for first in steps(0.4 * p, h as f64 - (rows as f64 - 0.4) * p, 2.0 * hr) {
            try_at(mid, first, p);
        }
    }
    let (_, rough) = best;
    if rough.step == 0.0 {
        return None;
    }
    let mut try_at = |cx: f64, first: f64, p: f64| {
        let s = fit(cx, first, p).0;
        if s > best.0 {
            best = (s, Board { cx, first, step: p });
        }
    };
    for dp in steps(-1.5 * hr, 1.5 * hr, 0.25 * hr) {
        for dy in steps(-5.0 * hr, 5.0 * hr, hr) {
            for dx in steps(-BOARD_SHIFT * hr, BOARD_SHIFT * hr, hr) {
                try_at(mid + dx, rough.first + dy, rough.step + dp);
            }
        }
    }
    let b = best.1;
    let (_, icon, back) = fit(b.cx, b.first, b.step);
    // El mapa también tiene detalle, pero no lo tiene a rayas: el fondo entre filas ha de ser liso.
    if icon < MIN_BOARD_ICON || back > icon * 0.5 {
        return None;
    }
    Some(Board { cx: b.cx + strip.left as f64, first: b.first + top, step: b.step })
}

/// Resultado en fracciones del alto de la ventana (x también), independiente del DPI del WebView.
pub fn to_json(skills: Option<Skills>, map: Option<Minimap>, width: i32, height: i32) -> Value {
    let h = height as f64;
    json!({
        "aspect": width as f64 / h,
        "skills": skills.map(|s| json!({ "cx": s.cx / h, "cy": s.cy / h, "step": s.step / h, "size": s.size / h })),
        "minimap": map.map(|m| json!({ "left": m.left / h, "top": m.top / h, "size": m.size / h, "flip": m.flip })),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const W: i32 = 1920;
    const H: i32 = 1080;
    const TOP: i32 = 560;

    fn canvas() -> Vec<u8> {
        let mut px = vec![0u8; (W * (H - TOP) * 4) as usize];
        for (i, p) in px.chunks_mut(4).enumerate() {
            let v = (40 + (i * 7919) % 23) as u8;
            p.copy_from_slice(&[v, v, v, 255]);
        }
        px
    }

    fn rect(px: &mut [u8], x: i32, y: i32, w: i32, h: i32, bgr: [u8; 3]) {
        for yy in y..y + h {
            for xx in x..x + w {
                let i = (((yy - TOP) * W + xx) * 4) as usize;
                px[i..i + 3].copy_from_slice(&bgr);
            }
        }
    }

    fn whole(px: &[u8], top: i32) -> Strip<'_> {
        Strip::of(px, (0, top, W, H - top), W)
    }

    /// Recorta una zona como lo haría la captura parcial de pantalla.
    fn cut(px: &[u8], (x, y, w, h): Zone) -> Vec<u8> {
        (y..y + h).flat_map(|yy| {
            let i = (((yy - TOP) * W + x) * 4) as usize;
            px[i..i + (w * 4) as usize].iter().copied()
        }).collect()
    }

    #[test]
    fn finds_slots_and_minimap_at_several_scales() {
        for (f, size) in [(0.61, 140), (0.69, 290), (0.82, 226), (1.0, 380), (1.07, 460)] {
            let mut px = canvas();
            for i in 0..4 {
                let c = 960.0 - BLOCK_LEFT * f + (i as f64 - 1.5) * SLOT_STEP * f;
                let s = (SLOT_SIZE * f).round() as i32;
                rect(&mut px, (c - s as f64 / 2.0).round() as i32, (1080.0 - BLOCK_BOTTOM * f - s as f64 / 2.0).round() as i32, s, s, [150, 140, 130]);
            }
            let (l, t) = (W - 14 - size, H - 15 - size);
            rect(&mut px, l - 5, t - 5, size + 10, size + 10, [27, 28, 16]);
            rect(&mut px, l, t, size, size, [0, 0, 0]);
            let strip = whole(&px, TOP);
            let s = detect_skills(&strip, H).expect("ranuras");
            assert!((s.step - SLOT_STEP * f).abs() < 1.5, "{s:?}");
            let m = detect_minimap(&strip, H, false).expect("minimapa");
            assert!((m.size - size as f64).abs() <= 1.0 && (m.left - l as f64).abs() <= 1.0, "{m:?} {size}");
            // Capturar solo la zona necesaria da exactamente lo mismo que capturar toda la franja.
            let (sz, mz) = (skills_zone(W, H), minimap_zone(W, H, false));
            assert_eq!(detect_skills(&Strip::of(&cut(&px, sz), sz, W), H), Some(s));
            assert_eq!(detect_minimap(&Strip::of(&cut(&px, mz), mz, W), H, false), Some(m));
        }
    }

    #[test]
    fn rejects_a_screen_without_hud() {
        let px = canvas();
        let strip = whole(&px, TOP);
        assert!(detect_skills(&strip, H).is_none());
        assert!(detect_minimap(&strip, H, false).is_none());
    }

    /// Marcador simulado: fondo liso, hechizos e iconos con detalle y, detrás, un mapa con ruido.
    fn board_screen(w: i32, h: i32, cx: f64, first: f64, p: f64, rows: usize) -> Vec<u8> {
        let noise = |x: i32, y: i32| (((x * 7919 + y * 104_729) ^ (x * y * 31)).rem_euclid(97)) as u8;
        let mut px = vec![0u8; (w * h * 4) as usize];
        let mut put = |x: i32, y: i32, v: u8| {
            let i = ((y * w + x) * 4) as usize;
            px[i..i + 3].copy_from_slice(&[v, v, v]);
        };
        for y in 0..h {
            for x in 0..w {
                put(x, y, 60 + noise(x, y) / 3);
            }
        }
        for y in (first - 0.56 * p) as i32..(first + (rows as f64 - 0.4) * p) as i32 {
            for x in (cx - 6.0 * p) as i32..(cx + 6.0 * p) as i32 {
                put(x, y, 22);
            }
        }
        for i in 0..rows {
            let y = first + i as f64 * p;
            for (x0, x1, y0, y1) in [(0.12, 0.46, -0.35, -0.01), (0.12, 0.46, 0.01, 0.35), (-0.53, -0.1, -0.17, 0.26)] {
                for yy in (y + y0 * p).round() as i32..(y + y1 * p).round() as i32 {
                    for xx in (cx + x0 * p).round() as i32..(cx + x1 * p).round() as i32 {
                        put(xx, yy, 40 + noise(xx / 2, yy / 2) * 2);
                    }
                }
            }
        }
        px
    }

    fn crop(px: &[u8], w: i32, (x, y, zw, zh): Zone) -> Vec<u8> {
        (y..y + zh).flat_map(|yy| px[((yy * w + x) * 4) as usize..((yy * w + x + zw) * 4) as usize].iter().copied()).collect()
    }

    #[test]
    fn finds_scoreboard_rows_at_several_scales() {
        for (w, h, dx, first, p) in [(1920, 1080, 0.0, 330.0, 64.0), (1920, 1080, 6.0, 300.0, 48.0), (2560, 1440, -4.0, 420.0, 88.0), (1920, 1080, 0.0, 250.0, 92.0)] {
            let cx = w as f64 / 2.0 + dx;
            let px = board_screen(w, h, cx, first, p, 5);
            let z = board_zone(w, h);
            let b = detect_board(&Strip::of(&crop(&px, w, z), z, w), h, 5).expect("filas");
            assert!((b.step - p).abs() <= 1.0 && (b.first - first).abs() <= 3.0 && (b.cx - cx).abs() <= 3.0, "{b:?} esperado {cx} {first} {p}");
        }
    }

    #[test]
    fn ignores_a_screen_without_scoreboard() {
        let (w, h) = (1920, 1080);
        let z = board_zone(w, h);
        let map: Vec<u8> = (0..z.2 * z.3).flat_map(|i| { let v = (50 + (i * 7919) % 37) as u8; [v, v, v, 255] }).collect();
        assert_eq!(detect_board(&Strip::of(&map, z, w), h, 5), None, "mapa");
        assert_eq!(detect_board(&Strip::of(&vec![18u8; (z.2 * z.3 * 4) as usize], z, w), h, 5), None, "pantalla lisa");
    }

    /// Comprobación manual con una captura del marcador: BOARD=<BGRA> BOARD_SIZE=<ancho>x<alto> BOARD_ROWS=<filas>.
    #[test]
    #[ignore]
    fn measures_real_scoreboard() {
        let px = std::fs::read(std::env::var("BOARD").unwrap()).unwrap();
        let size = std::env::var("BOARD_SIZE").unwrap();
        let (w, h) = size.split_once('x').map(|(a, b)| (a.parse::<i32>().unwrap(), b.parse::<i32>().unwrap())).unwrap();
        let rows = std::env::var("BOARD_ROWS").unwrap().parse().unwrap();
        let z = board_zone(w, h);
        println!("{:?}", detect_board(&Strip::of(&crop(&px, w, z), z, w), h, rows));
    }

    /// Comprobación manual con una captura real: HUD_STRIP=<archivo BGRA 1920x(1080-703)>.
    #[test]
    #[ignore]
    fn measures_real_capture() {
        let px = std::fs::read(std::env::var("HUD_STRIP").unwrap()).unwrap();
        let strip = whole(&px, 703);
        println!("{:?} {:?}", detect_skills(&strip, H), detect_minimap(&strip, H, false));
    }
}
