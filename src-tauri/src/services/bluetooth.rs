use crate::models::BluetoothBatteryItem;
use chrono::Utc;
use parking_lot::Mutex;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::sync::mpsc::{sync_channel, SyncSender, RecvTimeoutError};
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
use windows::Devices::Enumeration::{DeviceInformation, DeviceInformationUpdate, DeviceWatcher};
use windows::Foundation::{IReference, PropertyValue, TypedEventHandler};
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
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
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
const SPLIT_TTL_MS: i64 = 60_000;

#[derive(Default)]
struct BtInner {
    ble_readings: HashMap<String, SplitBleReading>,
    first_seen_ms: HashMap<String, i64>,
    connected: Vec<BluetoothBatteryItem>,
    cached_list: Vec<BluetoothBatteryItem>,
    last_refresh: Option<Instant>,
}

#[derive(Default)]
struct BtWatchers {
    watcher: Option<BluetoothLEAdvertisementWatcher>,
    connections: Vec<DeviceWatcher>,
}

type ChangeHandler = Arc<dyn Fn(Vec<BluetoothBatteryItem>) + Send + Sync>;

#[derive(Clone)]
pub struct BluetoothBatteryService {
    inner: Arc<Mutex<BtInner>>,
    on_changed: Arc<Mutex<Option<ChangeHandler>>>,
    scan: SyncSender<()>,
    _watchers: Arc<BtWatchers>,
}

impl BluetoothBatteryService {
    pub fn new() -> Self {
        let inner = Arc::new(Mutex::new(BtInner::default()));
        let on_changed = Arc::new(Mutex::new(None::<ChangeHandler>));
        // 通道只存唤醒信号，数据始终从最新快照读取。扫描中到达的事件保留一次补扫。
        let (scan, scans) = sync_channel(1);
        let (publish, updates) = sync_channel(1);
        let state = inner.clone();
        let notify = publish.clone();
        if let Err(e) = std::thread::Builder::new().name("m1-bt-refresh".into()).spawn(move || {
            let initialized = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
            while scans.recv().is_ok() {
                let connected = Self::enumerate_connected();
                let mut st = state.lock();
                st.connected = connected;
                st.last_refresh = Some(Instant::now());
                drop(st);
                let _ = notify.try_send(());
            }
            if initialized { unsafe { CoUninitialize() }; }
        }) {
            crate::log::warn(format!("蓝牙电量扫描线程启动失败：{e}"));
        }

        // 分耳更新和过期不等待慢速 GATT/HID 查询，也不依赖面板可见性。
        let state = inner.clone();
        let changed = on_changed.clone();
        if let Err(e) = std::thread::Builder::new().name("m1-bt-publish".into()).spawn(move || {
            let mut next = None;
            loop {
                match next {
                    Some(delay) => match updates.recv_timeout(delay) {
                        Err(RecvTimeoutError::Disconnected) => break,
                        Err(RecvTimeoutError::Timeout) | Ok(()) => {}
                    },
                    None => if updates.recv().is_err() { break; },
                }
                let (list, delay) = state.lock().compose(Utc::now().timestamp_millis());
                next = delay;
                let cb = changed.lock().clone();
                if let (Some(cb), Some(list)) = (cb, list) { cb(list); }
            }
        }) {
            crate::log::warn(format!("蓝牙电量推送线程启动失败：{e}"));
        }

        let mut watchers = BtWatchers::default();
        watchers.watcher = match Self::try_start_watcher(true, &inner, &publish)
            .or_else(|_| Self::try_start_watcher(false, &inner, &publish)) {
            Ok(w) => Some(w),
            Err(e) => { crate::log::warn(format!("蓝牙电量广播监听失败：{e}")); None }
        };
        for le in [false, true] {
            match Self::watch_connections(le, &inner, &scan, &publish) {
                Ok(w) => watchers.connections.push(w),
                Err(e) => crate::log::warn(format!("蓝牙连接监听失败，LE={le}，保留定时刷新：{e}")),
            }
        }
        Self { inner, on_changed, scan, _watchers: Arc::new(watchers) }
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
        let _ = self.scan.try_send(());
    }

