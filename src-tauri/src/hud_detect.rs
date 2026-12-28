//! Localiza en pantalla las ranuras Q/W/E/R y el minimapa de LoL a partir de sus bordes.
//! `PersistedSettings.json` da la escala, pero el juego no siempre la guarda al momento y su
//! fórmula exacta no es pública: medir los bordes reales evita que el HUD quede desfasado.

use serde_json::{json, Value};

/// Franja inferior de la ventana de LoL en BGRA. `top` es su desplazamiento vertical.
pub struct Strip<'a> {
    pub px: &'a [u8],
    pub width: i32,
    pub height: i32,
    pub top: i32,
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

impl Strip<'_> {
    fn sum(&self, x: i32, y: i32) -> i32 {
        let i = ((y * self.width + x) * 4) as usize;
        self.px[i] as i32 + self.px[i + 1] as i32 + self.px[i + 2] as i32
    }

    fn is_frame(&self, x: i32, y: i32) -> bool {
        if x < 0 || y < 0 || x >= self.width || y >= self.height {
            return false;
        }
        let i = ((y * self.width + x) * 4) as usize;
        let near = |v: u8, t: i32| (v as i32 - t).abs() <= 4;
        near(self.px[i], 27) && near(self.px[i + 1], 28) && near(self.px[i + 2], 16)
    }

    fn slot_score(&self, step: f64, half: f64, cx: f64, cy: f64) -> f64 {
        let (y0, y1) = ((cy - half).round() as i32, (cy + half).round() as i32);
        let left = (cx - 1.5 * step - half).round() as i32;
        let right = (cx + 1.5 * step + half).round() as i32;
        if left < 2 || right >= self.width - 2 || y0 < 2 || y1 >= self.height - 2 {
            return 0.0;
        }
        let edge_x = |x: i32, y: i32| (self.sum(x, y) - self.sum(x - 1, y)).abs().max((self.sum(x + 1, y) - self.sum(x, y)).abs()).min(120);
        let edge_y = |x: i32, y: i32| (self.sum(x, y) - self.sum(x, y - 1)).abs().max((self.sum(x, y + 1) - self.sum(x, y)).abs()).min(120);
        let mut total = 0.0;
        for i in 0..4 {
            let c = cx + (i as f64 - 1.5) * step;
            let (l, r) = ((c - half).round() as i32, (c + half).round() as i32);
            let (mut s, mut n) = (0, 0);
            for y in ((y0 + 3)..(y1 - 3)).step_by(2) {
                s += edge_x(l, y) + edge_x(r, y);
                n += 2;
            }
            for x in ((l + 3)..(r - 3)).step_by(2) {
                s += edge_y(x, y0) + edge_y(x, y1);
                n += 2;
            }
            total += s as f64 / n.max(1) as f64;
        }
        total / 4.0
    }
}

pub fn detect_skills(strip: &Strip, full_height: i32) -> Option<Skills> {
    let hr = full_height as f64 / 1080.0;
    let mut best = (0.0, 0.0, 0.0, 0.0);
    let mut scored: Vec<(f64, f64)> = Vec::new();
    for i in 0..=48 {
        let f = (0.60 + i as f64 * 0.01) * hr;
        let mut top = 0.0;
        for dx in -8..=8 {
            for dy in -8..=8 {
                let cx = strip.width as f64 / 2.0 - BLOCK_LEFT * f + dx as f64;
                let cy = (full_height - strip.top) as f64 - BLOCK_BOTTOM * f + dy as f64;
                let s = strip.slot_score(SLOT_STEP * f, SLOT_SIZE * f / 2.0, cx, cy);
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
    Some(Skills { cx: best.2, cy: best.3 + strip.top as f64, step: SLOT_STEP * best.1, size: SLOT_SIZE * best.1 })
}

/// El marco del minimapa es una banda lisa de 5 px pegada al mapa por los cuatro lados.
pub fn detect_minimap(strip: &Strip, full_height: i32, flip: bool) -> Option<Minimap> {
    let hr = full_height as f64 / 1080.0;
    let band = (2.0 * hr).round().max(1.0) as i32;
    let bottom = strip.height - (15.0 * hr).round() as i32;
    let near = (14.0 * hr).round() as i32;
    let max = (bottom - 12).min((470.0 * hr) as i32);
    let mut best: Option<(f64, i32)> = None;
    for size in ((130.0 * hr) as i32)..max {
        let top = bottom - size;
        let far = if flip { near + size } else { strip.width - near - size };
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
    let mut edge = if flip { near + size } else { strip.width - near - size };
    let step = if flip { -1 } else { 1 };
    edge -= step * 3;
    let mut guard = 0;
    while strip.is_frame(edge, mid) && guard < 12 {
        edge += step;
        guard += 1;
    }
    let refined = if flip { edge + 1 - near } else { strip.width - near - edge };
    let size = if (refined - size).abs() <= 4 { refined } else { size };
    Some(Minimap {
        left: if flip { near as f64 } else { (strip.width - near - size) as f64 },
        top: (bottom - size + strip.top) as f64,
        size: size as f64,
        flip,
    })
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

    #[test]
    fn finds_slots_and_minimap_at_several_scales() {
        for (f, size) in [(0.69, 290), (0.82, 226), (1.0, 380)] {
            let mut px = canvas();
            for i in 0..4 {
                let c = 960.0 - BLOCK_LEFT * f + (i as f64 - 1.5) * SLOT_STEP * f;
                let s = (SLOT_SIZE * f).round() as i32;
                rect(&mut px, (c - s as f64 / 2.0).round() as i32, (1080.0 - BLOCK_BOTTOM * f - s as f64 / 2.0).round() as i32, s, s, [150, 140, 130]);
            }
            let (l, t) = (W - 14 - size, H - 15 - size);
            rect(&mut px, l - 5, t - 5, size + 10, size + 10, [27, 28, 16]);
            rect(&mut px, l, t, size, size, [0, 0, 0]);
            let strip = Strip { px: &px, width: W, height: H - TOP, top: TOP };
            let s = detect_skills(&strip, H).expect("ranuras");
            assert!((s.step - SLOT_STEP * f).abs() < 1.5, "{s:?}");
            let m = detect_minimap(&strip, H, false).expect("minimapa");
            assert!((m.size - size as f64).abs() <= 1.0 && (m.left - l as f64).abs() <= 1.0, "{m:?} {size}");
        }
    }

    #[test]
    fn rejects_a_screen_without_hud() {
        let px = canvas();
        let strip = Strip { px: &px, width: W, height: H - TOP, top: TOP };
        assert!(detect_skills(&strip, H).is_none());
        assert!(detect_minimap(&strip, H, false).is_none());
    }

    /// Comprobación manual con una captura real: HUD_STRIP=<archivo BGRA 1920x(1080-703)>.
    #[test]
    #[ignore]
    fn measures_real_capture() {
        let px = std::fs::read(std::env::var("HUD_STRIP").unwrap()).unwrap();
        let strip = Strip { px: &px, width: W, height: 377, top: 703 };
        println!("{:?} {:?}", detect_skills(&strip, H), detect_minimap(&strip, H, false));
    }
}
