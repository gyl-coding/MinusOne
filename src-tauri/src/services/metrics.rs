use crate::models::{DiskUsageItem, MetricsSnapshot};
use parking_lot::Mutex;
use std::ptr::null_mut;
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows::core::PCWSTR;
use windows::Win32::Foundation::FILETIME;
use windows::Win32::NetworkManagement::IpHelper::{
    FreeMibTable, GetIfTable2, IF_TYPE_IEEE80211, IF_TYPE_SOFTWARE_LOOPBACK, IF_TYPE_TUNNEL,
    MIB_IF_ROW2, MIB_IF_TABLE2,
};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::Storage::FileSystem::{
    GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives,
};
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
    PdhGetFormattedCounterValue, PdhOpenQueryW, PDH_FMT_COUNTERVALUE, PDH_FMT_COUNTERVALUE_ITEM_W,
    PDH_FMT_DOUBLE,
};
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::GetSystemTimes;

const DRIVE_FIXED: u32 = 3;
const PDH_MORE_DATA_CODE: u32 = 0x8000_07D2;

struct PdhState {
    gpu_query: isize,
    gpu_counter: isize,
    gpu_primed: bool,

    disk_query: isize,
    disk_read_counter: isize,
    disk_write_counter: isize,
    disk_primed: bool,

    thermal_query: isize,
    thermal_counter: isize,

    initialized: bool,
    last_collect: Option<Instant>,
}

impl Default for PdhState {
    fn default() -> Self {
        Self {
            gpu_query: 0,
            gpu_counter: 0,
            gpu_primed: false,
            disk_query: 0,
            disk_read_counter: 0,
            disk_write_counter: 0,
            disk_primed: false,
            thermal_query: 0,
            thermal_counter: 0,
            initialized: false,
            last_collect: None,
        }
    }
}

impl Drop for PdhState {
    fn drop(&mut self) {
        unsafe {
            for q in [
                &mut self.gpu_query,
                &mut self.disk_query,
                &mut self.thermal_query,
            ] {
                if *q != 0 {
                    let _ = PdhCloseQuery(*q);
                    *q = 0;
                }
            }
        }
    }
}

#[derive(Clone, Copy, Default)]
struct AuxPdhSnapshot {
    gpu: f64,
    disk_read_bps: f64,
    disk_write_bps: f64,
    thermal_c: Option<i32>,
}

struct MetricsInner {
    prev_idle: Option<u64>,
    prev_kernel: Option<u64>,
    prev_user: Option<u64>,

    prev_net_time: Option<Instant>,
    prev_rx: u64,
    prev_tx: u64,

    last_disks_time: Option<Instant>,
    cached_disks: Vec<DiskUsageItem>,

    last_full_sample: Option<(Instant, MetricsSnapshot)>,
}

pub struct SystemMetricsService {
    inner: Mutex<MetricsInner>,
    aux_pdh: Arc<Mutex<AuxPdhSnapshot>>,
    pdh_wake: SyncSender<()>,
}

impl SystemMetricsService {
    pub fn new() -> Self {
        let aux_pdh = Arc::new(Mutex::new(AuxPdhSnapshot::default()));
        let (pdh_wake, pdh_rx) = sync_channel::<()>(1);
        let aux_clone = aux_pdh.clone();

        let _ = std::thread::Builder::new()
            .name("m1-pdh-worker".to_string())
            .spawn(move || {
                let mut pdh = PdhState::default();
                while pdh_rx.recv().is_ok() {
                    ensure_pdh_initialized(&mut pdh);
                    collect_pdh_once(&mut pdh, &aux_clone);

                    // If newly initialized or waking after a long sleep (>6s), take a second
                    // sample after 450ms so rate counters (GPU & Disk I/O) reflect current load immediately.
                    let need_fast_prime = !pdh.gpu_primed
                        || !pdh.disk_primed
                        || pdh
                            .last_collect
                            .map(|t| t.elapsed() > Duration::from_secs(6))
                            .unwrap_or(true);
                    pdh.last_collect = Some(Instant::now());

                    if need_fast_prime {
                        std::thread::sleep(Duration::from_millis(450));
                        collect_pdh_once(&mut pdh, &aux_clone);
                        pdh.last_collect = Some(Instant::now());
                    }

                    std::thread::sleep(Duration::from_millis(850));
                }
            });

        let svc = Self {
            inner: Mutex::new(MetricsInner {
                prev_idle: None,
                prev_kernel: None,
                prev_user: None,
                prev_net_time: None,
                prev_rx: 0,
                prev_tx: 0,
                last_disks_time: None,
                cached_disks: Vec::new(),
                last_full_sample: None,
            }),
            aux_pdh,
            pdh_wake,
        };
        // Prime baseline CPU, network & PDH counters so first visible panel reading has valid deltas
        let _ = svc.sample();
        svc
    }

