//! Small fixed-font reader for the arithmetic shown in the login window.
//! Input is a foreground mask of the currently displayed 72×10 bitmap.
use serde_json::{Value, json};

const WIDTH: usize = 72;
const HEIGHT: usize = 10;
type Glyph = [u8; HEIGHT];

// Rows of a six-column printed digit, MSB on the left.
const DIGITS: [Glyph; 10] = [
    [30, 33, 33, 33, 33, 33, 33, 33, 33, 30],
    [8, 56, 8, 8, 8, 8, 8, 8, 8, 62],
    [30, 33, 33, 1, 2, 4, 8, 16, 33, 63],
    [30, 33, 33, 2, 12, 2, 1, 33, 33, 30],
    [4, 4, 12, 20, 36, 36, 63, 4, 4, 15],
    [63, 32, 32, 46, 49, 1, 1, 33, 33, 30],
    [14, 17, 32, 32, 46, 49, 33, 33, 33, 30],
    [63, 34, 34, 4, 4, 8, 8, 8, 8, 8],
    [30, 33, 33, 33, 30, 18, 33, 33, 33, 30],
    [30, 33, 33, 33, 35, 29, 1, 1, 34, 28],
];
fn glyph(bits: &[u8], left: usize) -> Glyph {
    std::array::from_fn(|y| {
        bits[y * WIDTH + left..y * WIDTH + left + 6]
            .iter()
            .fold(0, |row, b| (row << 1) | u8::from(*b == b'1'))
    })
}
fn digit(ink: Glyph) -> Option<usize> {
    // A speck can add a foreground pixel, but will rarely erase a stroke.
    let mut scores: Vec<_> = DIGITS
        .iter()
        .enumerate()
        .map(|(n, template)| {
            let distance: u32 = template
                .iter()
                .zip(ink)
                .map(|(&t, p)| 2 * (t & !p).count_ones() + (p & !t).count_ones())
                .sum();
            (distance, n)
        })
        .collect();
    scores.sort_unstable();
    let (distance, n) = scores[0];
    (distance <= 14 && scores[1].0 >= distance + 3).then_some(n)
}
pub fn expression(mask: &str) -> Option<Value> {
    let bits = mask.as_bytes();
    if bits.len() != WIDTH * HEIGHT || !bits.iter().all(|&b| b == b'0' || b == b'1') {
        return None;
    }
    let on = |x: usize, y: usize| bits[WIDTH * y + x] == b'1';
    let line = |x: usize, y: usize| (x..x + 7).filter(|&i| on(i, y)).count() >= 6;
    if !line(51, 3) || !line(51, 6) || !line(21, 4) || (1..9).filter(|&j| on(24, j)).count() < 6 {
        return None;
    }
    let pair = |x: usize| -> Option<usize> {
        Some(10 * digit(glyph(bits, x + 2))? + digit(glyph(bits, x + 12))?)
    };
    let (a, b) = (pair(0)?, pair(30)?);
    Some(json!({"answer":(a+b).to_string(),"label":format!("{a} + {b}")}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_complete_arithmetic_only() {
        assert!(expression("").is_none());
        assert!(expression(&"0".repeat(720)).is_none());
        assert!(expression(&"1".repeat(720)).is_none());
        for n in 0..10 {
            let mut img = [b'0'; WIDTH * HEIGHT];
            for (x, d) in [(2, n), (12, 8), (32, 1), (42, 7)] {
                for (y, row) in DIGITS[d].iter().enumerate() {
                    for col in 0..6 {
                        if row & (32 >> col) != 0 {
                            img[y * WIDTH + x + col] = b'1'
                        }
                    }
                }
            }
            for y in 1..9 {
                img[y * WIDTH + 24] = b'1'
            }
            for (x, y) in [(21, 4), (51, 3), (51, 6)] {
                img[y * WIDTH + x..y * WIDTH + x + 7].fill(b'1')
            }
            for j in [0, 29, 146, 453, 520, 609, 642, 716] {
                img[j] = b'1'
            }
            let value = expression(std::str::from_utf8(&img).unwrap()).unwrap();
            assert_eq!(value["answer"], (10 * n + 8 + 17).to_string());
            img[WIDTH * 4 + 20..WIDTH * 4 + 28].fill(b'0');
            assert!(expression(std::str::from_utf8(&img).unwrap()).is_none());
        }
    }
}
