using System.Globalization;
using System.Net.Http;
using System.Text.Json;

namespace MinusOne.Services;

public sealed record WeatherCityItem(
    string Id,
    string Name,
    string Adm2,
    string Adm1,
    string Country,
    string Lat,
    string Lon);

public sealed record WeatherHourlyItem(
    string FxTime,
    int Temp,
    string Icon,
    string Text,
    int Pop,
    int Humidity,
    string WindDir,
    string WindScale);

public sealed record WeatherDailyItem(
    string FxDate,
    int TempMax,
    int TempMin,
    string IconDay,
    string TextDay,
    string IconNight,
    string TextNight,
    string WindDirDay,
    string WindScaleDay,
    int Humidity,
    int UvIndex,
    string Sunrise,
    string Sunset,
    double Precip,
    int Vis);

public sealed record WeatherCurrentItem(
    int Temp,
    string Icon,
    string Text,
    int Pop,
    int Humidity,
    string WindDir,
    string WindScale);

public sealed class WeatherSnapshot
{
    public string LocationId { get; set; } = "101020100";
    public string CityName { get; set; } = "上海";
    public string Adm2 { get; set; } = "上海";
    public string UpdateTime { get; set; } = string.Empty;
    public long FetchedUnixMs { get; set; }
    public WeatherCurrentItem Current { get; set; } = new(24, "100", "晴", 0, 60, "东南风", "1-3");
    public List<WeatherHourlyItem> Hourly { get; set; } = new();
    public List<WeatherDailyItem> Daily { get; set; } = new();
}

/// <summary>
/// Lightweight weather client backed by weatheroffer.com (city / daily / hourly) with 30-minute local disk cache
/// in Data\weather-cache.json so startup is instant (0ms) and offline sessions fall back gracefully.
/// </summary>
public sealed class WeatherService
{
    private const string CacheFileName = @"Widgets\weather\cache\weather-cache.json";
    private const string LegacyCacheFileName = "weather-cache.json";
    private const string BaseUrl = "https://weatheroffer.com/api/weather";
    private static readonly TimeSpan RefreshInterval = TimeSpan.FromMinutes(30);

    private static readonly HttpClient Http = CreateHttpClient();

    private readonly IStorageService _storage;
    private readonly SemaphoreSlim _refreshLock = new(1, 1);
    private WeatherSnapshot? _cached;
    private DateTimeOffset _lastAttemptUtc = DateTimeOffset.MinValue;

    public WeatherService(IStorageService storage)
    {
        _storage = storage;
        _cached = _storage.LoadSync<WeatherSnapshot>(CacheFileName)
                  ?? _storage.LoadSync<WeatherSnapshot>(LegacyCacheFileName);
    }

    private static HttpClient CreateHttpClient()
    {
        var client = new HttpClient
        {
            Timeout = TimeSpan.FromSeconds(10)
        };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("MinusOne/0.2");
        client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
        return client;
    }

    public WeatherSnapshot? GetCachedSnapshot(string locationId)
    {
        if (_cached is not null && string.Equals(_cached.LocationId, locationId, StringComparison.OrdinalIgnoreCase))
        {
            return _cached;
        }
        return null;
    }

    public bool NeedsRefresh(string locationId)
    {
        if (DateTimeOffset.UtcNow - _lastAttemptUtc < TimeSpan.FromMinutes(2))
            return false;

        if (_cached is null || !string.Equals(_cached.LocationId, locationId, StringComparison.OrdinalIgnoreCase))
            return true;

        var age = DateTimeOffset.UtcNow - DateTimeOffset.FromUnixTimeMilliseconds(_cached.FetchedUnixMs);
        return age >= RefreshInterval;
    }

