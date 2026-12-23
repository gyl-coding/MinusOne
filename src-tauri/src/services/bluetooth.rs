use crate::models::BluetoothBatteryItem;
use chrono::Utc;
use parking_lot::Mutex;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use windows::core::{Interface, GUID, PCWSTR};
use windows::Devices::Bluetooth::Advertisement::{
    BluetoothLEAdvertisementReceivedEventArgs, BluetoothLEAdvertisementWatcher,
    BluetoothLEScanningMode,
};
use windows::Devices::Bluetooth::GenericAttributeProfile::{
    GattCommunicationStatus, GattDeviceServicesResult,
};
use windows::Devices::Bluetooth::{
    BluetoothCacheMode, BluetoothConnectionStatus, BluetoothDevice, BluetoothLEDevice,
};
use windows::Devices::Enumeration::DeviceInformation;
use windows::Foundation::{IReference, PropertyValue, TimeSpan, TypedEventHandler};
use windows::Storage::Streams::DataReader;
use windows::Win32::Devices::DeviceAndDriverInstallation::{
    CM_Get_DevNode_PropertyW, CM_Get_Device_ID_ListW, CM_Get_Device_ID_List_SizeW,
    CM_Locate_DevNodeW, SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces,
    SetupDiGetClassDevsW, SetupDiGetDeviceInterfaceDetailW, CM_LOCATE_DEVNODE_PHANTOM,
    CR_SUCCESS, DIGCF_DEVICEINTERFACE, DIGCF_PRESENT, SP_DEVICE_INTERFACE_DATA,
    SP_DEVICE_INTERFACE_DETAIL_DATA_W,
};
use windows::Win32::Devices::HumanInterfaceDevice::{
    HidD_FreePreparsedData, HidD_GetHidGuid, HidD_GetPreparsedData, HidD_GetProductString,
    HidP_GetCaps, HIDP_CAPS, HIDP_STATUS_SUCCESS, PHIDP_PREPARSED_DATA,
};
use windows::Win32::Devices::Properties::{DEVPROPKEY, DEVPROPTYPE};
use windows::Win32::Foundation::{
    CloseHandle, ERROR_IO_PENDING, GENERIC_READ, GENERIC_WRITE, HANDLE, WAIT_OBJECT_0,
};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, ReadFile, WriteFile, FILE_FLAG_OVERLAPPED, FILE_SHARE_READ, FILE_SHARE_WRITE,
    OPEN_EXISTING,
};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

#[derive(Debug, Clone)]
struct SplitBleReading {
    brand: String,
    model_name: String,
    left: Option<i32>,
    right: Option<i32>,
    case_pct: Option<i32>,
    left_charging: bool,
    right_charging: bool,
    case_charging: bool,
    seen_unix_ms: i64,
}

impl SplitBleReading {
    fn main_percent(&self) -> i32 {
        match (self.left, self.right, self.case_pct) {
            (Some(l), Some(r), _) => l.min(r),
            (Some(l), None, _) => l,
            (None, Some(r), _) => r,
            (None, None, Some(c)) => c,
            _ => 0,
        }
    }

    fn format_detail(&self) -> String {
        let mut parts = Vec::new();
        if let Some(l) = self.left {
            parts.push(format!(
                "左 {}%{}",
                l,
                if self.left_charging { "⚡" } else { "" }
            ));
        }
        if let Some(r) = self.right {
            parts.push(format!(
                "右 {}%{}",
                r,
                if self.right_charging { "⚡" } else { "" }
            ));
        }
        if let Some(c) = self.case_pct {
            parts.push(format!(
                "仓 {}%{}",
                c,
                if self.case_charging { "⚡" } else { "" }
            ));
        }
        parts.join(" · ")
    }
}

const MIN_BLE_RSSI: i16 = -78;
const BLE_PUSH_SECONDS: u64 = 3;

struct BtInner {
    ble_readings: HashMap<String, SplitBleReading>,
    first_seen_ms: HashMap<String, i64>,
    cached_list: Vec<BluetoothBatteryItem>,
    last_refresh: Option<Instant>,
    last_live_push: Option<Instant>,
    watcher: Option<BluetoothLEAdvertisementWatcher>,
}

#[derive(Clone)]
pub struct BluetoothBatteryService {
    inner: Arc<Mutex<BtInner>>,
    on_changed: Arc<Mutex<Option<Arc<dyn Fn(Vec<BluetoothBatteryItem>) + Send + Sync>>>>,
    refresh_in_flight: Arc<AtomicBool>,
}

impl BluetoothBatteryService {
    pub fn new() -> Self {
        let svc = Self {
            inner: Arc::new(Mutex::new(BtInner {
                ble_readings: HashMap::new(),
                first_seen_ms: HashMap::new(),
                cached_list: Vec::new(),
                last_refresh: None,
                last_live_push: None,
                watcher: None,
            })),
            on_changed: Arc::new(Mutex::new(None)),
            refresh_in_flight: Arc::new(AtomicBool::new(false)),
        };
        svc.start_passive_ble_watcher();
        svc
    }

    pub fn set_on_changed(&self, cb: impl Fn(Vec<BluetoothBatteryItem>) + Send + Sync + 'static) {
        *self.on_changed.lock() = Some(Arc::new(cb));
    }

    pub fn cached(&self) -> Vec<BluetoothBatteryItem> {
        self.inner.lock().cached_list.clone()
    }

    pub fn refresh_async_if_stale(&self, max_age_secs: u64) {
        let stale = {
            let st = self.inner.lock();
            st.last_refresh
                .map(|t| t.elapsed() >= Duration::from_secs(max_age_secs))
                .unwrap_or(true)
        };
        if !stale {
            return;
        }
        self.spawn_background_refresh();
    }

