namespace MinusOne.Models;

public sealed class WidgetInstance
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..8];
    public string TypeId { get; set; } = string.Empty;
    public WidgetSize Size { get; set; } = WidgetSize.Small;
    public int Order { get; set; }
    public Dictionary<string, string> Config { get; set; } = new();
}

public enum PinMode
{
    /// <summary>Auto-hide floating slide-out drawer.</summary>
    Floating,
    /// <summary>Pinned on desktop layer (above wallpaper, below normal windows, immune to Win+D).</summary>
    DesktopLayer,
    /// <summary>Pinned on top of desktop (always visible on the right edge).</summary>
    AlwaysOnTop
}

public enum ThemeMode
{
    Dark,
    Light,
    System
}

public sealed class AppSettings
{
    /// <summary>配置架构版本，用于一次性视觉/默认值迁移（见 App.OnStartup）。</summary>
    public int ConfigVersion { get; set; }

    public int Columns { get; set; } = 3;
    public ThemeMode Theme { get; set; } = ThemeMode.System;
    /// <summary>旧版三选一固定模式（仅保留用于老配置文件 v1->v2 迁移兼容）。</summary>
    public PinMode PinMode { get; set; } = PinMode.Floating;
    /// <summary>桌面始终显示：开启后组件窗口常驻桌面底层（Win+D 不隐藏）。</summary>
    public bool DesktopAlwaysVisible { get; set; } = true;
    /// <summary>右侧浮动显示：开启后，若组件窗口未显示或被其他窗口遮挡，鼠标移至屏幕右边缘自动滑出。</summary>
    public bool RightEdgeFloatEnabled { get; set; } = true;
    public int HoverTriggerDelayMs { get; set; } = 120;
    public bool GameModeEnabled { get; set; } = true;
    // 默认与设计稿一致：无面板底板，卡片直接浮在桌面上（关闭则显示奶白玻璃底板）
    public bool TransparentBackground { get; set; } = true;
    public bool AutoHideOnMouseLeave { get; set; } = true;
    /// <summary>小组件背景透明（兼容旧布尔字段）：WidgetTransparency &gt; 0 时为 true。</summary>
    public bool WidgetTransparent { get; set; }
    /// <summary>小组件透明背景百分比（0~100）：0 表示关闭透明（实色卡片），1~100 越大越透明。</summary>
    public int WidgetTransparency { get; set; } = 0;
    /// <summary>天气小组件当前选中的城市 Location ID（默认上海 101020100）。</summary>
    public string WeatherLocationId { get; set; } = "101020100";
    public string WeatherCityName { get; set; } = "上海";
    public string WeatherParentCity { get; set; } = "上海";
    /// <summary>自动更新检查频率（小时）：1 = 1小时（默认），12 = 12小时，24 = 1天。</summary>
    public int UpdateCheckIntervalHours { get; set; } = 1;

    /// <summary>全局通知总开关（默认开启）。</summary>
    public bool NotificationsEnabled { get; set; } = true;
    /// <summary>全局通知弹出位置："TopRight"（右上角，默认）或 "BottomRight"（右下角）。</summary>
    public string NotificationPosition { get; set; } = "TopRight";
    /// <summary>全局通知停留时长（秒）：0~30 表示秒数，31 表示手动关闭（默认 5 秒）。</summary>
    public int NotificationDurationSeconds { get; set; } = 5;
    /// <summary>全局通知是否显示详细正文（默认开启；关闭时隐藏具体事项文字）。</summary>
    public bool NotificationShowDetails { get; set; } = true;

    public List<WidgetInstance> Widgets { get; set; } = new();

    public static AppSettings CreateDefault() => new()
    {
        ConfigVersion = 5,
        Columns = 3,
        Theme = ThemeMode.System,
        PinMode = PinMode.DesktopLayer,
        DesktopAlwaysVisible = true,
        RightEdgeFloatEnabled = true,
        HoverTriggerDelayMs = 120,
        GameModeEnabled = true,
        TransparentBackground = true,
        AutoHideOnMouseLeave = true,
        WidgetTransparent = false,
        WidgetTransparency = 0,
        UpdateCheckIntervalHours = 1,
        NotificationsEnabled = true,
        NotificationPosition = "TopRight",
        NotificationDurationSeconds = 5,
        NotificationShowDetails = true,
        // Composition mirrors design/index.html (11 cards, 3-column layout)
        Widgets = new List<WidgetInstance>
        {
            new() { Id = "w-clock", TypeId = "clock", Size = WidgetSize.Small, Order = 0 },
            new() { Id = "w-weather", TypeId = "weather", Size = WidgetSize.Medium, Order = 1 },
            new() { Id = "w-sysmon", TypeId = "sysmon", Size = WidgetSize.Medium, Order = 2 },
            new() { Id = "w-calendar", TypeId = "calendar", Size = WidgetSize.Small, Order = 3 },
            new() { Id = "w-music", TypeId = "plugin.music", Size = WidgetSize.Medium, Order = 4 },
            new() { Id = "w-battery", TypeId = "battery", Size = WidgetSize.Small, Order = 5 },
            new() { Id = "w-photos", TypeId = "plugin.photos", Size = WidgetSize.Large, Order = 6 },
            new() { Id = "w-focus", TypeId = "focus", Size = WidgetSize.Small, Order = 7 },
            new() { Id = "w-shortcuts", TypeId = "plugin.shortcuts", Size = WidgetSize.Small, Order = 8 },
            new() { Id = "w-reminders", TypeId = "plugin.reminders", Size = WidgetSize.Medium, Order = 9 },
            new() { Id = "w-notes", TypeId = "notes", Size = WidgetSize.Medium, Order = 10 },
        }
    };
}

public sealed class LicenseStatus
{
    public bool IsPro { get; set; }
    public string? ActivationCode { get; set; }
    public string PlanName { get; set; } = "免费版";
    public DateTimeOffset? ActivatedAt { get; set; }

    /// <summary>令牌序列号，形如 A7K2-9F3D，用于对账与吊销。</summary>
    public string? Serial { get; set; }

    /// <summary>兑换截止时间（激活窗口的终点），null 表示不限。</summary>
    public DateTimeOffset? RedeemDeadline { get; set; }

    /// <summary>生效时间（兑换窗口的起点），null 表示立即生效。</summary>
    public DateTimeOffset? EffectiveFrom { get; set; }

    /// <summary>激活后有效天数，0 表示永久。</summary>
    public int TermDays { get; set; }

    public bool HasThemes { get; set; }
    public bool HasAllColumns { get; set; }
    public bool HasAllPlugins { get; set; }

    /// <summary>未激活/失效时的原因说明，供界面展示。</summary>
    public string? Message { get; set; }
}
