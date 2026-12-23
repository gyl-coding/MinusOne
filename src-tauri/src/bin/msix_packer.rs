use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, ImageFormat, Rgba, RgbaImage};
use std::ffi::c_void;
use std::fs;
use std::mem::ManuallyDrop;
use std::path::{Path, PathBuf};
use windows::core::{Interface, HRESULT, PCWSTR, PWSTR};
use windows::Win32::Foundation::BOOL;
use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_NORMAL;
use windows::Win32::Storage::Packaging::Appx::{
    AppxFactory, IAppxFactory, APPX_COMPRESSION_OPTION_NONE, APPX_COMPRESSION_OPTION_NORMAL,
    APPX_PACKAGE_SETTINGS,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IUri, CLSCTX_INPROC_SERVER,
    COINIT_MULTITHREADED,
};
use windows::Win32::UI::Shell::SHCreateStreamOnFileEx;

#[link(name = "urlmon")]
extern "system" {
    fn CreateUri(
        pwz_uri: PCWSTR,
        dw_flags: u32,
        dw_reserved: usize,
        pp_uri: *mut *mut c_void,
    ) -> HRESULT;
}

const STGM_READ: u32 = 0x0000_0000;
const STGM_READWRITE: u32 = 0x0000_0002;
const STGM_SHARE_EXCLUSIVE: u32 = 0x0000_0010;
const STGM_SHARE_DENY_WRITE: u32 = 0x0000_0020;
const STGM_CREATE: u32 = 0x0000_1000;