    fn spawn_background_refresh(&self) {
        if self
            .refresh_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        let svc = self.clone();
        let _ = std::thread::Builder::new()
            .name("m1-bt-refresh".to_string())
            .spawn(move || {
                let list = svc.get_connected_batteries(true);
                svc.refresh_in_flight.store(false, Ordering::Release);
                if let Some(cb) = svc.on_changed.lock().clone() {
                    cb(list);
                }
            });
    }

    fn start_passive_ble_watcher(&self) {
        // 优先由系统过滤弱信号和重复广播，旧驱动不支持时使用原来的默认监听。
        if self.try_start_watcher(true).is_err() {
            let _ = self.try_start_watcher(false);
        }
    }

    fn try_start_watcher(&self, filtered: bool) -> windows::core::Result<()> {
        let watcher = BluetoothLEAdvertisementWatcher::new()?;
        watcher.SetScanningMode(BluetoothLEScanningMode::Passive)?;
        if filtered {
            let filter = watcher.SignalStrengthFilter()?;
            let threshold: IReference<i16> = PropertyValue::CreateInt16(MIN_BLE_RSSI)?.cast()?;
            // WinRT 用 100 纳秒表示一个时间单位。
            let interval: IReference<TimeSpan> = PropertyValue::CreateTimeSpan(TimeSpan {
                Duration: BLE_PUSH_SECONDS as i64 * 10_000_000,
            })?.cast()?;
            filter.SetInRangeThresholdInDBm(&threshold)?;
            filter.SetSamplingInterval(&interval)?;
        }
        let svc = self.clone();
        let handler = TypedEventHandler::<
            BluetoothLEAdvertisementWatcher,
            BluetoothLEAdvertisementReceivedEventArgs,
        >::new(move |_, args| {
            if let Some(a) = args {
                svc.on_ble_advertisement(a);
            }
            Ok(())
        });
        let token = watcher.Received(&handler)?;
        if let Err(err) = watcher.Start() {
            let _ = watcher.RemoveReceived(token);
            return Err(err);
        }
        self.inner.lock().watcher = Some(watcher);
        Ok(())
    }

    fn on_ble_advertisement(&self, args: &BluetoothLEAdvertisementReceivedEventArgs) {
        let rssi = args.RawSignalStrengthInDBm().unwrap_or(-100);
        if rssi < MIN_BLE_RSSI {
            return;
        }
        let Ok(adv) = args.Advertisement() else {
            return;
        };

        let mut parsed: Option<SplitBleReading> = None;

        // 1) Manufacturer data (Apple, Xiaomi, Huawei/Honor, OPPO/OnePlus/realme, vivo/Meizu)
        if let Ok(mfg_list) = adv.ManufacturerData() {
            let n = mfg_list.Size().unwrap_or(0);
            for i in 0..n {
                if let Ok(m) = mfg_list.GetAt(i) {
                    let cid = m.CompanyId().unwrap_or(0);
                    let Some(bytes) = read_ibuffer_bytes(&m.Data().ok()) else {
                        continue;
                    };
                    if let Some(r) = parse_manufacturer_ble(cid, &bytes, rssi) {
                        parsed = Some(r);
                        break;
                    }
                }
            }
        }

        // 2) Service Data 0x16 (Xiaomi 0xFE95 / Google Fast Pair 0xFE2C)
        if parsed.is_none() && rssi >= -75 {
            if let Ok(sections) = adv.DataSections() {
                let n = sections.Size().unwrap_or(0);
                for i in 0..n {
                    if let Ok(sec) = sections.GetAt(i) {
                        if sec.DataType().unwrap_or(0) == 0x16 {
                            let Some(bytes) = read_ibuffer_bytes(&sec.Data().ok()) else {
                                continue;
                            };
                            if let Some(r) = parse_service_data_ble(&bytes) {
                                parsed = Some(r);
                                break;
                            }
                        }
                    }
                }
            }
        }

        let Some(reading) = parsed else {
            return;
        };

        let should_push = {
            let mut st = self.inner.lock();
            let changed = st
                .ble_readings
                .get(&reading.brand)
                .map(|old| {
                    old.left != reading.left
                        || old.right != reading.right
                        || old.case_pct != reading.case_pct
                        || old.left_charging != reading.left_charging
                        || old.right_charging != reading.right_charging
                        || old.case_charging != reading.case_charging
                })
                .unwrap_or(true);
            st.ble_readings
                .insert(reading.brand.clone(), reading);

            if changed
                && st
                    .last_live_push
                    .map(|t| t.elapsed() >= Duration::from_secs(BLE_PUSH_SECONDS))
                    .unwrap_or(true)
            {
                st.last_live_push = Some(Instant::now());
                true
            } else {
                false
            }
        };

        if should_push {
            self.spawn_background_refresh();
        }
    }

    pub fn get_connected_batteries(&self, force: bool) -> Vec<BluetoothBatteryItem> {
        if !force {
            let st = self.inner.lock();
            if let Some(last) = st.last_refresh {
                if last.elapsed() < Duration::from_secs(15) {
                    return st.cached_list.clone();
                }
            }
        }

        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }

        let now_ms = Utc::now().timestamp_millis();
        let ble_map = self.inner.lock().ble_readings.clone();
        let pnp_batteries = read_pnp_bluetooth_batteries();

        let mut results: Vec<BluetoothBatteryItem> = Vec::new();
        let mut seen_ids: HashSet<String> = HashSet::new();
        let mut matched_ble_brands: HashSet<String> = HashSet::new();

