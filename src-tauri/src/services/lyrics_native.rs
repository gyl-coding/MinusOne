//! Read-only native client lyrics caches (SodaMusic / KuGou / LX Music) and KRC/YRC parsers.
//! SodaMusic LMDB/msgpackr & KuGou cache layout adapted from MIT-licensed Renly1994/xiaotang-daozai.

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use flate2::read::ZlibDecoder;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

const KRC_KEY: [u8; 16] = [
    0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69,
];
const MAX_KRC_RAW: u64 = 2 * 1024 * 1024;
const MAX_KRC_TEXT: u64 = 1024 * 1024;
const MAX_SODA_DB: u64 = 256 * 1024 * 1024;

pub fn decrypt_krc_base64(content: &str) -> Option<String> {
    if content.len() as u64 > MAX_KRC_RAW * 2 {
        return None;
    }
    let raw = BASE64.decode(content.trim()).ok()?;
    decrypt_krc_bytes(&raw)
}

pub fn decrypt_krc_bytes(raw: &[u8]) -> Option<String> {
    if raw.len() as u64 > MAX_KRC_RAW {
        return None;
    }
    let body = raw.strip_prefix(b"krc1")?;
    let unmasked: Vec<u8> = body
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ KRC_KEY[i % KRC_KEY.len()])
        .collect();
    let mut text = String::new();
    ZlibDecoder::new(unmasked.as_slice())
        .take(MAX_KRC_TEXT + 1)
        .read_to_string(&mut text)
        .ok()?;
    (text.len() as u64 <= MAX_KRC_TEXT).then(|| text.trim_start_matches('\u{feff}').to_string())
}

fn krc_header<'a>(raw: &'a str, key: &str) -> Option<&'a str> {
    let prefix = format!("[{key}:");
    raw.lines()
        .find_map(|line| {
            line.trim()
                .trim_start_matches('\u{feff}')
                .strip_prefix(&prefix)?
                .strip_suffix(']')
        })
        .map(str::trim)
}

fn strip_angle_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        match rest[start..].find('>') {
            Some(end) => rest = &rest[start + end + 1..],
            None => {
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out.trim().to_string()
}

fn format_lrc_ts(ms: u64) -> String {
    format!(
        "[{:02}:{:02}.{:02}]",
        ms / 60_000,
        (ms / 1000) % 60,
        (ms % 1000) / 10
    )
}

/// Convert plaintext KRC (`[start_ms,dur_ms]<off,dur,0>word`) to standard LRC + optional total duration (sec).
pub fn parse_krc_to_lrc(raw_krc: &str) -> Option<(String, Option<f64>)> {
    let offset_ms = krc_header(raw_krc, "offset")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    let total_sec = krc_header(raw_krc, "total")
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|&v| v > 1000.0)
        .map(|ms| ms / 1000.0);

    let mut lrc = String::new();
    let mut line_count = 0usize;
    for line in raw_krc.lines() {
        let Some(rest) = line.trim().strip_prefix('[') else {
            continue;
        };
        let Some((timing, body)) = rest.split_once(']') else {
            continue;
        };
        let Some((start_s, dur_s)) = timing.split_once(',') else {
            continue;
        };
        let Ok(start_ms) = start_s.trim().parse::<u64>() else {
            continue;
        };
        let Ok(dur_ms) = dur_s.trim().parse::<u64>() else {
            continue;
        };
        if start_ms > 86_400_000 || dur_ms > 86_400_000 {
            continue;
        }
        let text = strip_angle_tags(body);
        if text.is_empty() {
            continue;
        }
        let shifted = (start_ms as i64).saturating_add(offset_ms).max(0) as u64;
        lrc.push_str(&format_lrc_ts(shifted));
        lrc.push_str(&text);
        lrc.push('\n');
        line_count += 1;
    }
    (line_count >= 2).then_some((lrc, total_sec))
}