fn main() {
    if let Err(e) = run() {
        eprintln!("msix-packer error: {e}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() {
        return Err(
            "usage:\n  msix-packer assets --ico <path> --docs-assets <dir> --msix-assets-out <dir> --store-assets-out <dir>\n  msix-packer pack --stage <dir> --manifest <path> --out <path>"
                .to_string(),
        );
    }

    match args[0].as_str() {
        "assets" => cmd_assets(&args[1..]),
        "pack" => cmd_pack(&args[1..]),
        other => Err(format!("unknown subcommand: {other}")),
    }
}

fn parse_arg(args: &[String], flag: &str) -> Result<PathBuf, String> {
    for i in 0..args.len() {
        if args[i] == flag && i + 1 < args.len() {
            return Ok(PathBuf::from(&args[i + 1]));
        }
    }
    Err(format!("missing required argument: {flag}"))
}

fn decode_largest_ico_frame(ico_bytes: &[u8]) -> Result<DynamicImage, String> {
    if ico_bytes.len() < 6 {
        return Err("ICO file is too small".to_string());
    }
    let count = u16::from_le_bytes([ico_bytes[4], ico_bytes[5]]) as usize;
    let mut best: Option<(u32, usize, usize)> = None;
    for i in 0..count {
        let entry = 6 + i * 16;
        if entry + 16 > ico_bytes.len() {
            break;
        }
        let w = if ico_bytes[entry] == 0 {
            256u32
        } else {
            ico_bytes[entry] as u32
        };
        let h = if ico_bytes[entry + 1] == 0 {
            256u32
        } else {
            ico_bytes[entry + 1] as u32
        };
        let size = u32::from_le_bytes([
            ico_bytes[entry + 8],
            ico_bytes[entry + 9],
            ico_bytes[entry + 10],
            ico_bytes[entry + 11],
        ]) as usize;
        let offset = u32::from_le_bytes([
            ico_bytes[entry + 12],
            ico_bytes[entry + 13],
            ico_bytes[entry + 14],
            ico_bytes[entry + 15],
        ]) as usize;
        if offset + size <= ico_bytes.len() {
            let area = w * h;
            if best.map_or(true, |(best_area, _, _)| area > best_area) {
                best = Some((area, offset, size));
            }
        }
    }

    if let Some((_, offset, size)) = best {
        let slice = &ico_bytes[offset..offset + size];
        if slice.len() >= 8 && &slice[..8] == b"\x89PNG\r\n\x1a\n" {
            return image::load_from_memory_with_format(slice, ImageFormat::Png)
                .map_err(|e| format!("failed to decode embedded PNG frame from ICO: {e}"));
        }
    }

    image::load_from_memory(ico_bytes).map_err(|e| format!("failed to decode ICO: {e}"))
}

fn cmd_assets(args: &[String]) -> Result<(), String> {
    let ico_path = parse_arg(args, "--ico")?;
    let docs_assets = parse_arg(args, "--docs-assets")?;
    let msix_assets_out = parse_arg(args, "--msix-assets-out")?;
    let store_assets_out = parse_arg(args, "--store-assets-out")?;

    fs::create_dir_all(&msix_assets_out)
        .map_err(|e| format!("failed to create {}: {e}", msix_assets_out.display()))?;
    fs::create_dir_all(&store_assets_out)
        .map_err(|e| format!("failed to create {}: {e}", store_assets_out.display()))?;

    let ico_bytes =
        fs::read(&ico_path).map_err(|e| format!("failed to read {}: {e}", ico_path.display()))?;
    let base_icon = decode_largest_ico_frame(&ico_bytes)?;

    let icon_targets: [(&Path, &str, u32); 4] = [
        (&msix_assets_out, "StoreLogo.png", 50),
        (&msix_assets_out, "Square150x150Logo.png", 150),
        (&msix_assets_out, "Square44x44Logo.png", 44),
        (&store_assets_out, "StoreLogo-300x300.png", 300),
    ];

    for (dir, name, dim) in icon_targets {
        let resized = base_icon.resize_exact(dim, dim, FilterType::Lanczos3);
        let out_path = dir.join(name);
        resized
            .save_with_format(&out_path, ImageFormat::Png)
            .map_err(|e| format!("failed to save {}: {e}", out_path.display()))?;
        println!("    + Asset: {} ({}x{})", out_path.display(), dim, dim);
    }

    // Export 1920x1080 PNG screenshots for Microsoft Partner Center Store listings
    let shots = [
        ("hero.webp", "Screenshot-1-Hero-1920x1080.png"),
        ("panel-dark.webp", "Screenshot-2-Dark-1920x1080.png"),
        ("panel-light.webp", "Screenshot-3-Light-1920x1080.png"),
        ("settings.webp", "Screenshot-4-Settings-1920x1080.png"),
    ];

    for (src_name, dst_name) in shots {
        let src_path = docs_assets.join(src_name);
        if !src_path.exists() {
            continue;
        }
        let img = image::open(&src_path)
            .map_err(|e| format!("failed to open {}: {e}", src_path.display()))?;
        let canvas = render_store_screenshot_1080p(&img);
        let dst_path = store_assets_out.join(dst_name);
        canvas
            .save_with_format(&dst_path, ImageFormat::Png)
            .map_err(|e| format!("failed to save {}: {e}", dst_path.display()))?;
        println!("    + Store screenshot: {} (1920x1080)", dst_path.display());
    }

    Ok(())
}

fn render_store_screenshot_1080p(src: &DynamicImage) -> RgbaImage {
    const W: u32 = 1920;
    const H: u32 = 1080;
    const MAX_W: f64 = 1800.0;
    const MAX_H: f64 = 980.0;

    let mut canvas = RgbaImage::new(W, H);
    for y in 0..H {
        let t = (y as f32) / ((H - 1) as f32);
        let r = (15.0 + t * 11.0).round() as u8;
        let g = (18.0 + t * 13.0).round() as u8;
        let b = (25.0 + t * 19.0).round() as u8;
        for x in 0..W {
            canvas.put_pixel(x, y, Rgba([r, g, b, 255]));
        }
    }

    let (sw, sh) = src.dimensions();
    if sw == 0 || sh == 0 {
        return canvas;
    }
    let scale = (MAX_W / sw as f64).min(MAX_H / sh as f64);
    let tw = ((sw as f64 * scale).round() as u32).clamp(1, W);
    let th = ((sh as f64 * scale).round() as u32).clamp(1, H);
    let resized = src.resize_exact(tw, th, FilterType::Lanczos3).to_rgba8();

    let ox = ((W - tw) / 2) as i64;
    let oy = ((H - th) / 2) as i64;
    image::imageops::overlay(&mut canvas, &resized, ox, oy);
    canvas
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn collect_files_recursive(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) -> Result<(), String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("read_dir {} failed: {e}", dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("dir entry error: {e}"))?;
        let path = entry.path();
        if path.is_dir() {
            collect_files_recursive(root, &path, out)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| format!("strip_prefix error: {e}"))?;
            let rel_str = rel.to_string_lossy().replace('/', "\\");
            if rel_str.eq_ignore_ascii_case("AppxManifest.xml") {
                continue;
            }
            out.push((rel_str, path));
        }
    }
    Ok(())
}

