using MinusOne.Models;

namespace MinusOne.Services;

public interface IThemeService
{
    ThemeMode SelectedMode { get; }
    /// <summary>Resolved effective theme (Dark or Light, never System).</summary>
    ThemeMode EffectiveTheme { get; }
    event EventHandler<ThemeMode>? EffectiveThemeChanged;
    void ApplyTheme(ThemeMode mode);
}