    // 仅展示电量时无需唤醒 PDH 或枚举网络、磁盘。
    pub fn battery_snapshot() -> serde_json::Value {
        let (battery, charging, present, remaining) = sample_battery();
        serde_json::json!({
            "battery": battery, "isCharging": charging,
            "hasBattery": present, "batteryRemainingSec": remaining
        })
    }

    pub fn sample(&self) -> MetricsSnapshot {
        let _ = self.pdh_wake.try_send(());

        let mut st = self.inner.lock();
        let now = Instant::now();

        // Guard against rapid back-to-back sample() calls (<750ms apart, e.g. after mediaControl or firstPaint),
        // which would otherwise observe 0 GetSystemTimes ticks / <0.1s network window and flash 0% CPU & 0 B/s.
        if let Some((last_t, ref prev_snap)) = st.last_full_sample {
            if now.duration_since(last_t) < Duration::from_millis(750) {
                let aux = *self.aux_pdh.lock();
                let (battery, is_charging, has_battery, battery_remaining_sec) = sample_battery();
                let mut cloned = prev_snap.clone();
                cloned.gpu = aux.gpu;
                cloned.disk_read_bps = aux.disk_read_bps;
                cloned.disk_write_bps = aux.disk_write_bps;
                cloned.thermal_temp_c = aux.thermal_c;
                cloned.battery = battery;
                cloned.is_charging = is_charging;
                cloned.has_battery = has_battery;
                cloned.battery_remaining_sec = battery_remaining_sec;
                return cloned;
            }
        }

        let cpu = sample_cpu(&mut st);
        let (ram, ram_used_gb, ram_total_gb) = sample_memory();
        let (down_bps, up_bps, _) = sample_network(&mut st, now);
        let (battery, is_charging, has_battery, battery_remaining_sec) = sample_battery();

        let need_disks = st
            .last_disks_time
            .map(|t| now.duration_since(t).as_secs_f64() >= 30.0)
            .unwrap_or(true);
        if need_disks {
            st.cached_disks = sample_fixed_disks();
            st.last_disks_time = Some(now);
        }
        let disks = st.cached_disks.clone();
        let aux = *self.aux_pdh.lock();

        let snap = MetricsSnapshot {
            cpu,
            ram,
            ram_used_gb,
            ram_total_gb,
            gpu: aux.gpu,
            disks,
            down_bps,
            up_bps,
            disk_read_bps: aux.disk_read_bps,
            disk_write_bps: aux.disk_write_bps,
            thermal_temp_c: aux.thermal_c,
            battery,
            is_charging,
            has_battery,
            battery_remaining_sec,
        };
        if st.prev_net_time.is_some() && (snap.cpu > 0.0 || st.last_full_sample.is_some()) {
            st.last_full_sample = Some((now, snap.clone()));
        }
        snap
    }
}

pub fn is_wifi_interface_up() -> bool {
    unsafe {
        let mut table: *mut MIB_IF_TABLE2 = null_mut();
        if GetIfTable2(&mut table).is_err() || table.is_null() {
            return false;
        }
        let count = (*table).NumEntries as usize;
        let rows = std::slice::from_raw_parts((*table).Table.as_ptr(), count);
        let mut wifi_up = false;
        for row in rows {
            if row.OperStatus == IfOperStatusUp
                && row.Type == IF_TYPE_IEEE80211
                && (row.InterfaceAndOperStatusFlags._bitfield & 0x02) == 0
            {
                wifi_up = true;
                break;
            }
        }
        FreeMibTable(table as *const _);
        wifi_up
    }
}

