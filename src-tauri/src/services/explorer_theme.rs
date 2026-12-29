//! 部分 Windows 11 多标签窗口在系统切换主题后，文件列表仍保留旧配色。
//! 只在前台标签的文件列表持续呈现相反的系统底色时重建该视图。
use super::theme::is_system_apps_light_theme;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread::sleep;
use std::time::Duration;
use windows::core::{w, Interface, Result, PCWSTR, VARIANT};
use windows::Win32::Foundation::{BOOL, HWND, RECT};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::Storage::FileSystem::GetDriveTypeW;
use windows::Win32::System::Com::*;
use windows::Win32::UI::Shell::{Common::ITEMIDLIST, *};
use windows::Win32::UI::WindowsAndMessaging::*;

#[link(name = "user32")]
extern "system" {
    fn PrintWindow(hwnd: HWND, dc: HDC, flags: u32) -> BOOL;
}

static GENERATION: AtomicU64 = AtomicU64::new(0);

pub(super) fn after_switch(dark: bool) {
    let ticket = GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
    let _ = std::thread::Builder::new().name("explorer-theme".into()).spawn(move || {
        sleep(Duration::from_millis(750));
        if GENERATION.load(Ordering::Relaxed) != ticket {
            return;
        }
        unsafe {
            if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok() {
                let _ = check_windows(dark, ticket);
                CoUninitialize();
            }
        }
    });
}

unsafe fn check_windows(dark: bool, ticket: u64) -> Result<()> {
    let windows: IShellWindows = CoCreateInstance(&ShellWindows, None, CLSCTX_ALL)?;
    for index in 0..windows.Count()? {
        if GENERATION.load(Ordering::Relaxed) != ticket {
            break;
        }
        if let Ok(item) = windows.Item(&VARIANT::from(index)) {
            let _ = check_tab(&item, dark, ticket);
        }
    }
    Ok(())
}

unsafe fn check_tab(item: &IDispatch, dark: bool, ticket: u64) -> Result<()> {
    let browser: IShellBrowser = item
        .cast::<IServiceProvider>()?
        .QueryService(&SID_STopLevelBrowser)?;
    let view = browser.QueryActiveShellView()?;
    let hwnd = view.GetWindow()?;
    if !idle_active_tab(hwnd) || item.cast::<IWebBrowser2>()?.Busy()?.as_bool() {
        return Ok(());
    }
    let folder: IFolderView2 = view.cast()?;
    let original = current_folder(&browser)?;
    if !original.local_directory() || !opposite_background(hwnd, dark) {
        return Ok(());
    }
    sleep(Duration::from_millis(300));
    if GENERATION.load(Ordering::Relaxed) != ticket || is_system_apps_light_theme() == dark
        || !idle_active_tab(hwnd) || !opposite_background(hwnd, dark)
        || !ILIsEqual(current_folder(&browser)?.0, original.0).as_bool()
    {
        return Ok(());
    }

    rebuild_view(&browser, &folder, hwnd, &original)
}

unsafe fn rebuild_view(
    browser: &IShellBrowser,
    folder: &IFolderView2,
    hwnd: HWND,
    original: &Pidl,
) -> Result<()> {
    let count = folder.ItemCount(SVGIO_SELECTION)?;
    if !(0..=256).contains(&count) {
        return Ok(());
    }
    let mut selected = Vec::new();
    if count > 0 {
        let items = folder.GetSelection(false)?;
        if items.GetCount()? != count as u32 {
            return Ok(());
        }
        for i in 0..count as u32 {
            selected.push(Pidl(SHGetIDListFromObject(&items.GetItemAt(i)?)?));
        }
    }
    if !ILIsEqual(current_folder(browser)?.0, original.0).as_bool() {
        return Ok(());
    }
    let parent = Pidl(ILClone(original.0));
    if parent.0.is_null() || !ILRemoveLastID(Some(parent.0)).as_bool() || !idle_active_tab(hwnd) {
        return Ok(());
    }
    // 同一标签往返，不添加历史记录。开始后即使用户再次切换主题也要返回。
    const FLAGS: u32 = SBSP_SAMEBROWSER | SBSP_ACTIVATE_NOFOCUS
        | SBSP_CREATENOHISTORY | SBSP_WRITENOHISTORY;
    browser.BrowseObject(parent.0, FLAGS)?;
    if !wait_for(browser, &parent, original) {
        return Ok(());
    }
    if let Err(err) = browser.BrowseObject(original.0, FLAGS) {
        // 外壳刚完成上一级导航时可能暂时繁忙，仅在仍停留于该位置时重试。
        sleep(Duration::from_millis(150));
        if !ILIsEqual(current_folder(browser)?.0, parent.0).as_bool() {
            return Err(err);
        }
        browser.BrowseObject(original.0, FLAGS)?;
    }
    if wait_for(browser, original, &parent) && !selected.is_empty() {
        sleep(Duration::from_millis(200));
        if !ILIsEqual(current_folder(browser)?.0, original.0).as_bool() {
            return Ok(());
        }
        let restored = browser.QueryActiveShellView()?;
        for (i, item) in selected.iter().enumerate() {
            let mut flags = SVSI_SELECT.0 | SVSI_NOTAKEFOCUS.0;
            if i == 0 {
                flags |= SVSI_DESELECTOTHERS.0 | SVSI_FOCUSED.0 | SVSI_ENSUREVISIBLE.0;
            }
            restored.SelectItem(ILFindLastID(item.0), flags as u32)?;
        }
    }
    Ok(())
}