/// Convert NetEase YRC (`[start_ms,dur_ms](word_start,word_dur,0)word`) to standard LRC.
pub fn parse_yrc_to_lrc(raw_yrc: &str) -> Option<String> {
    let mut lrc = String::new();
    let mut line_count = 0usize;
    for line in raw_yrc.lines() {
        let Some(rest) = line.trim().strip_prefix('[') else {
            continue;
        };
        let Some((timing, body)) = rest.split_once(']') else {
            continue;
        };
        let Some((start_s, dur_s)) = timing.split_once(',') else {
            continue;
        };
        let Ok(start_ms) = start_s.trim().parse::<u64>() else {
            continue;
        };
        let Ok(dur_ms) = dur_s.trim().parse::<u64>() else {
            continue;
        };
        if start_ms > 86_400_000 || dur_ms > 86_400_000 {
            continue;
        }
        let mut text = String::new();
        let mut cursor = body;
        while let Some(open) = cursor.find('(') {
            if let Some(close_rel) = cursor[open + 1..].find(')') {
                let tag = &cursor[open + 1..open + 1 + close_rel];
                let is_yrc_tag = tag.split(',').count() >= 2
                    && tag.split(',').all(|p| !p.is_empty() && p.trim().chars().all(|c| c.is_ascii_digit()));
                if is_yrc_tag {
                    let after = &cursor[open + 1 + close_rel + 1..];
                    let next_open = after.find('(').unwrap_or(after.len());
                    text.push_str(&after[..next_open]);
                    cursor = &after[next_open..];
                    continue;
                }
            }
            text.push_str(&cursor[..=open]);
            cursor = &cursor[open + 1..];
        }
        if !cursor.is_empty() && text.is_empty() {
            text.push_str(cursor);
        }
        let clean = text.trim();
        if clean.is_empty() {
            continue;
        }
        lrc.push_str(&format_lrc_ts(start_ms));
        lrc.push_str(clean);
        lrc.push('\n');
        line_count += 1;
    }
    (line_count >= 2).then_some(lrc)
}

