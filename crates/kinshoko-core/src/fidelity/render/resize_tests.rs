use super::*;

#[test]
fn reused_f32_output_matches_a_fresh_owned_destination_bit_for_bit() {
    for (width, height, target) in [(43, 29, 17), (29, 63, 11), (67, 19, 31)] {
        let image = Rgba32FImage::from_fn(width, height, |x, y| {
            image::Rgba([
                x as f32 / 67.0,
                y as f32 / 63.0,
                0.35,
                ((x + y) % 5) as f32 / 4.0,
            ])
        });
        let height_out = (height as f64 * target as f64 / width as f64).round() as u32;
        let src = fr::images::ImageRef::new(
            width,
            height,
            bytemuck::cast_slice(image.as_raw()),
            fr::PixelType::F32x4,
        )
        .unwrap();
        let mut expected = fr::images::Image::new(target, height_out, fr::PixelType::F32x4);
        Resizer::new()
            .resize(
                &src,
                &mut expected,
                &ResizeOptions::new()
                    .resize_alg(ResizeAlg::Convolution(fr::FilterType::Lanczos3)),
            )
            .unwrap();
        with_resized(&image, target, |w, h, pixels| {
            assert_eq!((w, h), (target, height_out));
            assert_eq!(bytemuck::cast_slice::<f32, u8>(pixels), expected.buffer());
            Ok(())
        })
        .unwrap();
    }
}