struct Pidl(*mut ITEMIDLIST);

impl Drop for Pidl {
    fn drop(&mut self) {
        unsafe { CoTaskMemFree(Some(self.0.cast())) }
    }
}

impl Pidl {
    unsafe fn local_directory(&self) -> bool {
        let mut path = [0u16; 260];
        if !SHGetPathFromIDListW(self.0, &mut path).as_bool() || path[1] != b':' as u16
            || path[2] != b'\\' as u16 || path[3] == 0 {
            return false;
        }
        let root = [path[0], path[1], path[2], 0];
        // 仅处理固定磁盘上的普通目录，排除盘根、网络路径及虚拟视图。
        GetDriveTypeW(PCWSTR(root.as_ptr())) == 3
    }
}

unsafe fn current_folder(browser: &IShellBrowser) -> Result<Pidl> {
    let view: IFolderView = browser.QueryActiveShellView()?.cast()?;
    let folder: IPersistFolder2 = view.GetFolder()?;
    Ok(Pidl(folder.GetCurFolder()?))
}

unsafe fn wait_for(browser: &IShellBrowser, target: &Pidl, from: &Pidl) -> bool {
    for _ in 0..80 {
        sleep(Duration::from_millis(30));
        if let Ok(now) = current_folder(browser) {
            if ILIsEqual(now.0, target.0).as_bool() {
                return true;
            }
            // 用户已导航到其他位置时，不强行覆盖。
            if !ILIsEqual(now.0, from.0).as_bool() {
                return false;
            }
        }
    }
    false
}

unsafe fn idle_active_tab(hwnd: HWND) -> bool {
    let root = GetAncestor(hwnd, GA_ROOT);
    let mut name = [0u16; 64];
    let n = GetClassNameW(root, &mut name) as usize;
    if &name[..n] != w!("CabinetWClass").as_wide() || IsIconic(root).as_bool()
        || !IsWindowVisible(hwnd).as_bool() || IsHungAppWindow(root).as_bool() {
        return false;
    }
    let Ok(tab) = FindWindowExW(root, None, w!("ShellTabWindowClass"), None) else {
        return false;
    };
    let mut info = GUITHREADINFO {
        cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    IsChild(tab, hwnd).as_bool()
        && GetGUIThreadInfo(GetWindowThreadProcessId(hwnd, None), &mut info).is_ok()
        && info.hwndCaret.is_invalid() && info.hwndCapture.is_invalid() && info.flags.0 == 0
        && FindWindowExW(hwnd, None, w!("Edit"), None).is_err()
}

// 只在内存中采样文件列表，不读取文件、保存截图或依赖屏幕坐标。
unsafe fn opposite_background(hwnd: HWND, dark: bool) -> bool {
    let mut rect = RECT::default();
    if GetClientRect(hwnd, &mut rect).is_err() || rect.right < 160 || rect.bottom < 120
        || i64::from(rect.right) * i64::from(rect.bottom) > 16_000_000 {
        return false;
    }
    let dc = GetDC(hwnd);
    if dc.is_invalid() {
        return false;
    }
    let mem = CreateCompatibleDC(dc);
    let bitmap = CreateCompatibleBitmap(dc, rect.right, rect.bottom);
    let old = SelectObject(mem, bitmap);
    let mut colors = [u32::MAX; 72];
    if !old.is_invalid() && PrintWindow(hwnd, mem, 2).as_bool() {
        for x in 1..=9 {
            for y in 2..=9 {
                colors[((x - 1) * 8 + y - 2) as usize] =
                    GetPixel(mem, rect.right * x / 10, rect.bottom * y / 10).0;
            }
        }
    }
    let _ = SelectObject(mem, old);
    let _ = DeleteObject(bitmap);
    let _ = DeleteDC(mem);
    ReleaseDC(hwnd, dc);
    stale_colors(&colors, dark)
}

// 只认实测的系统默认底色。未知配色、混合内容及采样失败时不导航。
fn stale_colors(colors: &[u32; 72], dark: bool) -> bool {
    let old = if dark { 0xffffff } else { 0x191919 };
    colors.iter().filter(|&&color| color == old).count() >= 45
}

#[cfg(test)]
mod tests {
    use super::stale_colors;

    #[test]
    fn only_opposite_default_background_needs_repair() {
        let white = [0xffffff; 72];
        let black = [0x191919; 72];
        assert!(stale_colors(&white, true));
        assert!(!stale_colors(&white, false));
        assert!(stale_colors(&black, false));
        assert!(!stale_colors(&black, true));
    }

    #[test]
    fn skip_inconclusive_samples() {
        let mut colors = [u32::MAX; 72];
        colors[..44].fill(0xffffff);
        assert!(!stale_colors(&colors, true));
        assert!(!stale_colors(&[0x202020; 72], false));
    }
}