    public async Task<IReadOnlyList<WeatherCityItem>> SearchCitiesAsync(string query)
    {
        if (string.IsNullOrWhiteSpace(query))
            return Array.Empty<WeatherCityItem>();

        try
        {
            var url = $"{BaseUrl}/city?location={Uri.EscapeDataString(query.Trim())}&lang=zh";
            using var resp = await Http.GetAsync(url);
            if (!resp.IsSuccessStatusCode)
                return Array.Empty<WeatherCityItem>();

            await using var stream = await resp.Content.ReadAsStreamAsync();
            using var doc = await JsonDocument.ParseAsync(stream);
            var root = doc.RootElement;
            if (GetInt(root, "code") != 0 ||
                !root.TryGetProperty("data", out var data) ||
                data.ValueKind != JsonValueKind.Object ||
                !data.TryGetProperty("list", out var list) ||
                list.ValueKind != JsonValueKind.Array)
            {
                return Array.Empty<WeatherCityItem>();
            }

            var results = new List<WeatherCityItem>();
            foreach (var item in list.EnumerateArray())
            {
                var id = GetStr(item, "id");
                var name = GetStr(item, "name");
                if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(name))
                    continue;

                results.Add(new WeatherCityItem(
                    id,
                    name,
                    GetStr(item, "adm2"),
                    GetStr(item, "adm1"),
                    GetStr(item, "country"),
                    GetStr(item, "lat"),
                    GetStr(item, "lon")));

                if (results.Count >= 8)
                    break;
            }
            return results;
        }
        catch
        {
            return Array.Empty<WeatherCityItem>();
        }
    }

    public async Task<WeatherSnapshot?> GetWeatherAsync(string locationId, string cityName, string adm2, bool force = false)
    {
        if (string.IsNullOrWhiteSpace(locationId))
            locationId = "101020100";

        if (!force && !NeedsRefresh(locationId) && _cached is not null)
            return _cached;

        await _refreshLock.WaitAsync();
        try
        {
            if (!force && !NeedsRefresh(locationId) && _cached is not null)
                return _cached;

            _lastAttemptUtc = DateTimeOffset.UtcNow;

            var escLoc = Uri.EscapeDataString(locationId.Trim());
            var dailyTask = Http.GetStringAsync($"{BaseUrl}/daily?location={escLoc}&lang=zh");
            var hourlyTask = Http.GetStringAsync($"{BaseUrl}/hourly?location={escLoc}&lang=zh");

            await Task.WhenAll(dailyTask, hourlyTask);

            using var dailyDoc = JsonDocument.Parse(await dailyTask);
            using var hourlyDoc = JsonDocument.Parse(await hourlyTask);

            var dailyRoot = dailyDoc.RootElement;
            var hourlyRoot = hourlyDoc.RootElement;

            if (GetInt(dailyRoot, "code") != 0 || GetInt(hourlyRoot, "code") != 0)
            {
                return GetCachedSnapshot(locationId);
            }

            var dailyData = dailyRoot.GetProperty("data");
            var hourlyData = hourlyRoot.GetProperty("data");

            var dailyList = new List<WeatherDailyItem>();
            if (dailyData.TryGetProperty("daily", out var dArr) && dArr.ValueKind == JsonValueKind.Array)
            {
                foreach (var d in dArr.EnumerateArray())
                {
                    dailyList.Add(new WeatherDailyItem(
                        GetStr(d, "fxDate"),
                        GetInt(d, "tempMax", 24),
                        GetInt(d, "tempMin", 16),
                        GetStr(d, "iconDay", "100"),
                        GetStr(d, "textDay", "晴"),
                        GetStr(d, "iconNight", "150"),
                        GetStr(d, "textNight", "晴"),
                        GetStr(d, "windDirDay", "微风"),
                        GetStr(d, "windScaleDay", "1-3"),
                        GetInt(d, "humidity", 60),
                        GetInt(d, "uvIndex", 3),
                        GetStr(d, "sunrise", "06:30"),
                        GetStr(d, "sunset", "18:00"),
                        GetDouble(d, "precip"),
                        GetInt(d, "vis", 20)));
                }
            }

            var hourlyList = new List<WeatherHourlyItem>();
            if (hourlyData.TryGetProperty("hourly", out var hArr) && hArr.ValueKind == JsonValueKind.Array)
            {
                foreach (var h in hArr.EnumerateArray())
                {
                    hourlyList.Add(new WeatherHourlyItem(
                        GetStr(h, "fxTime"),
                        GetInt(h, "temp", 22),
                        GetStr(h, "icon", "100"),
                        GetStr(h, "text", "晴"),
                        GetInt(h, "pop", 0),
                        GetInt(h, "humidity", 60),
                        GetStr(h, "windDir", "微风"),
                        GetStr(h, "windScale", "1-3")));

                    if (hourlyList.Count >= 12)
                        break;
                }
            }

            WeatherCurrentItem current;
            if (hourlyList.Count > 0)
            {
                var h0 = hourlyList[0];
                current = new WeatherCurrentItem(
                    h0.Temp,
                    h0.Icon,
                    h0.Text,
                    h0.Pop,
                    h0.Humidity,
                    h0.WindDir,
                    h0.WindScale);
            }
            else if (dailyList.Count > 0)
            {
                var d0 = dailyList[0];
                current = new WeatherCurrentItem(
                    d0.TempMax,
                    d0.IconDay,
                    d0.TextDay,
                    0,
                    d0.Humidity,
                    d0.WindDirDay,
                    d0.WindScaleDay);
            }
            else
            {
                return GetCachedSnapshot(locationId);
            }

            var snapshot = new WeatherSnapshot
            {
                LocationId = locationId.Trim(),
                CityName = string.IsNullOrWhiteSpace(cityName) ? "上海" : cityName.Trim(),
                Adm2 = adm2?.Trim() ?? string.Empty,
                UpdateTime = GetStr(hourlyData, "updateTime", GetStr(dailyData, "updateTime")),
                FetchedUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                Current = current,
                Hourly = hourlyList,
                Daily = dailyList
            };

            _cached = snapshot;
            await _storage.SaveAsync(CacheFileName, snapshot);
            return snapshot;
        }
        catch
        {
            return GetCachedSnapshot(locationId);
        }
        finally
        {
            _refreshLock.Release();
        }
    }

    private static string GetStr(JsonElement el, string prop, string fallback = "")
    {
        if (!el.TryGetProperty(prop, out var v)) return fallback;
        return v.ValueKind switch
        {
            JsonValueKind.String => v.GetString() ?? fallback,
            JsonValueKind.Number => v.GetRawText(),
            _ => fallback
        };
    }

    private static int GetInt(JsonElement el, string prop, int fallback = 0)
    {
        if (!el.TryGetProperty(prop, out var v)) return fallback;
        if (v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out int n)) return n;
        if (v.ValueKind == JsonValueKind.String && int.TryParse(v.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out int s)) return s;
        return fallback;
    }

    private static double GetDouble(JsonElement el, string prop, double fallback = 0)
    {
        if (!el.TryGetProperty(prop, out var v)) return fallback;
        if (v.ValueKind == JsonValueKind.Number && v.TryGetDouble(out double d)) return d;
        if (v.ValueKind == JsonValueKind.String && double.TryParse(v.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out double s)) return s;
        return fallback;
    }
}
