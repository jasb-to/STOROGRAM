use std::{fs, path::Path};

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for byte in bytes {
        crc ^= *byte as u32;
        for _ in 0..8 {
            crc = if crc & 1 == 1 { (crc >> 1) ^ 0xedb8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

fn chunk(output: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    output.extend_from_slice(&(data.len() as u32).to_be_bytes());
    output.extend_from_slice(kind);
    output.extend_from_slice(data);
    let mut checksum = Vec::with_capacity(4 + data.len());
    checksum.extend_from_slice(kind);
    checksum.extend_from_slice(data);
    output.extend_from_slice(&crc32(&checksum).to_be_bytes());
}

fn fallback_png() -> Vec<u8> {
    const W: usize = 512;
    const H: usize = 512;
    let mut raw = Vec::with_capacity(H * (1 + W * 4));
    for y in 0..H {
        raw.push(0); // PNG filter: None
        for x in 0..W {
            let mut color = [248u8, 247, 243, 255];
            // Rounded, pale-green photo frame.
            let in_back = (112..386).contains(&x) && (126..354).contains(&y);
            let in_front = (92..366).contains(&x) && (158..386).contains(&y);
            if in_back { color = [219, 229, 218, 255]; }
            if in_front { color = [255, 255, 255, 255]; }
            let back_border = in_back && (x < 124 || x >= 374 || y < 138 || y >= 342);
            let front_border = in_front && (x < 106 || x >= 352 || y < 172 || y >= 372);
            if back_border || front_border { color = [93, 126, 99, 255]; }
            // Little sun and a simple green mountain silhouette.
            let dx = x as i32 - 310;
            let dy = y as i32 - 219;
            if dx * dx + dy * dy <= 24 * 24 { color = [236, 190, 117, 255]; }
            if in_front && y >= 264 && y <= 370 {
                let mountain = (x as i32 >= 112 + (346 - y as i32).abs())
                    || (x as i32 >= 194 - (y as i32 - 264).abs())
                    || (x as i32 >= 246 + (316 - y as i32).abs());
                if mountain { color = [143, 177, 143, 255]; }
            }
            raw.extend_from_slice(&color);
        }
    }

    // A zlib stream containing uncompressed DEFLATE blocks.
    let mut zlib = vec![0x78, 0x01];
    let mut offset = 0;
    while offset < raw.len() {
        let count = (raw.len() - offset).min(65_535);
        let final_block = offset + count == raw.len();
        zlib.push(if final_block { 1 } else { 0 });
        let len = count as u16;
        zlib.extend_from_slice(&len.to_le_bytes());
        zlib.extend_from_slice(&(!len).to_le_bytes());
        zlib.extend_from_slice(&raw[offset..offset + count]);
        offset += count;
    }
    let mut a = 1u32;
    let mut b = 0u32;
    for byte in &raw {
        a = (a + *byte as u32) % 65_521;
        b = (b + a) % 65_521;
    }
    zlib.extend_from_slice(&((b << 16) | a).to_be_bytes());

    let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&(W as u32).to_be_bytes());
    ihdr.extend_from_slice(&(H as u32).to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]); // 8-bit RGBA
    chunk(&mut png, b"IHDR", &ihdr);
    chunk(&mut png, b"IDAT", &zlib);
    chunk(&mut png, b"IEND", &[]);
    png
}

fn main() {
    let icon_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("icons");
    let icon_path = icon_dir.join("icon.png");
    if !icon_path.exists() {
        fs::create_dir_all(&icon_dir).expect("Could not create Tauri icon directory");
        fs::write(&icon_path, fallback_png()).expect("Could not create fallback STOROGRAM icon");
    }
    tauri_build::build();
}
