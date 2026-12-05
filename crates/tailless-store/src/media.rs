// Local media pipeline: imports files into `<content_dir>/media/`, deduplicates by SHA-256, and probes image dimensions from headers.
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::{slugify, StoreError};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ImportedMedia {
    pub asset_id: String,
    pub src: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub kind: String,
    pub path: PathBuf,
}

const VIDEO_EXTS: &[&str] = &["mp4", "webm", "mov", "m4v", "ogv"];
const AUDIO_EXTS: &[&str] = &["mp3", "wav", "ogg", "m4a", "flac"];

pub fn media_kind(ext: &str) -> &'static str {
    let lower = ext.to_ascii_lowercase();
    if VIDEO_EXTS.contains(&lower.as_str()) {
        "video"
    } else if AUDIO_EXTS.contains(&lower.as_str()) {
        "audio"
    } else {
        "image"
    }
}

pub fn import_media_file(content_dir: &Path, source_path: &Path) -> Result<ImportedMedia, StoreError> {
    let bytes = fs::read(source_path).map_err(|source| StoreError::Io { path: source_path.to_path_buf(), source })?;
    let name = source_path.file_name().and_then(|s| s.to_str()).unwrap_or("upload.bin");
    import_media_bytes(content_dir, name, &bytes)
}

pub fn import_media_bytes(content_dir: &Path, original_name: &str, bytes: &[u8]) -> Result<ImportedMedia, StoreError> {
    let media_dir = content_dir.join("media");
    fs::create_dir_all(&media_dir).map_err(|source| StoreError::Io { path: media_dir.clone(), source })?;

    let path_name = Path::new(original_name);
    let stem_raw = path_name.file_stem().and_then(|s| s.to_str()).unwrap_or("media");
    let stem = {
        let s = slugify(stem_raw);
        if s.is_empty() { "media".to_string() } else { s }
    };
    let ext = path_name
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| sniff_extension(bytes).to_string());

    let digest = Sha256::digest(bytes);
    let short_hash: String = digest[..4].iter().map(|b| format!("{b:02x}")).collect();
    let filename = format!("{stem}-{short_hash}.{ext}");
    let target = media_dir.join(&filename);

    if !target.exists() {
        let tmp = media_dir.join(format!(".{filename}.{}.tmp", std::process::id()));
        let io = |source| StoreError::Io { path: target.clone(), source };
        let mut file = fs::File::create(&tmp).map_err(io)?;
        file.write_all(bytes).map_err(io)?;
        file.sync_all().map_err(io)?;
        fs::rename(&tmp, &target).map_err(io)?;
    }

    let dims = probe_dimensions(&ext, bytes);
    let kind = media_kind(&ext).to_string();
    Ok(ImportedMedia {
        asset_id: format!("asset-{stem}-{short_hash}"),
        src: format!("media/{filename}"),
        width: dims.map(|(w, _)| w),
        height: dims.map(|(_, h)| h),
        kind,
        path: target,
    })
}

// Resolves a relative `media/...` path safely inside `content_dir`, rejecting traversal outside it.
pub fn resolve_media_path(content_dir: &Path, src: &str) -> Option<PathBuf> {
    let rel = Path::new(src);
    if rel.is_absolute() {
        return None;
    }
    let mut clean = PathBuf::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            _ => return None,
        }
    }
    if clean.as_os_str().is_empty() {
        return None;
    }
    let candidate = content_dir.join(&clean);
    candidate.exists().then_some(candidate)
}

fn sniff_extension(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "png"
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        "jpg"
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        "gif"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "webp"
    } else {
        "bin"
    }
}

pub fn probe_dimensions(ext: &str, bytes: &[u8]) -> Option<(u32, u32)> {
    match ext.to_ascii_lowercase().as_str() {
        "png" => probe_png(bytes),
        "gif" => probe_gif(bytes),
        "jpg" | "jpeg" => probe_jpeg(bytes),
        "webp" => probe_webp(bytes),
        _ => None,
    }
}

fn probe_png(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 24 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return None;
    }
    let w = u32::from_be_bytes(bytes[16..20].try_into().ok()?);
    let h = u32::from_be_bytes(bytes[20..24].try_into().ok()?);
    (w > 0 && h > 0).then_some((w, h))
}

fn probe_gif(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 10 || (!bytes.starts_with(b"GIF87a") && !bytes.starts_with(b"GIF89a")) {
        return None;
    }
    let w = u16::from_le_bytes(bytes[6..8].try_into().ok()?) as u32;
    let h = u16::from_le_bytes(bytes[8..10].try_into().ok()?) as u32;
    (w > 0 && h > 0).then_some((w, h))
}

fn probe_jpeg(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }
    let mut i = 2;
    while i + 3 < bytes.len() {
        if bytes[i] != 0xFF {
            i += 1;
            continue;
        }
        while i < bytes.len() && bytes[i] == 0xFF {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let marker = bytes[i];
        i += 1;
        if marker == 0xD9 || marker == 0xDA {
            break;
        }
        if marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue;
        }
        if i + 1 >= bytes.len() {
            break;
        }
        let len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
        if len < 2 || i + len > bytes.len() {
            break;
        }
        let is_sof = matches!(
            marker,
            0xC0 | 0xC1 | 0xC2 | 0xC3 | 0xC5 | 0xC6 | 0xC7 | 0xC9 | 0xCA | 0xCB | 0xCD | 0xCE | 0xCF
        );
        if is_sof && len >= 7 {
            let h = u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]) as u32;
            let w = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
            return (w > 0 && h > 0).then_some((w, h));
        }
        i += len;
    }
    None
}

fn probe_webp(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 30 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WEBP" {
        return None;
    }
    let chunk = &bytes[12..16];
    match chunk {
        b"VP8 " if bytes.len() >= 30 => {
            let w = (u16::from_le_bytes([bytes[26], bytes[27]]) & 0x3FFF) as u32;
            let h = (u16::from_le_bytes([bytes[28], bytes[29]]) & 0x3FFF) as u32;
            (w > 0 && h > 0).then_some((w, h))
        }
        b"VP8L" if bytes.len() >= 25 => {
            let bits = u32::from_le_bytes([bytes[21], bytes[22], bytes[23], bytes[24]]);
            let w = (bits & 0x3FFF) + 1;
            let h = ((bits >> 14) & 0x3FFF) + 1;
            Some((w, h))
        }
        b"VP8X" if bytes.len() >= 30 => {
            let w = (u32::from_le_bytes([bytes[24], bytes[25], bytes[26], 0])) + 1;
            let h = (u32::from_le_bytes([bytes[27], bytes[28], bytes[29], 0])) + 1;
            Some((w, h))
        }
        _ => None,
    }
}