fn fold_simple(text: &str) -> String {
    let folded: String = text
        .chars()
        .map(|c| match c {
            '\u{FF01}'..='\u{FF5E}' => char::from_u32(c as u32 - 0xFEE0).unwrap_or(c),
            '\u{3000}' => ' ',
            _ => c,
        })
        .flat_map(char::to_lowercase)
        .collect();
    folded.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn strip_brackets_basic(text: &str) -> String {
    let mut s = text.trim().to_string();
    while let Some(last) = s.chars().next_back() {
        let open = match last {
            ')' => '(',
            '）' => '（',
            ']' => '[',
            '】' => '【',
            _ => break,
        };
        let Some(at) = s.rfind(open).filter(|&i| i > 0) else {
            break;
        };
        s.truncate(at);
        s = s.trim_end().to_string();
    }
    s
}

fn split_simple_artists(artists: &str) -> Vec<String> {
    let f = fold_simple(artists)
        .replace(" feat. ", ",")
        .replace(" ft. ", ",")
        .replace(" & ", ",");
    let mut names: Vec<String> = f
        .split([',', '，', '/', '、', ';', '；', '&', '×'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .collect();
    names.sort();
    names.dedup();
    names
}

fn native_track_matches(
    playing: (&str, &str, f64),
    found: (&str, &str, f64),
) -> bool {
    let (p_title, p_artist, p_dur) = playing;
    let (f_title, f_artist, f_dur) = found;

    if p_dur > 5.0 && f_dur > 5.0 && (p_dur - f_dur).abs() > 3.5 {
        return false;
    }

    let pt = fold_simple(p_title);
    let ft = fold_simple(f_title);
    if pt.is_empty() || ft.is_empty() {
        return false;
    }
    let title_ok = pt == ft
        || (fold_simple(&strip_brackets_basic(p_title))
            == fold_simple(&strip_brackets_basic(f_title))
            && p_dur > 5.0
            && f_dur > 5.0);
    if !title_ok {
        return false;
    }

    let pa = split_simple_artists(p_artist);
    let fa = split_simple_artists(f_artist);
    if pa.is_empty() || fa.is_empty() {
        return true;
    }
    pa == fa || pa.iter().any(|a| fa.contains(a))
}

// ============================================================================
// SodaMusic (汽水音乐) Read-Only LMDB Snapshot + msgpackr Decoder
// ============================================================================

fn lmdb_le(data: &[u8], offset: usize, n: usize) -> Option<usize> {
    Some(
        data.get(offset..offset.checked_add(n)?)?
            .iter()
            .enumerate()
            .fold(0, |v, (i, b)| v | ((*b as usize) << (8 * i))),
    )
}

fn lmdb_entries(data: &[u8]) -> Option<Vec<&[u8]>> {
    if lmdb_le(data, 24, 4)? != 0xbeefc0de || lmdb_le(data, 28, 4)? != 2 {
        return None;
    }
    let size = lmdb_le(data, 48, 4)?;
    if !size.is_power_of_two() || !(512..=65536).contains(&size) {
        return None;
    }
    if lmdb_le(data, size + 24, 4)? != 0xbeefc0de || lmdb_le(data, size + 28, 4)? != 2 {
        return None;
    }
    let meta = if lmdb_le(data, 152, 8)? > lmdb_le(data, size + 152, 8)? {
        0
    } else {
        size
    };
    let mut pending = vec![lmdb_le(data, meta + 136, 8)?];
    let mut visited = HashSet::new();
    let mut result = Vec::new();
    while let Some(page) = pending.pop() {
        if !visited.insert(page) || visited.len() > 4096 {
            return None;
        }
        let base = page.checked_mul(size)?;
        let bytes = data.get(base..base.checked_add(size)?)?;
        if lmdb_le(bytes, 0, 8)? != page {
            return None;
        }
        let flags = lmdb_le(bytes, 18, 2)?;
        if flags != 1 && flags != 2 {
            return None;
        }
        let lower = lmdb_le(bytes, 20, 2)?;
        if lower % 2 != 0 || lower > size - 24 {
            return None;
        }
        for i in 0..lower / 2 {
            let node = 24 + lmdb_le(bytes, 24 + i * 2, 2)?;
            let len = lmdb_le(bytes, node, 4)?;
            let flags_node = lmdb_le(bytes, node + 4, 2)?;
            let key = lmdb_le(bytes, node + 6, 2)?;
            if flags == 1 {
                pending.push(len | (flags_node << 32));
                continue;
            }
            if flags_node & 6 != 0 {
                continue;
            }
            let start = node.checked_add(8 + key)?;
            let value = if flags_node == 1 {
                let ov_page = lmdb_le(bytes, start, 8)?;
                let ov_start = ov_page.checked_mul(size)?;
                if lmdb_le(data, ov_start, 8)? != ov_page || lmdb_le(data, ov_start + 18, 2)? != 4 {
                    return None;
                }
                let count = lmdb_le(data, ov_start + 20, 4)?;
                if len > count.checked_mul(size)?.checked_sub(24)? {
                    return None;
                }
                data.get(ov_start + 24..(ov_start + 24).checked_add(len)?)?
            } else if flags_node == 0 {
                bytes.get(start..start.checked_add(len)?)?
            } else {
                return None;
            };
            if len > 2 * 1024 * 1024 {
                return None;
            }
            result.push(value);
        }
    }
    Some(result)
}

struct MsgpackDecoder<'a> {
    data: &'a [u8],
    pos: usize,
    records: HashMap<i32, Vec<String>>,
    two: HashSet<i32>,
    budget: usize,
}

impl<'a> MsgpackDecoder<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let end = self.pos.checked_add(n)?;
        let b = self.data.get(self.pos..end)?;
        self.pos = end;
        Some(b)
    }
    fn number(&mut self, n: usize) -> Option<u64> {
        Some(self.take(n)?.iter().fold(0, |v, b| (v << 8) | *b as u64))
    }
    fn string(&mut self, n: usize) -> Option<Value> {
        Some(Value::String(
            std::str::from_utf8(self.take(n)?).ok()?.into(),
        ))
    }
    fn record(&mut self, id: i32, depth: usize) -> Option<Value> {
        let keys = self.records.get(&id)?.clone();
        let mut map = Map::new();
        for key in keys {
            map.insert(key, self.value(depth + 1)?);
        }
        Some(Value::Object(map))
    }
    fn value(&mut self, depth: usize) -> Option<Value> {
        if depth > 64 || self.budget == 0 {
            return None;
        }
        self.budget -= 1;
        let t = self.number(1)? as u8;
        match t {
            0x40..=0x7f if self.records.contains_key(&((t - 0x40) as i32)) => {
                let mut id = (t - 0x40) as i32;
                if self.two.contains(&id) {
                    let high = self.number(1)? as i32;
                    id = if id < 32 {
                        -((high << 5) + id)
                    } else {
                        (high << 5) + id
                    };
                }
                self.record(id, depth)
            }
            0x00..=0x7f => Some(Value::from(t)),
            0xe0..=0xff => Some(Value::from(t as i8)),
            0xc0 => Some(Value::Null),
            0xc2 => Some(Value::Bool(false)),
            0xc3 => Some(Value::Bool(true)),
            0xa0..=0xbf => self.string((t & 31) as usize),
            0xd9..=0xdb => {
                let n = self.number(1 << (t - 0xd9))? as usize;
                self.string(n)
            }
            0xcc..=0xcf => Some(Value::from(self.number(1 << (t - 0xcc))?)),
            0xd0..=0xd3 => {
                let n = 1usize << (t - 0xd0);
                let v = self.number(n)?;
                Some(Value::from(((v << (64 - n * 8)) as i64) >> (64 - n * 8)))
            }
            0xca => {
                let v = f32::from_bits(self.number(4)? as u32);
                serde_json::Number::from_f64(v as f64).map(Value::Number)
            }
            0xcb => {
                let v = f64::from_bits(self.number(8)?);
                serde_json::Number::from_f64(v).map(Value::Number)
            }
            0x90..=0x9f | 0xdc | 0xdd => {
                let n = if t < 0xa0 {
                    (t & 15) as usize
                } else {
                    self.number(if t == 0xdc { 2 } else { 4 })? as usize
                };
                if n > self.budget {
                    return None;
                }
                let mut a = Vec::new();
                for _ in 0..n {
                    a.push(self.value(depth + 1)?);
                }
                Some(Value::Array(a))
            }
            0x80..=0x8f | 0xde | 0xdf => {
                let n = if t < 0x90 {
                    (t & 15) as usize
                } else {
                    self.number(if t == 0xde { 2 } else { 4 })? as usize
                };
                if n > self.budget / 2 {
                    return None;
                }
                let mut map = Map::new();
                for _ in 0..n {
                    let key = self.value(depth + 1)?.as_str()?.to_string();
                    map.insert(key, self.value(depth + 1)?);
                }
                Some(Value::Object(map))
            }
            0xd4 | 0xd5 => {
                let kind = self.number(1)?;
                let first = self.number(1)? as i32;
                if kind == 0 && t == 0xd4 {
                    return Some(Value::Null);
                }
                if kind != 0x72 {
                    return None;
                }
                let first = first & 63;
                let id = if t == 0xd5 {
                    let high = self.number(1)? as i32;
                    self.two.insert(first);
                    if first < 32 {
                        -((high << 5) + first)
                    } else {
                        (high << 5) + first
                    }
                } else {
                    first
                };
                let keys = self
                    .value(depth + 1)?
                    .as_array()?
                    .iter()
                    .map(|v| v.as_str().map(str::to_string))
                    .collect::<Option<Vec<_>>>()?;
                self.records.insert(id, keys);
                self.record(id, depth)
            }
            _ => None,
        }
    }
}

