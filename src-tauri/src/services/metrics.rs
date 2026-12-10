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

struct PdhState {
    query: isize,
    gpu_counter: isize,
    disk_read_counter: isize,
    disk_write_counter: isize,
    thermal_counter: isize,
    initialized: bool,
    primed: bool,
}

impl Default for PdhState {
    fn default() -> Self {
        Self {
            query: 0,
            gpu_counter: 0,
            disk_read_counter: 0,
            disk_write_counter: 0,
            thermal_counter: 0,
            initialized: false,
            primed: false,
        }
    }
}

impl Drop for PdhState {
    fn drop(&mut self) {
        if self.query != 0 {
            unsafe {
                let _ = PdhCloseQuery(self.query);
            }
            self.query = 0;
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
                let mut last_gpu_t: Option<Instant> = None;
                while pdh_rx.recv().is_ok() {
                    ensure_pdh_initialized(&mut pdh);
                    if pdh.query != 0 {
                        let now = Instant::now();
                        let need_gpu = last_gpu_t
                            .map(|t| now.duration_since(t).as_secs_f64() >= 2.6)
                            .unwrap_or(true);
                        unsafe {
                            if PdhCollectQueryData(pdh.query) == 0 {
                                if !pdh.primed {
                                    pdh.primed = true;
                                } else {
                                    let mut snap = *aux_clone.lock();
                                    if need_gpu && pdh.gpu_counter != 0 {
                                        snap.gpu = read_gpu_utilization(pdh.gpu_counter);
                                        last_gpu_t = Some(now);
                                    }
                                    if pdh.disk_read_counter != 0 {
                                        snap.disk_read_bps =
                                            read_single_pdh_double(pdh.disk_read_counter)
                                                .unwrap_or(0.0);
                                    }
                                    if pdh.disk_write_counter != 0 {
                                        snap.disk_write_bps =
                                            read_single_pdh_double(pdh.disk_write_counter)
                                                .unwrap_or(0.0);
                                    }
                                    if pdh.thermal_counter != 0 {
                                        snap.thermal_c =
                                            read_thermal_celsius(pdh.thermal_counter);
                                    }
                                    *aux_clone.lock() = snap;
                                }
                            }
                        }
                    }
                    std::thread::sleep(Duration::from_millis(2000));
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
            }),
            aux_pdh,
            pdh_wake,
        };
        // Prime baseline CPU & net counters so first open panel reading has valid delta
        let _ = svc.sample();
        svc
    }

    pub fn sample(&self) -> MetricsSnapshot {
        let _ = self.pdh_wake.try_send(());

        let mut st = self.inner.lock();
        let now = Instant::now();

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
        drop(st);

        let aux = *self.aux_pdh.lock();

        MetricsSnapshot {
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
        }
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
        let mut wifi_up = false;
        let mut any_up = false;
        for row in rows {
            if row.OperStatus == IfOperStatusUp
                && row.Type != IF_TYPE_SOFTWARE_LOOPBACK
                && row.Type != IF_TYPE_TUNNEL
            {
                any_up = true;
                if row.Type == IF_TYPE_IEEE80211 {
                    wifi_up = true;
                    break;
                }
            }
        }
        FreeMibTable(table as *const _);
        wifi_up || any_up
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
        let mut rx_total: u64 = 0;
        let mut tx_total: u64 = 0;
        let mut wifi_up = false;
        for row in rows {
            if row.OperStatus != IfOperStatusUp {
                continue;
            }
            if row.Type == IF_TYPE_SOFTWARE_LOOPBACK || row.Type == IF_TYPE_TUNNEL {
                continue;
            }
            if row.InterfaceAndOperStatusFlags._bitfield & 0x04 != 0 {
                // FilterInterface
                continue;
            }
            if row.Type == IF_TYPE_IEEE80211 {
                wifi_up = true;
            }
            rx_total = rx_total.saturating_add(row.InOctets);
            tx_total = tx_total.saturating_add(row.OutOctets);
        }
        FreeMibTable(table as *const _);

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
        let mut q: isize = 0;
        if PdhOpenQueryW(PCWSTR::null(), 0, &mut q) != 0 || q == 0 {
            return;
        }
        pdh.query = q;
        pdh.gpu_counter = add_pdh_counter(q, "\\GPU Engine(*)\\Utilization Percentage");
        pdh.disk_read_counter = add_pdh_counter(q, "\\PhysicalDisk(_Total)\\Disk Read Bytes/sec");
        pdh.disk_write_counter = add_pdh_counter(q, "\\PhysicalDisk(_Total)\\Disk Write Bytes/sec");
        pdh.thermal_counter = add_pdh_counter(q, "\\Thermal Zone Information(*)\\Temperature");
        let _ = PdhCollectQueryData(q);
    }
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
    if PdhGetFormattedCounterValue(counter, PDH_FMT_DOUBLE, Some(&mut ty), &mut val) == 0 {
        let v = val.Anonymous.doubleValue;
        if v.is_finite() && v >= 0.0 {
            return Some(v);
        }
    }
    None
}

unsafe fn read_gpu_utilization(counter: isize) -> f64 {
    let mut buf_size: u32 = 0;
    let mut count: u32 = 0;
    let _ = PdhGetFormattedCounterArrayW(
        counter,
        PDH_FMT_DOUBLE,
        &mut buf_size,
        &mut count,
        None,
    );
    if buf_size == 0 || count == 0 {
        return 0.0;
    }
    let mut buf = vec![0u8; buf_size as usize];
    let items_ptr = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
    if PdhGetFormattedCounterArrayW(
        counter,
        PDH_FMT_DOUBLE,
        &mut buf_size,
        &mut count,
        Some(items_ptr),
    ) != 0
    {
        return 0.0;
    }

    let items = std::slice::from_raw_parts(items_ptr, count as usize);
    let (mut b_3d, mut b_vid, mut b_copy, mut b_comp, mut b_other) = (0.0, 0.0, 0.0, 0.0, 0.0);

    for item in items {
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
    ((max_b.clamp(0.0, 100.0)) * 10.0).round() / 10.0
}

unsafe fn read_thermal_celsius(counter: isize) -> Option<i32> {
    let mut buf_size: u32 = 0;
    let mut count: u32 = 0;
    let _ = PdhGetFormattedCounterArrayW(
        counter,
        PDH_FMT_DOUBLE,
        &mut buf_size,
        &mut count,
        None,
    );
    if buf_size == 0 || count == 0 {
        return None;
    }
    let mut buf = vec![0u8; buf_size as usize];
    let items_ptr = buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
    if PdhGetFormattedCounterArrayW(
        counter,
        PDH_FMT_DOUBLE,
        &mut buf_size,
        &mut count,
        Some(items_ptr),
    ) != 0
    {
        return None;
    }

    let items = std::slice::from_raw_parts(items_ptr, count as usize);
    let mut best: Option<i32> = None;
    for item in items {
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