        // 1) Connected Classic Bluetooth devices
        if let Ok(sel) = BluetoothDevice::GetDeviceSelectorFromConnectionStatus(
            BluetoothConnectionStatus::Connected,
        ) {
            if let Ok(op) = DeviceInformation::FindAllAsyncAqsFilter(&sel) {
                if let Ok(devs) = op.get() {
                    let count = devs.Size().unwrap_or(0);
                    for i in 0..count {
                        let Ok(di) = devs.GetAt(i) else { continue };
                        let Ok(id_h) = di.Id() else { continue };
                        let Ok(bt_op) = BluetoothDevice::FromIdAsync(&id_h) else {
                            continue;
                        };
                        let Ok(bt) = bt_op.get() else { continue };
                        let addr = bt.BluetoothAddress().unwrap_or(0);
                        if addr == 0 {
                            continue;
                        }
                        let mac = format!("{:012X}", addr);
                        if !seen_ids.insert(mac.clone()) {
                            continue;
                        }

                        let raw_name = bt
                            .Name()
                            .ok()
                            .or_else(|| di.Name().ok())
                            .map(|h| h.to_string_lossy())
                            .unwrap_or_else(|| "蓝牙设备".to_string());
                        let name = clean_bt_name(&raw_name);
                        let brand = detect_brand_by_name(&name);
                        let kind = classify_device_kind(&name);

                        let ble_split = find_fresh_ble_for_device(&ble_map, &brand, &kind, now_ms);
                        if let Some(sp) = ble_split {
                            matched_ble_brands.insert(sp.brand.clone());
                            results.push(BluetoothBatteryItem {
                                id: mac,
                                name,
                                battery_percent: sp.main_percent(),
                                kind,
                                detail: sp.format_detail(),
                                is_pending: false,
                                left_percent: sp.left,
                                right_percent: sp.right,
                                case_percent: sp.case_pct,
                                left_charging: sp.left_charging,
                                right_charging: sp.right_charging,
                                case_charging: sp.case_charging,
                                brand: sp.brand.clone(),
                            });
                        } else if let Some(&pct) = pnp_batteries.get(&mac) {
                            results.push(BluetoothBatteryItem {
                                id: mac,
                                name,
                                battery_percent: pct.clamp(0, 100),
                                kind,
                                detail: "蓝牙已连接".to_string(),
                                is_pending: false,
                                left_percent: None,
                                right_percent: None,
                                case_percent: None,
                                left_charging: false,
                                right_charging: false,
                                case_charging: false,
                                brand,
                            });
                        } else if brand == "Apple" {
                            results.push(BluetoothBatteryItem {
                                id: mac,
                                name,
                                battery_percent: 100,
                                kind: "headset".to_string(),
                                detail: "已连接 · 开盖或摘戴一次同步电量".to_string(),
                                is_pending: true,
                                left_percent: None,
                                right_percent: None,
                                case_percent: None,
                                left_charging: false,
                                right_charging: false,
                                case_charging: false,
                                brand,
                            });
                        }
                    }
                }
            }
        }

        // 2) Connected BLE GATT Battery Service (0x180F / 0x2A19)
        if let Ok(sel) = BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(
            BluetoothConnectionStatus::Connected,
        ) {
            if let Ok(op) = DeviceInformation::FindAllAsyncAqsFilter(&sel) {
                if let Ok(devs) = op.get() {
                    let count = devs.Size().unwrap_or(0);
                    for i in 0..count {
                        let Ok(di) = devs.GetAt(i) else { continue };
                        let Ok(id_h) = di.Id() else { continue };
                        let Ok(le_op) = BluetoothLEDevice::FromIdAsync(&id_h) else {
                            continue;
                        };
                        let Ok(le) = le_op.get() else { continue };
                        let addr = le.BluetoothAddress().unwrap_or(0);
                        let mac = format!("{:012X}", addr);
                        if addr == 0 || !seen_ids.insert(mac.clone()) {
                            continue;
                        }
                        let raw_name = le
                            .Name()
                            .ok()
                            .or_else(|| di.Name().ok())
                            .map(|h| h.to_string_lossy())
                            .unwrap_or_else(|| "BLE 设备".to_string());
                        let name = clean_bt_name(&raw_name);
                        let pct_opt = read_gatt_battery_level(&le)
                            .or_else(|| pnp_batteries.get(&mac).copied());
                        if let Some(pct) = pct_opt {
                            results.push(BluetoothBatteryItem {
                                id: mac,
                                kind: classify_device_kind(&name),
                                name,
                                battery_percent: pct.clamp(0, 100),
                                detail: "BLE 已连接".to_string(),
                                is_pending: false,
                                left_percent: None,
                                right_percent: None,
                                case_percent: None,
                                left_charging: false,
                                right_charging: false,
                                case_charging: false,
                                brand: "Standard".to_string(),
                            });
                        }
                    }
                }
            }
        }

        // 3) Logitech 2.4G Receiver HID++ 2.0
        for logi in read_logitech_24g_batteries() {
            results.push(logi);
        }

        // 4) Near-field BLE headset beacons seen within last 90s (lid just opened before audio link)
        for (brand, sp) in &ble_map {
            if !matched_ble_brands.contains(brand) && (now_ms - sp.seen_unix_ms) <= 90_000 {
                results.push(BluetoothBatteryItem {
                    id: format!("BLE_{brand}"),
                    name: sp.model_name.clone(),
                    battery_percent: sp.main_percent(),
                    kind: "headset".to_string(),
                    detail: sp.format_detail(),
                    is_pending: false,
                    left_percent: sp.left,
                    right_percent: sp.right,
                    case_percent: sp.case_pct,
                    left_charging: sp.left_charging,
                    right_charging: sp.right_charging,
                    case_charging: sp.case_charging,
                    brand: brand.clone(),
                });
            }
        }