fn decode_soda_msgpack(data: &[u8]) -> Option<Value> {
    let mut d = MsgpackDecoder {
        data,
        pos: 0,
        records: HashMap::new(),
        two: HashSet::new(),
        budget: 200_000,
    };
    let v = d.value(0)?;
    (d.pos == data.len()).then_some(v)
}

fn select_soda_value(
    value: &Value,
    title: &str,
    artist: &str,
    duration_sec: f64,
) -> Option<(String, Option<f64>)> {
    let detail = value.pointer("/info/mediaDetail")?;
    let track = &detail["playable"];
    let found_name = track["name"].as_str()?;
    let artists = track["artists"]
        .as_array()?
        .iter()
        .filter_map(|a| a["name"].as_str())
        .collect::<Vec<_>>()
        .join(",");
    let actual_dur_sec = track["duration"].as_f64().unwrap_or(0.0) / 1000.0;
    if !native_track_matches(
        (title, artist, duration_sec),
        (found_name, &artists, actual_dur_sec),
    ) {
        return None;
    }
    let lyric = &detail["lyrics"];
    let raw = lyric["content"].as_str()?;
    let dur_opt = (actual_dur_sec > 5.0).then_some(actual_dur_sec);
    match lyric["type"].as_str().unwrap_or("") {
        "krc" => parse_krc_to_lrc(raw).map(|(lrc, d)| (lrc, dur_opt.or(d))),
        "lrc" => (!raw.trim().is_empty()).then(|| (raw.to_string(), dur_opt)),
        _ => None,
    }
}

