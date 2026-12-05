// Reads a game's identity from inside its file, for the compatibility lists and box scans:
//  - DS: the 4-character game code in the cartridge header ("ADAE").
//  - PS2: the disc serial ("SLUS-20946") named in SYSTEM.CNF on an ISO9660 disc image.
//  - Xbox: the title ID ("4D530004") in default.xbe's certificate, on an XDVDFS disc image.
// Everything is read-only and gives up quietly on files it doesn't understand.
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const SECTOR: u64 = 2048;

fn read_at(f: &mut File, offset: u64, len: usize) -> Option<Vec<u8>> {
    f.seek(SeekFrom::Start(offset)).ok()?;
    let mut buf = vec![0; len];
    f.read_exact(&mut buf).ok()?;
    Some(buf)
}
fn u32le(b: &[u8], o: usize) -> Option<u64> {
    b.get(o..o + 4).map(|x| u32::from_le_bytes(x.try_into().unwrap()) as u64)
}
fn u16le(b: &[u8], o: usize) -> Option<u64> {
    b.get(o..o + 2).map(|x| u16::from_le_bytes(x.try_into().unwrap()) as u64)
}

/// A DS cartridge's game code, from its header at 0x0C.
pub fn ds_game_code(path: &Path) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let code = read_at(&mut f, 0x0C, 4)?;
    code.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()).then(|| String::from_utf8_lossy(&code).into_owned())
}

/// A PS2 disc image's serial, from the BOOT2 line of SYSTEM.CNF in the disc's root folder.
pub fn ps2_serial(path: &Path) -> Option<String> {
    let mut f = File::open(path).ok()?;
    let pvd = read_at(&mut f, 16 * SECTOR, SECTOR as usize)?;
    if pvd.get(1..6) != Some(b"CD001") {
        return None;
    }
    let (root, root_len) = (u32le(&pvd, 156 + 2)?, u32le(&pvd, 156 + 10)?);
    let dir = read_at(&mut f, root * SECTOR, root_len.min(64 * 1024) as usize)?;
    let mut i = 0;
    while i + 33 < dir.len() {
        let len = dir[i] as usize;
        if len == 0 {
            i = (i / SECTOR as usize + 1) * SECTOR as usize; // records never cross a sector: skip to the next one
            continue;
        }
        let name_len = dir[i + 32] as usize;
        let name = String::from_utf8_lossy(dir.get(i + 33..i + 33 + name_len)?).to_uppercase();
        if name.starts_with("SYSTEM.CNF") {
            let (start, size) = (u32le(&dir, i + 2)?, u32le(&dir, i + 10)?);
            let text = String::from_utf8_lossy(&read_at(&mut f, start * SECTOR, size.min(4096) as usize)?).into_owned();
            // The program may sit in a folder (cdrom0:\BIN\SLUS_...) or follow a doubled backslash
            crate::text::re!(BOOT2, r"(?i)BOOT2\s*=\s*cdrom0:[\\/]*(?:[^\\/;\r\n]*[\\/]+)*([A-Z]{4})_(\d{3})\.(\d{2})");
            let c = BOOT2.captures(&text)?;
            return Some(format!("{}-{}{}", c[1].to_uppercase(), &c[2], &c[3]));
        }
        i += len;
    }
    None
}

/// An Xbox disc image's title ID, from default.xbe's certificate. Works for plain XISO images and full
/// Redump images (whose game partition starts further in).
pub fn xbox_title_id(path: &Path) -> Option<String> {
    let mut f = File::open(path).ok()?;
    for base in [0u64, 0x1830_0000, 0x0FD9_0000, 0x0208_0000] {
        let Some(head) = read_at(&mut f, base + 32 * SECTOR, 0x20) else { continue };
        if head.get(..20) != Some(b"MICROSOFT*XBOX*MEDIA") {
            continue;
        }
        let (root, size) = (u32le(&head, 20)?, u32le(&head, 24)?);
        let table = read_at(&mut f, base.checked_add(root.checked_mul(SECTOR)?)?, size.min(256 * 1024) as usize)?;
        let (start, _) = find_in_tree(&table, "default.xbe")?;
        let at = base.checked_add(start.checked_mul(SECTOR)?)?;
        let xbe = read_at(&mut f, at, 0x1000)?;
        if xbe.get(..4) != Some(b"XBEH") {
            return None;
        }
        let (image_base, cert_addr) = (u32le(&xbe, 0x104)?, u32le(&xbe, 0x118)?);
        let cert = cert_addr.checked_sub(image_base)? as usize;
        let cert = match xbe.get(cert..cert.saturating_add(12)) { Some(c) => c.to_vec(), None => read_at(&mut f, at.checked_add(cert as u64)?, 12)? };
        return u32le(&cert, 8).map(|id| format!("{id:08X}"));
    }
    None
}