        // Track connection discovery time so newly connected devices appear first (newest -> oldest)
        let seen_order: HashMap<String, i64> = {
            let mut st = self.inner.lock();
            let active_ids: HashSet<String> = results.iter().map(|d| d.id.clone()).collect();
            st.first_seen_ms.retain(|id, _| active_ids.contains(id));
            for (idx, d) in results.iter().enumerate() {
                st.first_seen_ms
                    .entry(d.id.clone())
                    .or_insert_with(|| now_ms + idx as i64);
            }
            st.first_seen_ms.clone()
        };

        results.sort_by(|a, b| {
            let ta = seen_order.get(&a.id).copied().unwrap_or(0);
            let tb = seen_order.get(&b.id).copied().unwrap_or(0);
            tb.cmp(&ta)
                .then_with(|| a.is_pending.cmp(&b.is_pending))
                .then_with(|| a.name.cmp(&b.name))
        });
        results.truncate(8);

        {
            let mut st = self.inner.lock();
            st.cached_list = results.clone();
            st.last_refresh = Some(Instant::now());
        }
        results
    }
}

// 注意：BluetoothBatteryService 是可 Clone 的句柄（遥测循环、后台刷新线程、BLE 回调各持一份），
// 绝不能在句柄的 Drop 里停止 watcher —— 否则任何一个克隆被释放都会：
//   1) 持有 inner 锁调用 watcher.Stop()，而 Stop() 会等待正在执行的 Received 回调，
//      回调又在等 inner 锁 → 永久死锁，遥测/快捷开关/托盘/右滑全部卡死；
//   2) 即使不死锁也会把被动 BLE 监听停掉，导致 AirPods 等耳机电量再也收不到。
// 因此只在最后一个引用释放（BtInner 析构）时停止，且不在持锁状态下调用。
impl Drop for BtInner {
    fn drop(&mut self) {
        if let Some(w) = self.watcher.take() {
            let _ = w.Stop();
        }
    }
}

fn read_ibuffer_bytes(
    buf_opt: &Option<windows::Storage::Streams::IBuffer>,
) -> Option<Vec<u8>> {
    let buf = buf_opt.as_ref()?;
    let len = buf.Length().ok()? as usize;
    if len == 0 || len > 512 {
        return None;
    }
    let reader = DataReader::FromBuffer(buf).ok()?;
    let mut out = vec![0u8; len];
    reader.ReadBytes(&mut out).ok()?;
    Some(out)
}

fn parse_manufacturer_ble(cid: u16, bytes: &[u8], rssi: i16) -> Option<SplitBleReading> {
    let now_ms = Utc::now().timestamp_millis();
    // Apple Continuity Proximity Pairing (0x004C)
    if cid == 0x004C && bytes.len() >= 8 && bytes[0] == 0x07 {
        let model_code = ((bytes[3] as u16) << 8) | (bytes[4] as u16);
        let model_name = match model_code {
            0x0220 => "AirPods",
            0x0F20 => "AirPods (第 2 代)",
            0x1320 => "AirPods (第 3 代)",
            0x1920 | 0x1B20 => "AirPods 4",
            0x0E20 => "AirPods Pro",
            0x1420 | 0x2420 => "AirPods Pro 2",
            0x0A20 => "AirPods Max",
            _ => "AirPods / Beats",
        };
        let flipped = (bytes[5] & 0x20) == 0;
        let upper = (bytes[6] >> 4) & 0x0F;
        let lower = bytes[6] & 0x0F;
        let left_raw = if flipped { lower } else { upper };
        let right_raw = if flipped { upper } else { lower };
        let case_raw = bytes[7] & 0x0F;

        let map_step = |v: u8| -> Option<i32> {
            if v <= 10 {
                Some(((v as i32) * 10).min(100))
            } else {
                None
            }
        };
        let left = map_step(left_raw);
        let right = map_step(right_raw);
        let case_pct = map_step(case_raw);
        if left.is_none() && right.is_none() && case_pct.is_none() {
            return None;
        }
        let chg = (bytes[7] >> 4) & 0x0F;
        let left_chg = (chg & if flipped { 1 } else { 2 }) != 0;
        let right_chg = (chg & if flipped { 2 } else { 1 }) != 0;
        let case_chg = (chg & 4) != 0;

        return Some(SplitBleReading {
            brand: "Apple".to_string(),
            model_name: model_name.to_string(),
            left,
            right,
            case_pct,
            left_charging: left_chg,
            right_charging: right_chg,
            case_charging: case_chg,
            seen_unix_ms: now_ms,
        });
    }

    if rssi < -75 {
        return None;
    }

    match cid {
        0x038F => scan_vendor_triplet(bytes, &[0x04, 0x05], "Xiaomi", "小米无线耳机", now_ms),
        0x027D | 0x060D => {
            scan_vendor_triplet(bytes, &[0x0A, 0x0C], "Huawei", "华为 / 荣耀耳机", now_ms)
        }
        0x079A | 0x06D0 | 0x0935 => {
            scan_vendor_triplet(bytes, &[0x03, 0x06], "Oppo", "OPPO / 一加耳机", now_ms)
        }
        0x08A9 | 0x077F => {
            scan_vendor_triplet(bytes, &[0x03, 0x04], "VivoMeizu", "vivo / 魅族耳机", now_ms)
        }
        _ => None,
    }
}