pub fn read_soda_local_cache(
    title: &str,
    artist: &str,
    duration_sec: f64,
) -> Option<(String, Option<f64>)> {
    let path = PathBuf::from(std::env::var_os("APPDATA")?).join("SodaMusic/LunaCacheV2/entries.db");
    read_soda_db_path(&path, title, artist, duration_sec)
}

fn read_soda_db_path(
    path: &Path,
    title: &str,
    artist: &str,
    duration_sec: f64,
) -> Option<(String, Option<f64>)> {
    let file = File::open(path).ok()?;
    if file.metadata().ok()?.len() > MAX_SODA_DB {
        return None;
    }
    let mut data = Vec::new();
    file.take(MAX_SODA_DB + 1).read_to_end(&mut data).ok()?;
    if data.len() as u64 > MAX_SODA_DB {
        return None;
    }
    let size = lmdb_le(&data, 48, 4)?;
    if !(512..=65536).contains(&size) {
        return None;
    }
    let mut headers = vec![0u8; size * 2];
    File::open(path).ok()?.read_exact(&mut headers).ok()?;
    if data.get(..headers.len())? != headers.as_slice() {
        return None;
    }
    lmdb_entries(&data)?
        .into_iter()
        .filter_map(decode_soda_msgpack)
        .find_map(|v| select_soda_value(&v, title, artist, duration_sec))
}

// ============================================================================
// KuGou (酷狗音乐) Read-Only Local .krc Cache
// ============================================================================

fn kugou_dir_from_ini(bytes: &[u8]) -> Option<PathBuf> {
    let little = bytes
        .strip_prefix(&[0xff, 0xfe])
        .or_else(|| bytes.starts_with(b"[\0").then_some(bytes));
    let big = bytes
        .strip_prefix(&[0xfe, 0xff])
        .or_else(|| bytes.starts_with(b"\0[").then_some(bytes));
    let text = if let Some(b) = little {
        if b.len() % 2 != 0 {
            return None;
        }
        let u16s: Vec<u16> = b
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16(&u16s).ok()?
    } else if let Some(b) = big {
        if b.len() % 2 != 0 {
            return None;
        }
        let u16s: Vec<u16> = b
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16(&u16s).ok()?
    } else {
        String::from_utf8(bytes.to_vec()).ok()?
    };
    text.trim_start_matches('\u{feff}')
        .lines()
        .find_map(|line| {
            let (k, v) = line.split_once('=')?;
            let val = v.trim().trim_matches('"');
            (k.trim().eq_ignore_ascii_case("LyricPath") && !val.is_empty())
                .then(|| PathBuf::from(val))
        })
}