fn guess_content_type_and_compression(path: &Path) -> (&'static str, bool) {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "exe" | "dll" => ("application/x-msdownload", true),
        "png" => ("image/png", false),
        "webp" => ("image/webp", false),
        "jpg" | "jpeg" => ("image/jpeg", false),
        "svg" => ("image/svg+xml", true),
        "js" | "mjs" => ("application/javascript", true),
        "json" => ("application/json", true),
        "css" => ("text/css", true),
        "html" | "htm" => ("text/html", true),
        "md" | "txt" => ("text/plain", true),
        "xml" => ("application/xml", true),
        _ => ("application/octet-stream", true),
    }
}

unsafe fn pwstr_to_string_and_free(p: PWSTR) -> String {
    if p.is_null() {
        return String::new();
    }
    let s = p.to_string().unwrap_or_default();
    CoTaskMemFree(Some(p.0 as *const c_void));
    s
}

fn cmd_pack(args: &[String]) -> Result<(), String> {
    let stage_dir = parse_arg(args, "--stage")?;
    let manifest_path = parse_arg(args, "--manifest")?;
    let out_path = parse_arg(args, "--out")?;

    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("failed to create {}: {e}", parent.display()))?;
    }

    let mut payload_files = Vec::new();
    collect_files_recursive(&stage_dir, &stage_dir, &mut payload_files)?;
    payload_files.sort_by(|a, b| a.0.to_ascii_lowercase().cmp(&b.0.to_ascii_lowercase()));

    unsafe {
        let hr_init = CoInitializeEx(None, COINIT_MULTITHREADED);
        if hr_init.is_err() {
            return Err(format!("CoInitializeEx failed: {hr_init:?}"));
        }

        let res = pack_and_verify(&payload_files, &manifest_path, &out_path);
        CoUninitialize();
        res
    }
}