fn parse_service_data_ble(bytes: &[u8]) -> Option<SplitBleReading> {
    if bytes.len() < 6 {
        return None;
    }
    let now_ms = Utc::now().timestamp_millis();
    // Xiaomi 0xFE95 -> [0x95, 0xFE, ...]
    if bytes[0] == 0x95 && bytes[1] == 0xFE {
        return scan_vendor_triplet(bytes, &[0x04, 0x05], "Xiaomi", "小米无线耳机", now_ms);
    }
    // Google Fast Pair 0xFE2C -> [0x2C, 0xFE, ...]
    if bytes[0] == 0x2C && bytes[1] == 0xFE {
        for i in 2..bytes.len().saturating_sub(3) {
            let hdr = bytes[i];
            let len = (hdr & 0x0F) as usize;
            if (hdr >> 4) == 3 && (len == 3 || len == 4) && i + 3 < bytes.len() {
                if let Some((l, lc, r, rc, c, cc)) =
                    decode_3byte_battery(bytes[i + 1], bytes[i + 2], bytes[i + 3])
                {
                    return Some(SplitBleReading {
                        brand: "FastPair".to_string(),
                        model_name: "无线蓝牙耳机".to_string(),
                        left: l,
                        right: r,
                        case_pct: c,
                        left_charging: lc,
                        right_charging: rc,
                        case_charging: cc,
                        seen_unix_ms: now_ms,
                    });
                }
            }
        }
    }
    None
}

fn scan_vendor_triplet(
    bytes: &[u8],
    tags: &[u8],
    brand: &str,
    model: &str,
    now_ms: i64,
) -> Option<SplitBleReading> {
    if bytes.len() < 7 {
        return None;
    }
    for i in 2..bytes.len().saturating_sub(4) {
        if tags.contains(&bytes[i]) && bytes[i + 1] == 0x03 {
            if let Some((l, lc, r, rc, c, cc)) =
                decode_3byte_battery(bytes[i + 2], bytes[i + 3], bytes[i + 4])
            {
                return Some(SplitBleReading {
                    brand: brand.to_string(),
                    model_name: model.to_string(),
                    left: l,
                    right: r,
                    case_pct: c,
                    left_charging: lc,
                    right_charging: rc,
                    case_charging: cc,
                    seen_unix_ms: now_ms,
                });
            }
        }
    }
    None
}

fn decode_3byte_battery(
    b_l: u8,
    b_r: u8,
    b_c: u8,
) -> Option<(Option<i32>, bool, Option<i32>, bool, Option<i32>, bool)> {
    let parse_one = |b: u8| -> (Option<i32>, bool) {
        let chg = (b & 0x80) != 0;
        let pct = (b & 0x7F) as i32;
        if pct <= 100 {
            (Some(pct), chg)
        } else {
            (None, false)
        }
    };
    let (l, lc) = parse_one(b_l);
    let (r, rc) = parse_one(b_r);
    let (c, cc) = parse_one(b_c);
    if l.is_none() && r.is_none() && c.is_none() {
        None
    } else {
        Some((l, lc, r, rc, c, cc))
    }
}

fn find_fresh_ble_for_device<'a>(
    ble_map: &'a HashMap<String, SplitBleReading>,
    brand: &str,
    kind: &str,
    now_ms: i64,
) -> Option<&'a SplitBleReading> {
    const MAX_AGE_MS: i64 = 6 * 3600 * 1000;
    if let Some(sp) = ble_map.get(brand) {
        if now_ms - sp.seen_unix_ms <= MAX_AGE_MS {
            return Some(sp);
        }
    }
    if brand != "Apple" && kind == "headset" {
        if let Some(sp) = ble_map.get("FastPair") {
            if now_ms - sp.seen_unix_ms <= MAX_AGE_MS {
                return Some(sp);
            }
        }
    }
    None
}

fn read_pnp_bluetooth_batteries() -> HashMap<String, i32> {
    let mut map = HashMap::new();
    static MAC_RE: OnceLock<Regex> = OnceLock::new();
    let re = MAC_RE.get_or_init(|| Regex::new(r"(?:Dev_|&)([0-9A-Fa-f]{12})(?:_|$|\\)").unwrap());

    let devpkey_bt_battery = DEVPROPKEY {
        fmtid: GUID::from_u128(0x104EA319_6EE2_4701_BD47_8DDBF425BBE5),
        pid: 2,
    };

    for enumerator in ["BTHENUM\0", "BTHLEDEVICE\0"] {
        unsafe {
            let enum_w: Vec<u16> = enumerator.encode_utf16().collect();
            let mut char_len: u32 = 0;
            if CM_Get_Device_ID_List_SizeW(&mut char_len, PCWSTR(enum_w.as_ptr()), 0) != CR_SUCCESS
                || char_len <= 1
            {
                continue;
            }
            let mut buf = vec![0u16; (char_len + 2) as usize];
            if CM_Get_Device_ID_ListW(PCWSTR(enum_w.as_ptr()), &mut buf, 0) != CR_SUCCESS {
                continue;
            }

            let mut start = 0usize;
            while start < buf.len() && buf[start] != 0 {
                let mut end = start;
                while end < buf.len() && buf[end] != 0 {
                    end += 1;
                }
                let id_str = String::from_utf16_lossy(&buf[start..end]);
                if let Some(cap) = re.captures(&id_str) {
                    if let Some(mac_m) = cap.get(1) {
                        let mut dev_inst: u32 = 0;
                        if CM_Locate_DevNodeW(
                            &mut dev_inst,
                            PCWSTR(buf.as_ptr().add(start)),
                            CM_LOCATE_DEVNODE_PHANTOM,
                        ) == CR_SUCCESS
                        {
                            let mut prop_type = DEVPROPTYPE::default();
                            let mut val_buf = [0u8; 4];
                            let mut val_len: u32 = 4;
                            if CM_Get_DevNode_PropertyW(
                                dev_inst,
                                &devpkey_bt_battery,
                                &mut prop_type,
                                Some(val_buf.as_mut_ptr()),
                                &mut val_len,
                                0,
                            ) == CR_SUCCESS
                                && val_len >= 1
                            {
                                let pct = val_buf[0] as i32;
                                if (0..=100).contains(&pct) {
                                    map.insert(mac_m.as_str().to_ascii_uppercase(), pct);
                                }
                            }
                        }
                    }
                }
                start = end + 1;
            }
        }
    }
    map
}

