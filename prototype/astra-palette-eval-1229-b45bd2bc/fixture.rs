impl ImagePalette {
    // Fixture only. Appended by replay.sh in an archive, never linked to the application.
    pub fn astra_fixture(pixels: &[u8], index: usize) -> Self {
        let mut p = Self::COLOURLESS;
        if index % 101 != 0 {
            for (k, r) in pixels.chunks_exact(4).take(5).enumerate() {
                p.slots[k] = Some(PaletteSlot {
                    rgb: [r[0], r[1], r[2]],
                    area: 819,
                    share: 819,
                    weight: 200,
                    kind: SlotKind::Subject,
                    searchable: k != 4 || index % 7 != 0,
                });
            }
        }
        p
    }
}