pub fn is_wifi_connected() -> bool {
    unsafe {
        let mut table: *mut MIB_IF_TABLE2 = null_mut();
        if GetIfTable2(&mut table).is_err() || table.is_null() {
            return false;
        }
        let count = (*table).NumEntries as usize;
        let rows = std::slice::from_raw_parts((*table).Table.as_ptr(), count);
        let mut hw_up = false;
        let mut wifi_up = false;
        for row in rows {
            if row.OperStatus != IfOperStatusUp
                || row.Type == IF_TYPE_SOFTWARE_LOOPBACK
                || row.Type == IF_TYPE_TUNNEL
                || (row.InterfaceAndOperStatusFlags._bitfield & 0x02) != 0
            {
                continue;
            }
            if row.Type == IF_TYPE_IEEE80211 {
                wifi_up = true;
                break;
            }
            if (row.InterfaceAndOperStatusFlags._bitfield & 0x01) != 0 {
                hw_up = true;
            }
        }
        FreeMibTable(table as *const _);
        wifi_up || hw_up
    }
}

fn ft_to_u64(ft: FILETIME) -> u64 {
    ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
}

fn sample_cpu(st: &mut MetricsInner) -> f64 {
    unsafe {
        let mut idle_ft = FILETIME::default();
        let mut kernel_ft = FILETIME::default();
        let mut user_ft = FILETIME::default();
        if GetSystemTimes(Some(&mut idle_ft), Some(&mut kernel_ft), Some(&mut user_ft)).is_err() {
            return 0.0;
        }
        let idle = ft_to_u64(idle_ft);
        let kernel = ft_to_u64(kernel_ft);
        let user = ft_to_u64(user_ft);

        let pct = if let (Some(pi), Some(pk), Some(pu)) =
            (st.prev_idle, st.prev_kernel, st.prev_user)
        {
            let idle_diff = idle.saturating_sub(pi);
            let total_diff = kernel.saturating_sub(pk) + user.saturating_sub(pu);
            if total_diff > 0 {
                let busy = total_diff.saturating_sub(idle_diff);
                (((busy as f64) / (total_diff as f64)) * 100.0).clamp(0.0, 100.0)
            } else {
                0.0
            }
        } else {
            0.0
        };

        st.prev_idle = Some(idle);
        st.prev_kernel = Some(kernel);
        st.prev_user = Some(user);
        (pct * 10.0).round() / 10.0
    }
}

fn sample_memory() -> (f64, f64, f64) {
    unsafe {
        let mut mem = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if GlobalMemoryStatusEx(&mut mem).is_err() {
            return (0.0, 0.0, 0.0);
        }
        let gib = 1024.0 * 1024.0 * 1024.0;
        let total_gb = ((mem.ullTotalPhys as f64) / gib * 10.0).round() / 10.0;
        let avail_gb = (mem.ullAvailPhys as f64) / gib;
        let used_gb = (((mem.ullTotalPhys as f64) / gib - avail_gb).max(0.0) * 10.0).round() / 10.0;
        (mem.dwMemoryLoad as f64, used_gb, total_gb)
    }
}