    fn watch_connections(
        le: bool, inner: &Arc<Mutex<BtInner>>, scan: &SyncSender<()>, publish: &SyncSender<()>,
    ) -> windows::core::Result<DeviceWatcher> {
        let connected = BluetoothConnectionStatus::Connected;
        let selector = if le {
            BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(connected)?
        } else {
            BluetoothDevice::GetDeviceSelectorFromConnectionStatus(connected)?
        };
        let watcher = DeviceInformation::CreateWatcherAqsFilter(&selector)?;
        let headsets = Arc::new(Mutex::new(HashMap::new()));
        let devices = headsets.clone();
        let wake = scan.clone();
        watcher.Added(&TypedEventHandler::<DeviceWatcher, DeviceInformation>::new(move |_, info| {
            if let Some(info) = info {
                if let (Ok(id), Ok(name)) = (info.Id(), info.Name()) {
                    let name = name.to_string_lossy();
                    if classify_device_kind(&name) == "headset" {
                        devices.lock().insert(id.to_string_lossy(), detect_brand_by_name(&name));
                    }
                }
            }
            crate::log::info(format!("蓝牙电量：发现已连接设备，LE={le}，请求刷新"));
            let _ = wake.try_send(());
            Ok(())
        }))?;
        let state = inner.clone();
        let wake = scan.clone();
        let notify = publish.clone();
        watcher.Removed(&TypedEventHandler::<DeviceWatcher, DeviceInformationUpdate>::new(move |_, info| {
            let brand = info.as_ref().and_then(|i| i.Id().ok())
                .and_then(|id| headsets.lock().remove(&id.to_string_lossy()));
            if let Some(brand) = brand.as_deref() {
                let mut st = state.lock();
                st.ble_readings.remove(brand);
                if brand != "Apple" { st.ble_readings.remove("FastPair"); }
                let _ = notify.try_send(());
            }
            crate::log::info(format!("蓝牙电量：设备断开，LE={le}，耳机={}，请求刷新", brand.is_some()));
            let _ = wake.try_send(());
            Ok(())
        }))?;
        watcher.Start()?;
        Ok(watcher)
    }

    fn try_start_watcher(
        filtered: bool, inner: &Arc<Mutex<BtInner>>, publish: &SyncSender<()>,
    ) -> windows::core::Result<BluetoothLEAdvertisementWatcher> {
        let watcher = BluetoothLEAdvertisementWatcher::new()?;
        watcher.SetScanningMode(BluetoothLEScanningMode::Passive)?;
        if filtered {
            let filter = watcher.SignalStrengthFilter()?;
            let threshold: IReference<i16> = PropertyValue::CreateInt16(MIN_BLE_RSSI)?.cast()?;
            // 保留弱信号过滤，不能用采样窗口跳过单次摘戴广播。
            filter.SetInRangeThresholdInDBm(&threshold)?;
        }
        let state = inner.clone();
        let notify = publish.clone();
        let handler = TypedEventHandler::<
            BluetoothLEAdvertisementWatcher,
            BluetoothLEAdvertisementReceivedEventArgs,
        >::new(move |_, args| {
            if let Some(a) = args {
                Self::on_ble_advertisement(a, &state, &notify);
            }
            Ok(())
        });
        let token = watcher.Received(&handler)?;
        if let Err(err) = watcher.Start() {
            let _ = watcher.RemoveReceived(token);
            return Err(err);
        }
        Ok(watcher)
    }

    fn on_ble_advertisement(
        args: &BluetoothLEAdvertisementReceivedEventArgs, inner: &Mutex<BtInner>, publish: &SyncSender<()>,
    ) {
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

        if inner.lock().record(reading) {
            let _ = publish.try_send(());
        }
    }

    fn enumerate_connected() -> Vec<BluetoothBatteryItem> {
        let pnp_batteries = read_pnp_bluetooth_batteries();

        let mut results: Vec<BluetoothBatteryItem> = Vec::new();
        let mut seen_ids: HashSet<String> = HashSet::new();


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

                        if let Some(&pct) = pnp_batteries.get(&mac) {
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
                        } else if kind == "headset" || brand == "Apple" {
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
                                brand: detect_brand_by_name(&raw_name),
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

        results
    }
}

impl BtInner {
    fn record(&mut self, reading: SplitBleReading) -> bool {
        let changed = self.ble_readings.get(&reading.brand).map_or(true, |old| {
            old.left != reading.left || old.right != reading.right || old.case_pct != reading.case_pct
                || old.left_charging != reading.left_charging || old.right_charging != reading.right_charging
                || old.case_charging != reading.case_charging || old.model_name != reading.model_name
                || reading.seen_unix_ms - old.seen_unix_ms >= SPLIT_TTL_MS
        });
        if changed {
            crate::log::info(format!("蓝牙电量：收到 {} 分耳广播，{}", reading.brand, reading.format_detail()));
        }
        self.ble_readings.insert(reading.brand.clone(), reading);
        changed
    }

