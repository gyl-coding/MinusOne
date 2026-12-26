use std::cell::RefCell;
use windows::{
    core::{implement, Interface, Result, GUID, HSTRING, PCWSTR},
    Foundation::{Collections::IIterable, IPropertyValue, PropertyValue, Numerics::{Vector2, Vector3}},
    Graphics::Effects::{IGraphicsEffect, IGraphicsEffectSource, IGraphicsEffectSource_Impl, IGraphicsEffect_Impl},
    System::{DispatcherQueue, DispatcherQueueController},
    UI::Composition::{Desktop::DesktopWindowTarget, *},
    Win32::{
        Foundation::{HWND, E_INVALIDARG},
        Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_USE_HOSTBACKDROPBRUSH},
        System::WinRT::{
            Composition::ICompositorDesktopInterop,
            Graphics::Direct2D::{IGraphicsEffectD2D1Interop, IGraphicsEffectD2D1Interop_Impl, GRAPHICS_EFFECT_PROPERTY_MAPPING, GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT},
            CreateDispatcherQueueController, DispatcherQueueOptions, DQTAT_COM_NONE, DQTYPE_THREAD_CURRENT,
        },
    },
};

// 描述 Direct2D 高斯模糊，合成器在窗口背后取样，不读取或保存桌面像素。
#[implement(IGraphicsEffect, IGraphicsEffectSource, IGraphicsEffectD2D1Interop)]
struct Gaussian {
    source: IGraphicsEffectSource,
}
impl IGraphicsEffectSource_Impl for Gaussian_Impl {}
impl IGraphicsEffect_Impl for Gaussian_Impl {
    fn Name(&self) -> Result<HSTRING> { Ok("Blur".into()) }
    fn SetName(&self, _: &HSTRING) -> Result<()> { Ok(()) }
}
impl IGraphicsEffectD2D1Interop_Impl for Gaussian_Impl {
    fn GetEffectId(&self) -> Result<GUID> {
        Ok(GUID::from_u128(0x1feb6d69_2fe6_4ac9_8c58_1d7f93e7a6a5))
    }
    fn GetNamedPropertyMapping(&self, name: &PCWSTR, index: *mut u32, mapping: *mut GRAPHICS_EFFECT_PROPERTY_MAPPING) -> Result<()> {
        if name.is_null() || index.is_null() || mapping.is_null() {
            return Err(E_INVALIDARG.into());
        }
        // 合成器提供以零结尾的属性名和两个可写输出指针。
        unsafe {
            if name.as_wide() != windows_core::w!("Sigma").as_wide() {
                return Err(E_INVALIDARG.into());
            }
            *index = 0;
            *mapping = GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT;
        }
        Ok(())
    }
    fn GetPropertyCount(&self) -> Result<u32> { Ok(3) }
    fn GetProperty(&self, i: u32) -> Result<IPropertyValue> {
        match i {
            0 => PropertyValue::CreateSingle(0.0)?.cast(),
            // 平衡质量，边缘使用硬边界以免出现黑边。
            1 | 2 => PropertyValue::CreateUInt32(1)?.cast(),
            _ => Err(E_INVALIDARG.into()),
        }
    }
    fn GetSource(&self, i: u32) -> Result<IGraphicsEffectSource> {
        if i != 0 { return Err(E_INVALIDARG.into()); }
        Ok(self.source.clone())
    }
    fn GetSourceCount(&self) -> Result<u32> { Ok(1) }
}

struct Layer {
    compositor: Compositor,
    root: ContainerVisual,
    cards: Vec<(SpriteVisual, CompositionRoundedRectangleGeometry)>,
    brush: CompositionEffectBrush,
    level: i32,
    _target: DesktopWindowTarget,
    _queue: Option<DispatcherQueueController>,
}