fn sample_network(st: &mut MetricsInner, now: Instant) -> (f64, f64, bool) {
    unsafe {
        let mut table: *mut MIB_IF_TABLE2 = null_mut();
        if GetIfTable2(&mut table).is_err() || table.is_null() {
            return (0.0, 0.0, false);
        }
        let count = (*table).NumEntries as usize;
        let rows: &[MIB_IF_ROW2] = std::slice::from_raw_parts((*table).Table.as_ptr(), count);
        let mut rx_hw: u64 = 0;
        let mut tx_hw: u64 = 0;
        let mut has_hw = false;
        let mut rx_virt: u64 = 0;
        let mut tx_virt: u64 = 0;
        let mut wifi_up = false;

        for row in rows {
            if row.OperStatus != IfOperStatusUp {
                continue;
            }
            if row.Type == IF_TYPE_SOFTWARE_LOOPBACK || row.Type == IF_TYPE_TUNNEL {
                continue;
            }
            let flags = row.InterfaceAndOperStatusFlags._bitfield;
            // Bit 1 (0x02) = FilterInterface (WFP / QoS / Npcap lightweight filters).
            // NOTE: Bit 2 (0x04) is ConnectorPresent (true on all real Wi-Fi/Ethernet NICs) — must NOT skip 0x04!
            if (flags & 0x02) != 0 {
                continue;
            }
            if row.Type == IF_TYPE_IEEE80211 {
                wifi_up = true;
            }
            // Bit 0 (0x01) = HardwareInterface. Prefer physical NICs so TUN/VPN virtual adapters
            // (e.g. Clash Meta Tunnel / Wintun / Sing-box) do not double-count physical traffic.
            if (flags & 0x01) != 0 {
                has_hw = true;
                rx_hw = rx_hw.saturating_add(row.InOctets);
                tx_hw = tx_hw.saturating_add(row.OutOctets);
            } else {
                rx_virt = rx_virt.saturating_add(row.InOctets);
                tx_virt = tx_virt.saturating_add(row.OutOctets);
            }
        }
        FreeMibTable(table as *const _);

        let (rx_total, tx_total) = if has_hw {
            (rx_hw, tx_hw)
        } else {
            (rx_virt, tx_virt)
        };

        let (down, up) = if let Some(prev_t) = st.prev_net_time {
            let dt = now.duration_since(prev_t).as_secs_f64();
            if dt > 0.1 && rx_total >= st.prev_rx && tx_total >= st.prev_tx {
                (
                    ((rx_total - st.prev_rx) as f64) / dt,
                    ((tx_total - st.prev_tx) as f64) / dt,
                )
            } else {
                (0.0, 0.0)
            }
        } else {
            (0.0, 0.0)
        };

        st.prev_net_time = Some(now);
        st.prev_rx = rx_total;
        st.prev_tx = tx_total;
        (down, up, wifi_up)
    }
}

fn sample_battery() -> (i32, bool, bool, i32) {
    unsafe {
        let mut sps = SYSTEM_POWER_STATUS::default();
        if GetSystemPowerStatus(&mut sps).is_err() {
            return (100, false, false, -1);
        }
        let has_battery = (sps.BatteryFlag & 128) == 0 && sps.BatteryFlag != 255;
        if !has_battery {
            return (100, true, false, -1);
        }
        let pct = if sps.BatteryLifePercent <= 100 {
            sps.BatteryLifePercent as i32
        } else {
            100
        };
        let charging = sps.ACLineStatus == 1 || (sps.BatteryFlag & 8) != 0;
        let rem = if sps.BatteryLifeTime == u32::MAX {
            -1
        } else {
            sps.BatteryLifeTime as i32
        };
        (pct, charging, true, rem)
    }
}

fn sample_fixed_disks() -> Vec<DiskUsageItem> {
    let mut out = Vec::new();
    unsafe {
        let mask = GetLogicalDrives();
        for i in 0..26u32 {
            if (mask & (1 << i)) == 0 {
                continue;
            }
            let letter = (b'A' + i as u8) as char;
            let root = format!("{letter}:\\");
            let mut wide: Vec<u16> = root.encode_utf16().collect();
            wide.push(0);
            if GetDriveTypeW(PCWSTR(wide.as_ptr())) != DRIVE_FIXED {
                continue;
            }
            let mut free_avail: u64 = 0;
            let mut total: u64 = 0;
            let mut total_free: u64 = 0;
            if GetDiskFreeSpaceExW(
                PCWSTR(wide.as_ptr()),
                Some(&mut free_avail),
                Some(&mut total),
                Some(&mut total_free),
            )
            .is_ok()
                && total > 0
            {
                let gib = 1024.0 * 1024.0 * 1024.0;
                let used = total.saturating_sub(total_free);
                let used_gb = ((used as f64) / gib).round();
                let total_gb = ((total as f64) / gib).round().max(1.0);
                let pct = (((used as f64) / (total as f64)) * 100.0)
                    .round()
                    .clamp(0.0, 100.0) as i32;
                out.push(DiskUsageItem {
                    name: format!("{letter}:"),
                    used_gb,
                    total_gb,
                    percent: pct,
                });
                if out.len() >= 3 {
                    break;
                }
            }
        }
    }
    out
}