    fn compose(&mut self, now_ms: i64) -> (Option<Vec<BluetoothBatteryItem>>, Option<Duration>) {
        let before = self.ble_readings.len();
        self.ble_readings.retain(|_, r| (0..SPLIT_TTL_MS).contains(&(now_ms - r.seen_unix_ms)));
        if before != self.ble_readings.len() {
            crate::log::info("蓝牙电量：分耳广播缓存过期，恢复系统电量或等待同步");
        }
        let next = self.ble_readings.values()
            .map(|r| Duration::from_millis((SPLIT_TTL_MS - (now_ms - r.seen_unix_ms)) as u64)).min();
        let mut results = self.connected.clone();
        let mut matched_ble_brands = HashSet::new();
        for item in &mut results {
            if item.kind != "headset" { continue; }
            let Some(sp) = self.ble_readings.get(&item.brand).or_else(|| {
                if item.brand == "Apple" { None } else { self.ble_readings.get("FastPair") }
            }) else { continue; };
            matched_ble_brands.insert(sp.brand.clone());
            item.battery_percent = sp.main_percent();
            item.detail = sp.format_detail();
            item.is_pending = false;
            item.left_percent = sp.left;
            item.right_percent = sp.right;
            item.case_percent = sp.case_pct;
            item.left_charging = sp.left_charging;
            item.right_charging = sp.right_charging;
            item.case_charging = sp.case_charging;
            item.brand = sp.brand.clone();
        }
        // 保留刚开盖、尚未建立音频连接时的近场电量。
        for (brand, sp) in &self.ble_readings {
            if !matched_ble_brands.contains(brand) {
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

        // 新连接的设备优先展示。
        let seen_order = &mut self.first_seen_ms;
        let active_ids: HashSet<String> = results.iter().map(|d| d.id.clone()).collect();
        seen_order.retain(|id, _| active_ids.contains(id));
        for (idx, d) in results.iter().enumerate() {
            seen_order
                .entry(d.id.clone())
                .or_insert_with(|| now_ms + idx as i64);
        }

        results.sort_by(|a, b| {
            let ta = seen_order.get(&a.id).copied().unwrap_or(0);
            let tb = seen_order.get(&b.id).copied().unwrap_or(0);
            tb.cmp(&ta)
                .then_with(|| a.is_pending.cmp(&b.is_pending))
                .then_with(|| a.name.cmp(&b.name))
        });
        results.truncate(8);

        if self.cached_list == results {
            return (None, next);
        }
        for item in results.iter().filter(|i| i.kind == "headset" && !self.cached_list.contains(i)) {
            let source = if let Some(sp) = self.ble_readings.get(&item.brand) {
                format!("分耳广播缓存，距今 {} 毫秒", now_ms - sp.seen_unix_ms)
            } else if item.is_pending {
                "等待同步".to_string()
            } else {
                "系统电量".to_string()
            };
            crate::log::info(format!("蓝牙电量：耳机显示来源={source}"));
        }
        self.cached_list = results.clone();
        (Some(results), next)
    }
}

// 监听器只由服务句柄持有，回调不反向持有监听器。最后一个句柄释放时无锁停止。
impl Drop for BtWatchers {
    fn drop(&mut self) {
        for w in &self.connections { let _ = w.Stop(); }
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
        // AirPods 的主耳标志置位时，左耳用电量低半字节和充电位 0。
        // 主耳切换时两者一起交换。其他耳机沿用各自原有的解析顺序。
        let is_airpods = matches!(model_code, 0x0220 | 0x0F20 | 0x1320 | 0x1920 | 0x1B20 | 0x0E20 | 0x1420 | 0x2420);
        let left_is_low = (bytes[5] & 0x20 != 0) == is_airpods;
        let upper = (bytes[6] >> 4) & 0x0F;
        let lower = bytes[6] & 0x0F;
        let (left_raw, right_raw) = if left_is_low { (lower, upper) } else { (upper, lower) };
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
        let left_chg = (chg & if left_is_low { 1 } else { 2 }) != 0;
        let right_chg = (chg & if left_is_low { 2 } else { 1 }) != 0;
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

#[cfg(test)]
mod battery_tests {
    use super::*;

    fn report(at: i64, ears: u8, case: u8) -> SplitBleReading {
        let mut r = parse_manufacturer_ble(0x004c, &[7, 0x19, 1, 0x14, 0x20, 0x00, ears, case], -45).unwrap();
        r.seen_unix_ms = at;
        r
    }

    #[test]
    fn airpods_pro_single_right_without_case() {
        // 实测仅保留右耳的 AirPods Pro，F 表示该部件无读数。
        let bytes = [7, 0x19, 1, 0x0e, 0x20, 0x00, 0xfa, 0x8f];
        let reading = parse_manufacturer_ble(0x004c, &bytes, -45).unwrap();
        let seen = reading.seen_unix_ms;
        let mut st = BtInner::default();
        st.record(reading);
        let list = st.compose(seen).0.unwrap();
        let item = &list[0];
        assert_eq!((item.left_percent, item.right_percent, item.case_percent), (None, Some(100), None));
        assert!(!item.right_charging);
    }

    #[test]
    fn airpods_pro_right_charging_stays_right_after_primary_change() {
        for (status, levels, flags) in [(0x20, 0xaf, 0x20), (0x00, 0xfa, 0x10)] {
            let bytes = [7, 0x19, 1, 0x0e, 0x20, status, levels, flags];
            let r = parse_manufacturer_ble(0x004c, &bytes, -45).unwrap();
            assert_eq!((r.left, r.right, r.case_pct), (None, Some(100), Some(0)));
            assert_eq!((r.left_charging, r.right_charging, r.case_charging), (false, true, false));
        }
    }

    #[test]
    fn airpods_both_levels_and_left_charging_follow_primary() {
        for (status, levels, flags) in [(0x20, 0x37, 0x58), (0x00, 0x73, 0x68)] {
            let bytes = [7, 0x19, 1, 0x14, 0x20, status, levels, flags];
            let r = parse_manufacturer_ble(0x004c, &bytes, -45).unwrap();
            assert_eq!((r.left, r.right, r.case_pct), (Some(70), Some(30), Some(80)));
            assert_eq!((r.left_charging, r.right_charging, r.case_charging), (true, false, true));
        }
    }

    #[test]
    fn right_ear_replaces_left_within_sampling_window() {
        let mut st = BtInner::default();
        assert!(st.record(report(0, 0x8f, 0x20)));
        let left = st.compose(0).0.unwrap();
        assert_eq!((left[0].left_percent, left[0].case_percent), (Some(80), Some(0)));
        assert!(left[0].left_charging);
        assert!(st.record(report(50, 0xf7, 0x0f)));
        let right = st.compose(50).0.unwrap();
        assert_eq!((right[0].left_percent, right[0].right_percent, right[0].case_percent), (None, Some(70), None));
        assert!(!right[0].left_charging);
    }

    #[test]
    fn repeated_reports_extend_expiry_without_duplicate_pushes() {
        let mut st = BtInner::default();
        st.record(report(0, 0xf7, 0x0f));
        let (_, next) = st.compose(0);
        assert_eq!(next, Some(Duration::from_secs(60)));
        assert!(!st.record(report(5000, 0xf7, 0x0f)));
        assert_eq!(st.compose(60000), (None, Some(Duration::from_secs(5))));
        assert_eq!(st.compose(65000), (Some(vec![]), None));
        assert!(st.record(report(65001, 0xf7, 0x0f)));
    }

    #[test]
    fn scan_completion_uses_latest_report_then_restores_system_battery() {
        let mut st = BtInner::default();
        st.record(report(0, 0x8f, 0x20));
        let mut system = st.compose(0).0.unwrap().remove(0);
        system.id = "connected".into();
        system.left_percent = None;
        system.left_charging = false;
        system.case_percent = None;
        system.battery_percent = 51;
        system.detail = "蓝牙已连接".into();
        st.record(report(1, 0xf6, 0x0f));
        st.record(report(2, 0xf5, 0x0f));
        st.connected = vec![system.clone()];
        let list = st.compose(3).0.unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].right_percent, Some(50));
        assert_eq!(st.compose(60002).0.unwrap(), vec![system]);
    }

    #[test]
    #[ignore = "需 Windows 蓝牙适配器，手动验证监听器启动"]
    fn live_watchers() {
        let svc = BluetoothBatteryService::new();
        assert_eq!(svc._watchers.connections.len(), 2);
        assert!(svc._watchers.watcher.is_some());
        svc.refresh_async_if_stale(0);
        for _ in 0..100 {
            std::thread::sleep(Duration::from_millis(100));
            if svc.inner.lock().last_refresh.is_some() { return; }
        }
        panic!("设备扫描未在 10 秒内完成");
    }
}