unsafe fn pack_and_verify(
    payload_files: &[(String, PathBuf)],
    manifest_path: &Path,
    out_path: &Path,
) -> Result<(), String> {
    let sha256_uri_w = to_wide_null("http://www.w3.org/2001/04/xmlenc#sha256");
    let mut raw_uri: *mut c_void = std::ptr::null_mut();
    let hr = CreateUri(PCWSTR(sha256_uri_w.as_ptr()), 0, 0, &mut raw_uri);
    if hr.is_err() || raw_uri.is_null() {
        return Err(format!("CreateUri(sha256) failed: {hr:?}"));
    }
    let hash_uri = IUri::from_raw(raw_uri);

    let factory: IAppxFactory = CoCreateInstance(&AppxFactory, None, CLSCTX_INPROC_SERVER)
        .map_err(|e| format!("CoCreateInstance(AppxFactory) failed: {e}"))?;

    {
        let out_w = to_wide_null(&out_path.to_string_lossy());
        let out_stream = SHCreateStreamOnFileEx(
            PCWSTR(out_w.as_ptr()),
            STGM_CREATE | STGM_READWRITE | STGM_SHARE_EXCLUSIVE,
            FILE_ATTRIBUTE_NORMAL.0,
            true,
            None,
        )
        .map_err(|e| format!("SHCreateStreamOnFileEx(out) failed: {e}"))?;

        let mut settings = APPX_PACKAGE_SETTINGS {
            forceZip32: BOOL(0),
            hashMethod: ManuallyDrop::new(Some(hash_uri)),
        };

        let writer_res = factory.CreatePackageWriter(&out_stream, &settings);
        // Release hashMethod reference cleanly once CreatePackageWriter has AddRef'd what it needs
        ManuallyDrop::drop(&mut settings.hashMethod);
        let writer = writer_res.map_err(|e| format!("CreatePackageWriter failed: {e}"))?;

        for (rel_name, full_path) in payload_files {
            let (mime, compress) = guess_content_type_and_compression(full_path);
            let rel_w = to_wide_null(rel_name);
            let mime_w = to_wide_null(mime);
            let file_w = to_wide_null(&full_path.to_string_lossy());

            let in_stream = SHCreateStreamOnFileEx(
                PCWSTR(file_w.as_ptr()),
                STGM_READ | STGM_SHARE_DENY_WRITE,
                0,
                false,
                None,
            )
            .map_err(|e| format!("failed to open payload {}: {e}", full_path.display()))?;

            let comp = if compress {
                APPX_COMPRESSION_OPTION_NORMAL
            } else {
                APPX_COMPRESSION_OPTION_NONE
            };

            writer
                .AddPayloadFile(
                    PCWSTR(rel_w.as_ptr()),
                    PCWSTR(mime_w.as_ptr()),
                    comp,
                    &in_stream,
                )
                .map_err(|e| format!("AddPayloadFile({rel_name}) failed: {e}"))?;
        }

        let manifest_w = to_wide_null(&manifest_path.to_string_lossy());
        let manifest_stream = SHCreateStreamOnFileEx(
            PCWSTR(manifest_w.as_ptr()),
            STGM_READ | STGM_SHARE_DENY_WRITE,
            0,
            false,
            None,
        )
        .map_err(|e| format!("failed to open manifest {}: {e}", manifest_path.display()))?;

        writer
            .Close(&manifest_stream)
            .map_err(|e| format!("IAppxPackageWriter::Close (manifest validation) failed: {e}"))?;
    }

    // Verify generated MSIX using Windows AppxPackageReader
    let verify_w = to_wide_null(&out_path.to_string_lossy());
    let verify_stream = SHCreateStreamOnFileEx(
        PCWSTR(verify_w.as_ptr()),
        STGM_READ | STGM_SHARE_DENY_WRITE,
        0,
        false,
        None,
    )
    .map_err(|e| format!("failed to open generated MSIX for verification: {e}"))?;

    let reader = factory
        .CreatePackageReader(&verify_stream)
        .map_err(|e| format!("CreatePackageReader verification failed: {e}"))?;
    let manifest = reader
        .GetManifest()
        .map_err(|e| format!("GetManifest failed: {e}"))?;
    let pkg_id = manifest
        .GetPackageId()
        .map_err(|e| format!("GetPackageId failed: {e}"))?;

    let name = pwstr_to_string_and_free(
        pkg_id
            .GetName()
            .map_err(|e| format!("GetName failed: {e}"))?,
    );
    let publisher = pwstr_to_string_and_free(
        pkg_id
            .GetPublisher()
            .map_err(|e| format!("GetPublisher failed: {e}"))?,
    );
    let full_name = pwstr_to_string_and_free(
        pkg_id
            .GetPackageFullName()
            .map_err(|e| format!("GetPackageFullName failed: {e}"))?,
    );
    let ver_u64 = pkg_id
        .GetVersion()
        .map_err(|e| format!("GetVersion failed: {e}"))?;
    let v1 = (ver_u64 >> 48) & 0xFFFF;
    let v2 = (ver_u64 >> 32) & 0xFFFF;
    let v3 = (ver_u64 >> 16) & 0xFFFF;
    let v4 = ver_u64 & 0xFFFF;

    let size_bytes = fs::metadata(out_path).map(|m| m.len()).unwrap_or(0);
    println!("    + Verified MSIX: {}", out_path.display());
    println!("      PackageFullName: {full_name}");
    println!("      Identity Name  : {name}");
    println!("      Publisher      : {publisher}");
    println!("      Version        : {v1}.{v2}.{v3}.{v4}");
    println!("      Payload files  : {}", payload_files.len());
    println!("      Size           : {:.2} MB ({size_bytes} bytes)", size_bytes as f64 / (1024.0 * 1024.0));

    Ok(())
}
