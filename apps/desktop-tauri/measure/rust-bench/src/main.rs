// #172 4단계: Node core 와 같은 일을 Rust 로 했을 때 걸리는 시간(중앙값 ms).
// 같은 입력: Flip3 캡처 screen.png(1080×2640), 뷰 계층 hier.xml
use image::{codecs::jpeg::JpegEncoder, imageops::FilterType, ImageReader};
use quick_xml::{events::Event, Reader};
use std::{io::Cursor, time::Instant};

fn med(mut v: Vec<f64>) -> f64 { v.sort_by(|a, b| a.partial_cmp(b).unwrap()); v[v.len() / 2] }
fn time<T>(f: impl FnOnce() -> T) -> (f64, T) { let t = Instant::now(); let r = f(); (t.elapsed().as_secs_f64() * 1000.0, r) }

fn main() {
    let dir = std::env::args().nth(1).expect("입력 폴더");
    let png = std::fs::read(format!("{dir}/screen.png")).unwrap();
    let xml = std::fs::read_to_string(format!("{dir}/hier.xml")).unwrap();
    let n = 15;
    let (mut dec, mut jpg, mut diff, mut px) = (vec![], vec![], vec![], vec![]);
    for _ in 0..n {
        let (t, img) = time(|| ImageReader::new(Cursor::new(&png)).with_guessed_format().unwrap().decode().unwrap().to_rgba8());
        dec.push(t);
        // core 의 downscaleToJpeg 와 같은 일: 긴 변 900 으로 줄여 품질 70 JPEG
        let (t, _) = time(|| {
            let img = ImageReader::new(Cursor::new(&png)).with_guessed_format().unwrap().decode().unwrap();
            let (w, h) = (img.width(), img.height());
            let s = 900.0 / w.max(h) as f64;
            let small = img.resize_exact((w as f64 * s) as u32, (h as f64 * s) as u32, FilterType::Triangle).to_rgb8();
            let mut out = Vec::new();
            JpegEncoder::new_with_quality(&mut out, 70).encode_image(&small).unwrap();
            out.len()
        });
        jpg.push(t);
        // core 의 diffImages 와 같은 일: 두 PNG 를 풀고 픽셀마다 채널 차가 허용치(16)보다 크면 다른 픽셀로 센다
        let (t, _) = time(|| {
            let a = ImageReader::new(Cursor::new(&png)).with_guessed_format().unwrap().decode().unwrap().to_rgba8();
            let b = ImageReader::new(Cursor::new(&png)).with_guessed_format().unwrap().decode().unwrap().to_rgba8();
            // 다른 픽셀 세기 + 지금 화면을 흐리게 깐 비교 그림(빨간 점)을 만들어 PNG 로 굽는다 — core 와 같은 일
            let (w, h) = a.dimensions();
            let mut out = image::RgbaImage::new(w, h);
            let mut n = 0usize;
            for ((p, q), o) in a.as_raw().chunks_exact(4).zip(b.as_raw().chunks_exact(4)).zip(out.as_mut().chunks_exact_mut(4)) {
                let lum = 0.299 * q[0] as f32 + 0.587 * q[1] as f32 + 0.114 * q[2] as f32;
                let f = (255.0 - (255.0 - lum) * 0.35) as u8;
                let d = p[0].abs_diff(q[0]).max(p[1].abs_diff(q[1])).max(p[2].abs_diff(q[2]));
                if d > 16 { n += 1; o.copy_from_slice(&[220, 38, 38, 255]); } else { o.copy_from_slice(&[f, f, f, 255]); }
            }
            let mut png = Vec::new();
            out.write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
            n + png.len()
        });
        diff.push(t);
        let (t, _) = time(|| {
            let mut r = Reader::from_str(&xml);
            let (mut nodes, mut buf) = (0usize, Vec::new());
            loop {
                match r.read_event_into(&mut buf).unwrap() {
                    Event::Start(e) | Event::Empty(e) => { nodes += e.attributes().count().min(1); }
                    Event::Eof => break,
                    _ => {}
                }
                buf.clear();
            }
            nodes
        });
        px.push(t);
        drop(img);
    }
    println!("{{\"PNG 풀기\":{:.2},\"PNG→JPEG 축소\":{:.2},\"스크린샷 비교\":{:.2},\"XML 파싱\":{:.3}}}", med(dec), med(jpg), med(diff), med(px));
}
