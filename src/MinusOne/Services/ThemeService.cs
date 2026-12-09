using System.Windows;
using Microsoft.Win32;
using MinusOne.Models;

namespace MinusOne.Services;

public sealed class ThemeService : IThemeService, IDisposable
{
    private const string DarkUri = "Themes/DarkTheme.xaml";
    private const string LightUri = "Themes/LightTheme.xaml";
    private const string PersonalizeKey = @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize";

    public ThemeMode SelectedMode { get; private set; } = ThemeMode.Dark;
    public ThemeMode EffectiveTheme { get; private set; } = ThemeMode.Dark;
    public event EventHandler<ThemeMode>? EffectiveThemeChanged;

    public ThemeService()
    {
        SystemEvents.UserPreferenceChanged += OnUserPreferenceChanged;
    }

    public void ApplyTheme(ThemeMode mode)
    {
        SelectedMode = mode;
        var resolved = mode == ThemeMode.System ? DetectSystemTheme() : mode;
        ApplyResolvedTheme(resolved);
    }

    private void OnUserPreferenceChanged(object? sender, UserPreferenceChangedEventArgs e)
    {
        if (SelectedMode != ThemeMode.System) return;
        if (e.Category is not (UserPreferenceCategory.General or UserPreferenceCategory.Color)) return;

        var app = System.Windows.Application.Current;
        app?.Dispatcher.Invoke(() =>
        {
            var resolved = DetectSystemTheme();
            if (resolved != EffectiveTheme)
            {
                ApplyResolvedTheme(resolved);
            }
        });
    }

    private void ApplyResolvedTheme(ThemeMode resolved)
    {
        EffectiveTheme = resolved;
        var app = System.Windows.Application.Current;
        if (app is null) return;

        var dicts = app.Resources.MergedDictionaries;
        var existing = dicts.FirstOrDefault(d =>
            d.Source is not null &&
            (d.Source.OriginalString.EndsWith(DarkUri, StringComparison.OrdinalIgnoreCase) ||
             d.Source.OriginalString.EndsWith(LightUri, StringComparison.OrdinalIgnoreCase)));

        var targetUri = new Uri(resolved == ThemeMode.Dark ? DarkUri : LightUri, UriKind.Relative);
        var next = new ResourceDictionary { Source = targetUri };

        if (existing is not null)
        {
            var idx = dicts.IndexOf(existing);
            dicts[idx] = next;
        }
        else
        {
            dicts.Add(next);
        }

        EffectiveThemeChanged?.Invoke(this, resolved);
    }

    private static ThemeMode DetectSystemTheme()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(PersonalizeKey, writable: false);
            var val = key?.GetValue("AppsUseLightTheme");
            if (val is int i)
                return i == 0 ? ThemeMode.Dark : ThemeMode.Light;
        }
        catch
        {
            // Default to Dark if registry is unavailable
        }
        return ThemeMode.Dark;
    }

    public void Dispose()
    {
        SystemEvents.UserPreferenceChanged -= OnUserPreferenceChanged;
    }
}