fn kugou_stem_identity(stem: &str) -> Option<(&str, &str)> {
    let (artist, tail) = stem.split_once(" - ")?;
    let at = tail.match_indices('-').find_map(|(idx, _)| {
        let suffix = &tail[idx + 1..];
        let mut parts = suffix.split('-');
        let hash = parts.next()?;
        (hash.len() == 32
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
            && parts.all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_hexdigit())))
        .then_some(idx)
    })?;
    Some((&tail[..at], artist))
}

fn read_kugou_dir(
    root: &Path,
    title: &str,
    artist: &str,
    duration_sec: f64,
) -> Option<(String, Option<f64>)> {
    let mut files: Vec<_> = fs::read_dir(root)
        .ok()?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let path = entry.path();
            if !path.extension()?.eq_ignore_ascii_case("krc") {
                return None;
            }
            let (name, singer) = kugou_stem_identity(path.file_stem()?.to_str()?)?;
            if !native_track_matches((title, artist, 0.0), (name, singer, 0.0)) {
                return None;
            }
            let meta = entry.metadata().ok()?;
            (meta.is_file() && meta.len() <= MAX_KRC_RAW).then_some((meta.modified().ok(), path))
        })
        .collect();
    files.sort_by_key(|a| std::cmp::Reverse(a.0));

    for (_, path) in files {
        let mut bytes = Vec::new();
        if File::open(&path)
            .ok()
            .and_then(|f| f.take(MAX_KRC_RAW + 1).read_to_end(&mut bytes).ok())
            .is_none()
        {
            continue;
        }
        let Some(raw) = decrypt_krc_bytes(&bytes) else {
            continue;
        };
        let ti = krc_header(&raw, "ti").filter(|s| !s.is_empty()).unwrap_or(title);
        let ar = krc_header(&raw, "ar").filter(|s| !s.is_empty()).unwrap_or(artist);
        let total_sec = krc_header(&raw, "total")
            .and_then(|s| s.parse::<f64>().ok())
            .unwrap_or(0.0)
            / 1000.0;
        if !native_track_matches((title, artist, duration_sec), (ti, ar, total_sec)) {
            continue;
        }
        if let Some(res) = parse_krc_to_lrc(&raw) {
            return Some(res);
        }
    }
    None
}

pub fn read_kugou_local_cache(
    title: &str,
    artist: &str,
    duration_sec: f64,
) -> Option<(String, Option<f64>)> {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        let ini = PathBuf::from(appdata).join("KuGou8/KuGou.ini");
        let mut bytes = Vec::new();
        if File::open(ini)
            .ok()
            .and_then(|f| f.take(65537).read_to_end(&mut bytes).ok())
            .is_some()
            && bytes.len() <= 65536
        {
            if let Some(dir) = kugou_dir_from_ini(&bytes) {
                if let Some(found) = read_kugou_dir(&dir, title, artist, duration_sec) {
                    return Some(found);
                }
            }
        }
    }
    let drive = std::env::var_os("SystemDrive").unwrap_or_else(|| "C:".into());
    let fallback = PathBuf::from(drive).join("KuGou/Lyric");
    read_kugou_dir(&fallback, title, artist, duration_sec)
}

// ============================================================================
// LX Music (洛雪音乐) Local Open-API (127.0.0.1:23330)
// ============================================================================

pub fn is_lx_music_app(app_id: &str) -> bool {
    let low = app_id.to_ascii_lowercase();
    low.contains("lx-music") || low.contains("lxmusic") || low.contains("cn.toside.music.desktop")
}