fn read_gatt_battery_level(le: &BluetoothLEDevice) -> Option<i32> {
    let battery_svc_uuid = GUID::from_u128(0x0000180F_0000_1000_8000_00805F9B34FB);
    let battery_char_uuid = GUID::from_u128(0x00002A19_0000_1000_8000_00805F9B34FB);

    let svcs_res: GattDeviceServicesResult = le
        .GetGattServicesForUuidWithCacheModeAsync(battery_svc_uuid, BluetoothCacheMode::Cached)
        .ok()?
        .get()
        .ok()?;
    if svcs_res.Status().ok()? != GattCommunicationStatus::Success {
        return None;
    }
    let svcs = svcs_res.Services().ok()?;
    if svcs.Size().unwrap_or(0) == 0 {
        return None;
    }
    let svc = svcs.GetAt(0).ok()?;
    let chars_res = svc
        .GetCharacteristicsForUuidWithCacheModeAsync(battery_char_uuid, BluetoothCacheMode::Cached)
        .ok()?
        .get()
        .ok()?;
    if chars_res.Status().ok()? != GattCommunicationStatus::Success {
        return None;
    }
    let chars = chars_res.Characteristics().ok()?;
    if chars.Size().unwrap_or(0) == 0 {
        return None;
    }
    let ch = chars.GetAt(0).ok()?;
    let read_res = ch
        .ReadValueWithCacheModeAsync(BluetoothCacheMode::Cached)
        .ok()?
        .get()
        .ok()?;
    if read_res.Status().ok()? != GattCommunicationStatus::Success {
        return None;
    }
    let bytes = read_ibuffer_bytes(&read_res.Value().ok())?;
    let pct = (*bytes.first()?) as i32;
    if (0..=100).contains(&pct) {
        Some(pct)
    } else {
        None
    }
}

// ============================================================================
// Logitech 2.4G Receiver HID++ 2.0 Reader
// ============================================================================

fn read_logitech_24g_batteries() -> Vec<BluetoothBatteryItem> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let deadline = Instant::now() + Duration::from_millis(1400);

    for path in enumerate_logitech_hid_paths() {
        if Instant::now() >= deadline {
            break;
        }
        unsafe {
            let mut wide: Vec<u16> = path.encode_utf16().collect();
            wide.push(0);
            let Ok(handle) = CreateFileW(
                PCWSTR(wide.as_ptr()),
                (GENERIC_READ | GENERIC_WRITE).0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED,
                HANDLE::default(),
            ) else {
                continue;
            };
            if handle.is_invalid() {
                continue;
            }

            let mut preparsed = PHIDP_PREPARSED_DATA::default();
            if !HidD_GetPreparsedData(handle, &mut preparsed).as_bool() || preparsed.0 == 0 {
                let _ = CloseHandle(handle);
                continue;
            }
            let mut caps = HIDP_CAPS::default();
            let caps_ok = HidP_GetCaps(preparsed, &mut caps) == HIDP_STATUS_SUCCESS;
            let _ = HidD_FreePreparsedData(preparsed);

            if !caps_ok || caps.UsagePage != 0xFF00 {
                let _ = CloseHandle(handle);
                continue;
            }

            let use_long =
                caps.OutputReportByteLength >= 20 && caps.InputReportByteLength >= 20;
            let use_short =
                caps.OutputReportByteLength >= 7 && caps.InputReportByteLength >= 7;
            if !use_long && !use_short {
                let _ = CloseHandle(handle);
                continue;
            }

            let mut prod_buf = [0u16; 128];
            let fallback_name = if HidD_GetProductString(
                handle,
                prod_buf.as_mut_ptr() as *mut c_void,
                (prod_buf.len() * 2) as u32,
            )
            .as_bool()
            {
                let end = prod_buf
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(prod_buf.len());
                let s = String::from_utf16_lossy(&prod_buf[..end]).trim().to_string();
                if s.is_empty() {
                    "Logitech 2.4G".to_string()
                } else {
                    s
                }
            } else {
                "Logitech 2.4G".to_string()
            };

            let slots: &[u8] = if use_long {
                &[0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0xFF]
            } else {
                &[0x01, 0x02, 0xFF]
            };

            for &dev_idx in slots {
                if Instant::now() >= deadline {
                    break;
                }
                if let Some(item) =
                    probe_logi_slot(handle, dev_idx, use_long, &fallback_name)
                {
                    let key = format!("{}|{}", item.name, item.battery_percent);
                    if seen.insert(key) {
                        out.push(item);
                    }
                }
            }

            let _ = CloseHandle(handle);
        }
    }

    out
}

