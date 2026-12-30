use fidelity::render::ColourSample;
use std::io::{Read, Write};
use std::time::Instant;
type Rgba<T> = [T; 4];
struct Plane {
    w: u32,
    data: Vec<Rgba<f32>>,
}
impl Plane {
    fn pixels(&self) -> std::slice::Iter<'_, Rgba<f32>> {
        self.data.iter()
    }
    fn width(&self) -> u32 {
        self.w
    }
    fn height(&self) -> u32 {
        self.data.len() as u32 / self.w
    }
}

// Aligned, opaque, integer-ratio test inputs only. Float summation order may differ from FIR.
fn sample(bytes: &[u8], w: usize, h: usize, step: usize) -> ColourSample {
    let lut: [f32; 256] = std::array::from_fn(|i| fidelity::profiles::srgb_eotf(i as f32 / 255.0));
    let pixel = |x: usize, y: usize| {
        let i = (y * w + x) * 3;
        [
            lut[bytes[i] as usize],
            lut[bytes[i + 1] as usize],
            lut[bytes[i + 2] as usize],
            1.0,
        ]
    };
    let plane = || Plane {
        w: (w / step) as u32,
        data: Vec::with_capacity(w * h / step / step),
    };
    let (mut average, mut points) = (plane(), plane());
    for y in 0..h / step {
        for x in 0..w / step {
            let mut sum = [0.0; 4];
            for v in y * step..(y + 1) * step {
                for u in x * step..(x + 1) * step {
                    let p = pixel(u, v);
                    for i in 0..3 {
                        sum[i] += p[i];
                    }
                }
            }
            for s in &mut sum[..3] {
                *s /= (step * step) as f32;
            }
            sum[3] = 1.0;
            let k = average.data.len() as f64;
            let at = |x: usize, r: f64| ((x as f64 + (k * r).fract()) * step as f64) as usize;
            points
                .data
                .push(pixel(at(x, 0.7548776662466928), at(y, 0.5698402909980533)));
            average.data.push(sum);
        }
    }
    ColourSample { average, points }
}

fn main() {
    let mut stdin = std::io::stdin().lock();
    let mut stdout = std::io::stdout().lock();
    if let Some(name) = std::env::args().nth(1) {
        let mut data = Vec::new();
        stdin.read_to_end(&mut data).unwrap();
        let pairs = data
            .chunks_exact(96)
            .map(|p| {
                (
                    ImagePalette::decode(&p[..48]).unwrap(),
                    ImagePalette::decode(&p[48..]).unwrap(),
                )
            })
            .collect::<Vec<_>>();
        drop(stdout);
        contrast(&name, &pairs);
        return;
    }
    let mut head = [0; 16];
    while stdin.read_exact(&mut head).is_ok() {
        let [w, h, step, fast] = std::array::from_fn(|i| {
            u32::from_le_bytes(head[i * 4..i * 4 + 4].try_into().unwrap()) as usize
        });
        let mut bytes = vec![0; w * h * 3];
        stdin.read_exact(&mut bytes).unwrap();
        let now = Instant::now();
        let pair = sample(&bytes, w, h, step);
        let shrink = now.elapsed().as_nanos() as u64;
        let now = Instant::now();
        let card = if fast == 0 {
            extract::extract(&pair)
        } else {
            fast::extract(&pair)
        };
        let kernel = now.elapsed().as_nanos() as u64;
        stdout.write_all(&card.encode()).unwrap();
        stdout.write_all(&shrink.to_le_bytes()).unwrap();
        stdout.write_all(&kernel.to_le_bytes()).unwrap();
        stdout.flush().unwrap();
    }
}