pub async fn fetch_lx_local_lyrics(title: &str, duration_sec: f64) -> Option<(String, Option<f64>)> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_millis(650))
        .build()
        .ok()?;
    let status: Value = client
        .get("http://127.0.0.1:23330/status")
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .await
        .ok()?;
    let lx_name = status.get("name").and_then(Value::as_str).unwrap_or("");
    if lx_name.is_empty()
        || (fold_simple(lx_name) != fold_simple(title)
            && fold_simple(&strip_brackets_basic(lx_name))
                != fold_simple(&strip_brackets_basic(title)))
    {
        return None;
    }
    let lx_dur = status.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
    if duration_sec > 5.0 && lx_dur > 5.0 && (duration_sec - lx_dur).abs() > 3.5 {
        return None;
    }
    let dur_opt = (lx_dur > 5.0).then_some(lx_dur);

    if let Ok(resp) = client.get("http://127.0.0.1:23330/lyric-all").send().await {
        if resp.status().is_success() {
            if let Ok(j) = resp.json::<Value>().await {
                if let Some(lrc) = j
                    .get("lyric")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    return Some((lrc.to_string(), dur_opt));
                }
            }
        }
    }
    let raw = client
        .get("http://127.0.0.1:23330/lyric")
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .text()
        .await
        .ok()?;
    let trimmed = raw.trim();
    (!trimmed.is_empty()).then(|| (trimmed.to_string(), dur_opt))
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::ZlibEncoder, Compression};
    use std::io::Write;

    #[test]
    fn krc_decrypt_and_parse_works() {
        let sample = "[offset:100]\n[total:240000]\n[1000,500]<0,200,0>你<200,300,0>好\n[5000,800]<0,400,0>世界\n";
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(sample.as_bytes()).unwrap();
        let masked: Vec<u8> = enc
            .finish()
            .unwrap()
            .into_iter()
            .enumerate()
            .map(|(i, b)| b ^ KRC_KEY[i % KRC_KEY.len()])
            .collect();
        let mut full = b"krc1".to_vec();
        full.extend_from_slice(&masked);
        let b64 = BASE64.encode(&full);
        let decrypted = decrypt_krc_base64(&b64).unwrap();
        let (lrc, dur) = parse_krc_to_lrc(&decrypted).unwrap();
        assert!(lrc.contains("[00:01.10]你好"));
        assert!(lrc.contains("[00:05.10]世界"));
        assert_eq!(dur, Some(240.0));
    }

    #[test]
    fn soda_msgpack_and_select_works() {
        let data = b"\xd4r\x40\x91\xa4name\xa4song";
        assert_eq!(
            decode_soda_msgpack(data),
            Some(serde_json::json!({"name": "song"}))
        );
        let entry = serde_json::json!({
            "info": {
                "mediaDetail": {
                    "playable": {
                        "name": "身份 (你是我动了心却不能在一起的人)",
                        "artists": [{"name": "何洁"}, {"name": "苏醒"}],
                        "duration": 262000
                    },
                    "lyrics": {
                        "type": "krc",
                        "content": "[1000,500]<0,300,0>那些自作多情的喜悦\n[4000,600]<0,300,0>溃不成军地瓦解\n"
                    }
                }
            }
        });
        let (lrc, dur) = select_soda_value(&entry, "身份", "何洁, 苏醒", 262.0).unwrap();
        assert!(lrc.contains("那些自作多情的喜悦"));
        assert_eq!(dur, Some(262.0));
    }

    #[test]
    fn yrc_parse_works() {
        let yrc = "[1000,500](1000,200,0)你(1200,300,0)好\n[3000,600](3000,300,0)世界\n";
        let lrc = parse_yrc_to_lrc(yrc).unwrap();
        assert!(lrc.contains("[00:01.00]你好"));
        assert!(lrc.contains("[00:03.00]世界"));
    }
}