impl Layer {
    fn new(hwnd: HWND) -> Result<Self> {
        let queue = if DispatcherQueue::GetForCurrentThread().is_err() {
            Some(unsafe { CreateDispatcherQueueController(DispatcherQueueOptions {
                dwSize: std::mem::size_of::<DispatcherQueueOptions>() as u32,
                threadType: DQTYPE_THREAD_CURRENT, apartmentType: DQTAT_COM_NONE,
            })? })
        } else { None };
        let enabled = 1i32;
        unsafe { DwmSetWindowAttribute(hwnd, DWMWA_USE_HOSTBACKDROPBRUSH, (&enabled as *const i32).cast(), 4)?; }
        let compositor = Compositor::new()?;
        let interop: ICompositorDesktopInterop = compositor.cast()?;
        let target = unsafe { interop.CreateDesktopWindowTarget(hwnd, false)? };
        let root = compositor.CreateContainerVisual()?;
        target.SetRoot(&root)?;
        let host = compositor.CreateHostBackdropBrush()?;
        let name = HSTRING::from("Backdrop");
        let effect: IGraphicsEffect = Gaussian {
            source: CompositionEffectSourceParameter::Create(&name)?.cast()?,
        }.into();
        let properties = IIterable::<HSTRING>::try_from(vec![HSTRING::from("Blur.Sigma")])?;
        let brush = compositor.CreateEffectFactoryWithProperties(&effect, &properties)?.CreateBrush()?;
        brush.SetSourceParameter(&name, &host)?;
        Ok(Self { compositor, root, cards: vec![], brush, level: 0, _target: target, _queue: queue })
    }

    fn sync(&mut self, level: i32, rects: &[[f32; 5]]) -> Result<()> {
        // 完整坐标已经包含滚动距离，和子区域更新一起提交。
        self.root.SetOffset(Vector3::default())?;
        let c = &self.compositor;
        let children = self.root.Children()?;
        while self.cards.len() > rects.len() {
            if let Some((v, _)) = self.cards.pop() { children.Remove(&v)?; }
        }
        if rects.is_empty() { return Ok(()); }
        if level != self.level {
            // 系统背景画刷自身已有模糊。只调高斯半径会让第一档直接跳到系统强度。
            // 仅混合卡片背后的原画面和模糊画面，前景内容和卡片底色不参与。
            let strength = level as f32 / 100.0;
            self.root.SetOpacity(strength)?;
            self.brush.Properties()?.InsertScalar(&HSTRING::from("Blur.Sigma"), strength * 50.0)?;
            self.level = level;
        }
        for (i, &[x,y,w,h,r]) in rects.iter().enumerate() {
            if i == self.cards.len() {
                let v = c.CreateSpriteVisual()?;
                v.SetBrush(&self.brush)?;
                let geometry = c.CreateRoundedRectangleGeometry()?;
                v.SetClip(&c.CreateGeometricClipWithGeometry(&geometry)?)?;
                children.InsertAtTop(&v)?;
                self.cards.push((v, geometry));
            }
            let (v, geometry) = &self.cards[i];
            let size = Vector2 { X:w, Y:h };
            geometry.SetSize(size)?;
            geometry.SetCornerRadius(Vector2 { X:r, Y:r })?;
            v.SetSize(size)?;
            v.SetOffset(Vector3 { X:x, Y:y, Z:0.0 })?;
        }
        Ok(())
    }
}

// 合成对象与创建它们的主线程绑定。
thread_local! {
    static LAYER: RefCell<Option<Result<Layer>>> = const { RefCell::new(None) };
}

// 使用相对上一次完整布局的绝对位移，不累加滚动增量。
pub fn scroll(offset_y: f32) {
    LAYER.with(|cell| {
        if let Some(Ok(layer)) = cell.borrow().as_ref() {
            let _ = layer.root.SetOffset(Vector3 { X: 0.0, Y: offset_y, Z: 0.0 });
        }
    });
}

pub fn update(hwnd: isize, level: i32, rects: &[[f32;5]]) {
    LAYER.with(|cell| {
        let mut slot = cell.borrow_mut();
        let rects = if level == 0 { &[][..] } else { rects };
        if rects.is_empty() && slot.is_none() { return; }
        let layer = slot.get_or_insert_with(|| {
            let result = Layer::new(HWND(hwnd as _));
            if let Err(err) = &result {
                crate::log::warn(format!("原生模糊初始化失败：强度={level}，区域数={}，{err}", rects.len()));
            }
            result
        });
        if let Ok(layer) = layer {
            if let Err(err) = layer.sync(level, rects) {
                let _ = layer.root.Children().and_then(|v| v.RemoveAll());
                crate::log::warn(format!("原生模糊同步失败：强度={level}，区域数={}，{err}", rects.len()));
                *slot = Some(Err(err));
            }
        }
    });
}