fn ensure_pdh_initialized(pdh: &mut PdhState) {
    if pdh.initialized {
        return;
    }
    pdh.initialized = true;
    unsafe {
        // Use separate PDH queries so an unsupported counter (e.g. Thermal Zone on laptops/desktops
        // without ACPI thermal zones) never causes PdhCollectQueryData to fail for GPU or Disk I/O.
        let mut gq: isize = 0;
        if PdhOpenQueryW(PCWSTR::null(), 0, &mut gq) == 0 && gq != 0 {
            let gc = add_pdh_counter(gq, "\\GPU Engine(*)\\Utilization Percentage");
            if gc != 0 {
                pdh.gpu_query = gq;
                pdh.gpu_counter = gc;
            } else {
                let _ = PdhCloseQuery(gq);
            }
        }

        let mut dq: isize = 0;
        if PdhOpenQueryW(PCWSTR::null(), 0, &mut dq) == 0 && dq != 0 {
            let rc = add_pdh_counter(dq, "\\PhysicalDisk(_Total)\\Disk Read Bytes/sec");
            let wc = add_pdh_counter(dq, "\\PhysicalDisk(_Total)\\Disk Write Bytes/sec");
            if rc != 0 || wc != 0 {
                pdh.disk_query = dq;
                pdh.disk_read_counter = rc;
                pdh.disk_write_counter = wc;
            } else {
                let _ = PdhCloseQuery(dq);
            }
        }

        let mut tq: isize = 0;
        if PdhOpenQueryW(PCWSTR::null(), 0, &mut tq) == 0 && tq != 0 {
            let tc = add_pdh_counter(tq, "\\Thermal Zone Information(*)\\Temperature");
            if tc != 0 {
                pdh.thermal_query = tq;
                pdh.thermal_counter = tc;
            } else {
                let _ = PdhCloseQuery(tq);
            }
        }
    }
}

fn collect_pdh_once(pdh: &mut PdhState, aux_out: &Mutex<AuxPdhSnapshot>) {
    let mut snap = *aux_out.lock();
    unsafe {
        if pdh.gpu_query != 0 && pdh.gpu_counter != 0 && PdhCollectQueryData(pdh.gpu_query) == 0 {
            if !pdh.gpu_primed {
                pdh.gpu_primed = true;
            } else if let Some(g) = read_gpu_utilization(pdh.gpu_counter) {
                snap.gpu = g;
            }
        }

        if pdh.disk_query != 0 && PdhCollectQueryData(pdh.disk_query) == 0 {
            if !pdh.disk_primed {
                pdh.disk_primed = true;
            } else {
                if pdh.disk_read_counter != 0 {
                    if let Some(r) = read_single_pdh_double(pdh.disk_read_counter) {
                        snap.disk_read_bps = r;
                    }
                }
                if pdh.disk_write_counter != 0 {
                    if let Some(w) = read_single_pdh_double(pdh.disk_write_counter) {
                        snap.disk_write_bps = w;
                    }
                }
            }
        }

        if pdh.thermal_query != 0
            && pdh.thermal_counter != 0
            && PdhCollectQueryData(pdh.thermal_query) == 0
        {
            if let Some(t) = read_thermal_celsius(pdh.thermal_counter) {
                snap.thermal_c = Some(t);
            }
        }
    }
    *aux_out.lock() = snap;
}

unsafe fn add_pdh_counter(query: isize, path: &str) -> isize {
    let mut wide: Vec<u16> = path.encode_utf16().collect();
    wide.push(0);
    let mut handle: isize = 0;
    if PdhAddEnglishCounterW(query, PCWSTR(wide.as_ptr()), 0, &mut handle) == 0 {
        handle
    } else {
        0
    }
}