unsafe fn probe_logi_slot(
    handle: HANDLE,
    dev_idx: u8,
    use_long: bool,
    fallback_name: &str,
) -> Option<BluetoothBatteryItem> {
    let ping = hidpp_transact(handle, dev_idx, 0x00, 0x01, &[0x00, 0x00, 0x5A], use_long)?;
    if ping[4] < 2 {
        return None;
    }

    let mut pct: Option<i32> = None;
    let mut charging = false;

    let feat_unified = hidpp_feature_idx(handle, dev_idx, 0x1004, use_long);
    if feat_unified > 0 {
        if let Some(r) = hidpp_transact(handle, dev_idx, feat_unified, 0x01, &[], use_long) {
            if r[4] <= 100 {
                pct = Some(r[4] as i32);
                charging = matches!(r[6], 1 | 2 | 4);
            }
        }
    }

    if pct.is_none() {
        let feat_status = hidpp_feature_idx(handle, dev_idx, 0x1000, use_long);
        if feat_status > 0 {
            if let Some(r) = hidpp_transact(handle, dev_idx, feat_status, 0x00, &[], use_long) {
                if r[4] <= 100 {
                    pct = Some(r[4] as i32);
                    charging = matches!(r[6], 1 | 2 | 4);
                }
            }
        }
    }

    if pct.is_none() {
        let feat_volt = hidpp_feature_idx(handle, dev_idx, 0x1001, use_long);
        if feat_volt > 0 {
            if let Some(r) = hidpp_transact(handle, dev_idx, feat_volt, 0x00, &[], use_long) {
                let mv = ((r[4] as i32) << 8) | (r[5] as i32);
                if (3000..=4400).contains(&mv) {
                    pct = Some(estimate_li_ion_pct(mv));
                    charging = (r[6] & 0x80) != 0;
                }
            }
        }
    }

    let battery_pct = pct?;
    let name = hidpp_read_name(handle, dev_idx, use_long)
        .unwrap_or_else(|| fallback_name.to_string());
    let mut hash: u32 = 2166136261;
    for b in name.bytes() {
        hash ^= b as u32;
        hash = hash.wrapping_mul(16777619);
    }

    Some(BluetoothBatteryItem {
        id: format!("LOGI_24G_{dev_idx:02X}_{hash:08X}"),
        kind: classify_device_kind(&name),
        name,
        battery_percent: battery_pct.clamp(0, 100),
        detail: if charging {
            "2.4G 接收器 · 充电中".to_string()
        } else {
            "2.4G 接收器".to_string()
        },
        is_pending: false,
        left_percent: None,
        right_percent: None,
        case_percent: None,
        left_charging: false,
        right_charging: false,
        case_charging: false,
        brand: "Logitech".to_string(),
    })
}

unsafe fn hidpp_feature_idx(handle: HANDLE, dev_idx: u8, feat_id: u16, use_long: bool) -> u8 {
    hidpp_transact(
        handle,
        dev_idx,
        0x00,
        0x00,
        &[(feat_id >> 8) as u8, (feat_id & 0xFF) as u8, 0x00],
        use_long,
    )
    .map(|r| r[4])
    .unwrap_or(0)
}