/// A file in an XDVDFS directory table, which is a binary tree of entries (offsets in 4-byte units).
fn find_in_tree(table: &[u8], wanted: &str) -> Option<(u64, u64)> {
    let mut stack = vec![0usize];
    let mut seen = 0;
    while let Some(at) = stack.pop() {
        seen += 1;
        if seen > 4096 || at + 14 > table.len() {
            continue;
        }
        let (left, right) = (u16le(table, at)? as usize, u16le(table, at + 2)? as usize);
        if left == 0xFFFF && right == 0xFFFF {
            continue;
        }
        let (start, size, name_len) = (u32le(table, at + 4)?, u32le(table, at + 8)?, table[at + 13] as usize);
        let name = String::from_utf8_lossy(table.get(at + 14..at + 14 + name_len)?).into_owned();
        if name.eq_ignore_ascii_case(wanted) {
            return Some((start, size));
        }
        for next in [left, right] {
            if next != 0 && next != 0xFFFF {
                stack.push(next * 4);
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("arcade-disc-{}-{name}", std::process::id()));
        std::fs::write(&p, bytes).unwrap();
        p
    }

    #[test]
    fn ds_code() {
        let mut rom = vec![0u8; 0x200];
        rom[..12].copy_from_slice(b"POKEMON DIAM");
        rom[0x0C..0x10].copy_from_slice(b"ADAE");
        let p = temp("a.nds", &rom);
        assert_eq!(ds_game_code(&p).as_deref(), Some("ADAE"));
        let _ = std::fs::remove_file(p);
    }

    #[test]
    fn ps2_disc() {
        // sector 16: the volume descriptor pointing at a root folder in sector 20 that lists SYSTEM.CNF in sector 21
        let mut iso = vec![0u8; 22 * 2048];
        let pvd = 16 * 2048;
        iso[pvd] = 1;
        iso[pvd + 1..pvd + 6].copy_from_slice(b"CD001");
        iso[pvd + 158..pvd + 162].copy_from_slice(&20u32.to_le_bytes());
        iso[pvd + 166..pvd + 170].copy_from_slice(&2048u32.to_le_bytes());
        let rec = 20 * 2048;
        let name = b"SYSTEM.CNF;1";
        iso[rec] = (33 + name.len()) as u8;
        iso[rec + 2..rec + 6].copy_from_slice(&21u32.to_le_bytes());
        let cnf = b"BOOT2 = cdrom0:\\SLUS_209.46;1\r\nVER = 1.00\r\n";
        iso[rec + 10..rec + 14].copy_from_slice(&(cnf.len() as u32).to_le_bytes());
        iso[rec + 32] = name.len() as u8;
        iso[rec + 33..rec + 33 + name.len()].copy_from_slice(name);
        iso[21 * 2048..21 * 2048 + cnf.len()].copy_from_slice(cnf);
        let p = temp("ps2.iso", &iso);
        assert_eq!(ps2_serial(&p).as_deref(), Some("SLUS-20946"));
        let _ = std::fs::remove_file(p);
    }

    #[test]
    fn xbox_disc() {
        // XISO: header in sector 32, a directory table in sector 33 with default.xbe in sector 34
        let mut iso = vec![0u8; 36 * 2048];
        let h = 32 * 2048;
        iso[h..h + 20].copy_from_slice(b"MICROSOFT*XBOX*MEDIA");
        iso[h + 20..h + 24].copy_from_slice(&33u32.to_le_bytes());
        iso[h + 24..h + 28].copy_from_slice(&2048u32.to_le_bytes());
        let t = 33 * 2048;
        iso[t + 4..t + 8].copy_from_slice(&34u32.to_le_bytes());
        iso[t + 8..t + 12].copy_from_slice(&4096u32.to_le_bytes());
        iso[t + 13] = 11;
        iso[t + 14..t + 25].copy_from_slice(b"default.xbe");
        let x = 34 * 2048;
        iso[x..x + 4].copy_from_slice(b"XBEH");
        iso[x + 0x104..x + 0x108].copy_from_slice(&0x10000u32.to_le_bytes());
        iso[x + 0x118..x + 0x11C].copy_from_slice(&(0x10000u32 + 0x400).to_le_bytes());
        iso[x + 0x408..x + 0x40C].copy_from_slice(&0x4D53_0004u32.to_le_bytes());
        let p = temp("xbox.iso", &iso);
        assert_eq!(xbox_title_id(&p).as_deref(), Some("4D530004"));
        let _ = std::fs::remove_file(p);
    }
}