unsafe fn read_single_pdh_double(counter: isize) -> Option<f64> {
    let mut ty: u32 = 0;
    let mut val = PDH_FMT_COUNTERVALUE::default();
    if PdhGetFormattedCounterValue(counter, PDH_FMT_DOUBLE, Some(&mut ty), &mut val) == 0
        && val.CStatus <= 1
    {
        let v = val.Anonymous.doubleValue;
        if v.is_finite() && v >= 0.0 {
            return Some(v);
        }
    }
    None
}

unsafe fn query_pdh_counter_array(counter: isize) -> Option<(Vec<u8>, usize)> {
    let mut buf_size: u32 = 0;
    let mut count: u32 = 0;
    let st = PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut buf_size, &mut count, None);
    if (st != PDH_MORE_DATA_CODE && st != 0) || buf_size == 0 {
        return None;
    }

    // Add headroom in case new GPU engine instances spawn between sizing and reading
    let mut alloc_bytes = (buf_size as usize) + 32 * std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>();
    for _ in 0..2 {
        let mut cap_u32 = alloc_bytes as u32;
        let mut item_count: u32 = 0;
        let mut buf = vec![0u8; alloc_bytes];
        let items_ptr = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
        let res = PdhGetFormattedCounterArrayW(
            counter,
            PDH_FMT_DOUBLE,
            &mut cap_u32,
            &mut item_count,
            Some(items_ptr),
        );
        if res == 0 {
            return Some((buf, item_count as usize));
        }
        if res == PDH_MORE_DATA_CODE && cap_u32 as usize > alloc_bytes {
            alloc_bytes = (cap_u32 as usize) + 4096;
            continue;
        }
        break;
    }
    None
}

unsafe fn read_gpu_utilization(counter: isize) -> Option<f64> {
    let (buf, count) = query_pdh_counter_array(counter)?;
    if count == 0 {
        return Some(0.0);
    }
    let items_ptr = buf.as_ptr() as *const PDH_FMT_COUNTERVALUE_ITEM_W;
    let items = std::slice::from_raw_parts(items_ptr, count);
    let (mut b_3d, mut b_vid, mut b_copy, mut b_comp, mut b_other) = (0.0, 0.0, 0.0, 0.0, 0.0);

    for item in items {
        // PDH_CSTATUS_VALID_DATA (0) or PDH_CSTATUS_NEW_DATA (1)
        if item.FmtValue.CStatus > 1 {
            continue;
        }
        let v = item.FmtValue.Anonymous.doubleValue;
        if !v.is_finite() || v <= 0.0 {
            continue;
        }
        let name = if !item.szName.0.is_null() {
            let mut len = 0usize;
            while *item.szName.0.add(len) != 0 && len < 256 {
                len += 1;
            }
            String::from_utf16_lossy(std::slice::from_raw_parts(item.szName.0, len))
                .to_ascii_lowercase()
        } else {
            String::new()
        };

        if name.contains("engtype_3d") {
            b_3d += v;
        } else if name.contains("engtype_video") {
            b_vid += v;
        } else if name.contains("engtype_copy") {
            b_copy += v;
        } else if name.contains("engtype_compute") {
            b_comp += v;
        } else {
            b_other += v;
        }
    }

    let max_b = b_3d.max(b_vid).max(b_copy).max(b_comp).max(b_other);
    Some(((max_b.clamp(0.0, 100.0)) * 10.0).round() / 10.0)
}

unsafe fn read_thermal_celsius(counter: isize) -> Option<i32> {
    let (buf, count) = query_pdh_counter_array(counter)?;
    if count == 0 {
        return None;
    }
    let items_ptr = buf.as_ptr() as *const PDH_FMT_COUNTERVALUE_ITEM_W;
    let items = std::slice::from_raw_parts(items_ptr, count);
    let mut best: Option<i32> = None;
    for item in items {
        if item.FmtValue.CStatus > 1 {
            continue;
        }
        let mut v = item.FmtValue.Anonymous.doubleValue;
        if !v.is_finite() || v <= 0.0 {
            continue;
        }
        if v > 200.0 {
            v -= 273.15;
        }
        let c = v.round() as i32;
        if (15..=115).contains(&c) {
            best = Some(best.map(|prev| prev.max(c)).unwrap_or(c));
        }
    }
    best
}