unsafe fn hidpp_read_name(handle: HANDLE, dev_idx: u8, use_long: bool) -> Option<String> {
    let feat = hidpp_feature_idx(handle, dev_idx, 0x0005, use_long);
    if feat == 0 {
        return None;
    }
    let len_r = hidpp_transact(handle, dev_idx, feat, 0x00, &[], use_long)?;
    let total_len = len_r[4] as usize;
    if total_len == 0 || total_len > 48 {
        return None;
    }
    let mut raw = Vec::with_capacity(total_len);
    let step = if use_long { 16 } else { 3 };
    let mut offset = 0usize;
    while offset < total_len {
        let chunk = hidpp_transact(handle, dev_idx, feat, 0x01, &[offset as u8], use_long)?;
        let take = (total_len - offset).min(chunk.len() - 4);
        for &b in &chunk[4..4 + take] {
            if b == 0 {
                break;
            }
            raw.push(b);
        }
        offset += step;
    }
    let s = String::from_utf8_lossy(&raw).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

unsafe fn hidpp_transact(
    handle: HANDLE,
    dev_idx: u8,
    feat_idx: u8,
    func_idx: u8,
    args: &[u8],
    use_long: bool,
) -> Option<Vec<u8>> {
    const SW_ID: u8 = 0x0A;
    let len = if use_long { 20 } else { 7 };
    let mut out_buf = vec![0u8; len];
    out_buf[0] = if use_long { 0x11 } else { 0x10 };
    out_buf[1] = dev_idx;
    out_buf[2] = feat_idx;
    out_buf[3] = (func_idx << 4) | SW_ID;
    for (i, &b) in args.iter().enumerate() {
        if 4 + i < len {
            out_buf[4 + i] = b;
        }
    }

    if !overlapped_io(handle, &mut out_buf, true, 60) {
        return None;
    }

    let deadline = Instant::now() + Duration::from_millis(90);
    for _ in 0..4 {
        let rem = deadline.saturating_duration_since(Instant::now()).as_millis() as u32;
        if rem == 0 {
            break;
        }
        let mut in_buf = vec![0u8; len];
        if !overlapped_io(handle, &mut in_buf, false, rem.max(15)) {
            break;
        }
        if (in_buf[0] == 0x10 || in_buf[0] == 0x11) && in_buf[1] == dev_idx {
            if in_buf[2] == 0x8F || in_buf[2] == 0xFF {
                return None; // HID++ error reply
            }
            if in_buf[2] == feat_idx && (in_buf[3] & 0x0F) == SW_ID {
                return Some(in_buf);
            }
        }
    }
    None
}

unsafe fn overlapped_io(handle: HANDLE, buf: &mut [u8], is_write: bool, timeout_ms: u32) -> bool {
    let Ok(ev) = CreateEventW(None, true, false, PCWSTR::null()) else {
        return false;
    };
    let mut ov = OVERLAPPED {
        hEvent: ev,
        ..Default::default()
    };
    let mut done_bytes: u32 = 0;

    let res = if is_write {
        WriteFile(handle, Some(buf), Some(&mut done_bytes), Some(&mut ov))
    } else {
        ReadFile(handle, Some(buf), Some(&mut done_bytes), Some(&mut ov))
    };

    let ok = match res {
        Ok(()) => true,
        Err(e) if e.code() == ERROR_IO_PENDING.to_hresult() => {
            if WaitForSingleObject(ev, timeout_ms) == WAIT_OBJECT_0 {
                GetOverlappedResult(handle, &ov, &mut done_bytes, false).is_ok()
            } else {
                let _ = CancelIoEx(handle, Some(&ov));
                let _ = WaitForSingleObject(ev, 20);
                false
            }
        }
        Err(_) => false,
    };

    let _ = CloseHandle(ev);
    ok && done_bytes > 0
}

fn enumerate_logitech_hid_paths() -> Vec<String> {
    let mut paths = Vec::new();
    unsafe {
        let hid_guid = HidD_GetHidGuid();
        let Ok(hdev) = SetupDiGetClassDevsW(
            Some(&hid_guid),
            PCWSTR::null(),
            None,
            DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
        ) else {
            return paths;
        };
        if hdev.is_invalid() {
            return paths;
        }

        let mut idx = 0u32;
        loop {
            let mut if_data = SP_DEVICE_INTERFACE_DATA {
                cbSize: std::mem::size_of::<SP_DEVICE_INTERFACE_DATA>() as u32,
                ..Default::default()
            };
            if SetupDiEnumDeviceInterfaces(hdev, None, &hid_guid, idx, &mut if_data).is_err() {
                break;
            }
            idx += 1;

            let mut req_size: u32 = 0;
            let _ = SetupDiGetDeviceInterfaceDetailW(
                hdev,
                &if_data,
                None,
                0,
                Some(&mut req_size),
                None,
            );
            if req_size == 0 || req_size > 4096 {
                continue;
            }

            let mut raw = vec![0u8; req_size as usize];
            let detail = raw.as_mut_ptr() as *mut SP_DEVICE_INTERFACE_DETAIL_DATA_W;
            (*detail).cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;

            if SetupDiGetDeviceInterfaceDetailW(
                hdev,
                &if_data,
                Some(detail),
                req_size,
                None,
                None,
            )
            .is_ok()
            {
                let path_ptr = (*detail).DevicePath.as_ptr();
                let mut len = 0usize;
                while *path_ptr.add(len) != 0 && len < 1024 {
                    len += 1;
                }
                let p = String::from_utf16_lossy(std::slice::from_raw_parts(path_ptr, len));
                if p.to_ascii_lowercase().contains("vid_046d") {
                    paths.push(p);
                }
            }
        }

        let _ = SetupDiDestroyDeviceInfoList(hdev);
    }
    paths
}

fn estimate_li_ion_pct(mv: i32) -> i32 {
    const TABLE: &[(i32, i32)] = &[
        (4150, 100),
        (4080, 90),
        (4000, 80),
        (3930, 70),
        (3870, 60),
        (3820, 50),
        (3780, 40),
        (3740, 30),
        (3690, 20),
        (3620, 10),
        (3550, 5),
    ];
    for &(v, p) in TABLE {
        if mv >= v {
            return p;
        }
    }
    3
}

fn clean_bt_name(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    for suffix in [
        " Hands-Free AG Audio",
        " Hands-Free",
        " Stereo",
        " Avrcp Transport",
        " LE",
    ] {
        if s.len() > suffix.len()
            && s[s.len() - suffix.len()..].eq_ignore_ascii_case(suffix)
        {
            s.truncate(s.len() - suffix.len());
        }
    }
    s.trim().to_string()
}

fn detect_brand_by_name(name: &str) -> String {
    let low = name.to_ascii_lowercase();
    if low.contains("airpods") || low.contains("beats") || low.contains("magic ") {
        "Apple".to_string()
    } else if low.contains("redmi") || low.contains("xiaomi") || low.contains("小米") {
        "Xiaomi".to_string()
    } else if low.contains("freebuds")
        || low.contains("huawei")
        || low.contains("honor")
        || low.contains("华为")
        || low.contains("荣耀")
    {
        "Huawei".to_string()
    } else if low.contains("enco")
        || low.contains("oneplus")
        || low.contains("realme")
        || low.contains("一加")
    {
        "Oppo".to_string()
    } else if low.contains("tws") && (low.contains("vivo") || low.contains("iqoo")) {
        "VivoMeizu".to_string()
    } else if low.contains("logi") || low.contains("mx ") || low.contains("g pro") {
        "Logitech".to_string()
    } else {
        "Standard".to_string()
    }
}

fn classify_device_kind(name: &str) -> String {
    let low = name.to_ascii_lowercase();
    if low.contains("mouse")
        || low.contains("anywhere")
        || low.contains("master")
        || low.contains("superlight")
        || low.contains("deathadder")
        || low.contains("鼠标")
    {
        "mouse".to_string()
    } else if low.contains("key") || low.contains("kbd") || low.contains("键盘") {
        "keyboard".to_string()
    } else if low.contains("xbox")
        || low.contains("controller")
        || low.contains("dualshock")
        || low.contains("dualsense")
        || low.contains("手柄")
    {
        "gamepad".to_string()
    } else if low.contains("pen") || low.contains("stylus") {
        "pen".to_string()
    } else if low.contains("airpods")
        || low.contains("buds")
        || low.contains("pods")
        || low.contains("enco")
        || low.contains("wh-")
        || low.contains("wf-")
        || low.contains("head")
        || low.contains("ear")
        || low.contains("耳机")
    {
        "headset".to_string()
    } else {
        "device".to_string()
    }
}
