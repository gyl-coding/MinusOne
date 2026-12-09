namespace MinusOne.Widgets;

public sealed record WidgetDefinition(
    string TypeId,
    string DisplayName,
    string Description,
    WidgetSize DefaultSize,
    bool IsPlugin = false,
    bool IsProOnly = false);

public static class WidgetCatalog
{
    public static readonly IReadOnlyList<WidgetDefinition> BuiltIn =
    [
        new("clock", "时钟", "实时数字时钟与日期星期", WidgetSize.Small),
        new("weather", "天气", "简洁渐变天气卡片与温差", WidgetSize.Medium),
        new("sysmon", "系统占用", "零驱动 CPU、内存环形表与实时网速", WidgetSize.Medium),
        new("calendar", "日历", "当月迷你日历与今日高亮", WidgetSize.Small),
        new("battery", "电量", "电池余量环与预计续航时间", WidgetSize.Small),
        new("focus", "专注计时", "交互式番茄钟（点击开始/暂停）", WidgetSize.Small),
        new("notes", "备忘录", "桌面便签，自动保存到本地", WidgetSize.Medium)
    ];
}
