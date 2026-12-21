using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Shift.Core.Agents;

namespace Shift.Core.Providers;

public sealed record ModelRef(string ProviderId, string Model);

/// <param name="SearchFirst">For small models: search the web before answering a factual question, because small models often do not know and do not say so.</param>
public sealed record LightweightSettings(bool SearchFirst, IReadOnlyList<ModelRef> Models);

public sealed record CatalogModel(string Name, string Label, string Size, string Note, bool Recommended);

public sealed record PullState(string Model, string Status, long Completed, long Total, bool Done, string? Error, DateTimeOffset StartedAt);

public sealed record LocalModelStatus(
    bool OllamaRunning, string? OllamaVersion, string OllamaUrl,
    IReadOnlyList<string> Installed, IReadOnlyList<PullState> Pulls,
    IReadOnlyList<CatalogModel> Catalog, LightweightSettings Settings);

/// <summary>
/// Downloads small models through the user's own Ollama (Shift bundles no model and no runtime) and remembers which models
/// are "lightweight", so the assistant can check the web before answering from a small model's memory.
/// Only a local or private-network Ollama is ever contacted.
/// </summary>
public sealed class LocalModelService
{
    public const string DefaultOllama = "http://127.0.0.1:11434";

    /// <summary>Sizes are approximate download sizes from the Ollama library at the time of writing.</summary>
    public static IReadOnlyList<CatalogModel> Catalog { get; } =
    [
        // Everyday chat and agent work.
        new("qwen2.5:1.5b", "Light, general purpose", "about 1 GB", "Good everyday answers for its size and it can call tools. A sensible first choice for small computers.", true),
        new("qwen3.5:4b", "General, for most laptops", "about 3 GB", "A small modern model for everyday chat on computers with no graphics card. Needs about 6 GB of free memory.", false),
        new("qwen3.5:9b", "General, for 8 GB graphics cards", "about 6.6 GB", "A strong everyday model for a computer with 16 GB of memory or an 8 GB graphics card.", false),
        new("gpt-oss:20b", "Strong, for 16 GB computers", "about 14 GB", "Reasoning model that can use tools, with a long memory. Free to use (Apache 2.0). Needs about 16 GB of free memory.", false),
        // Writing code.
        new("devstral-small-2", "Coding, for 16 GB computers", "about 15 GB", "Built for coding agents that edit files and run commands. Needs a computer with 16 GB or more of free memory.", false),
        // Looking at pictures.
        new("qwen3-vl:4b", "Pictures, light", "about 3.3 GB", "Describes and reads images, charts and screenshots. Runs on a computer with 8 GB of memory.", false),
        new("qwen3-vl:8b", "Pictures, better", "about 6.1 GB", "More accurate at reading images and documents. Fits a 12 GB graphics card.", false),
        // Older and smaller choices, kept for slow computers.
        new("qwen2.5:0.5b", "Tiny", "about 0.4 GB", "Runs almost anywhere, but it is weak: expect simple answers and mistakes.", false),
        new("qwen3:4b", "Better, for most laptops", "about 2.5 GB", "A clear step up in answers and tool use; needs about 6 GB of free memory.", false),
        new("qwen3:8b", "Strong, for 16 GB computers", "about 5 GB", "A strong local choice for agent work; needs about 8 GB of free memory and runs slowly without a graphics card.", false),
        new("llama3.2:3b", "Balanced", "about 2 GB", "Noticeably better than the light one; needs about 4 GB of free memory.", false),
        new("gemma2:2b", "Light, writing", "about 1.6 GB", "Pleasant for writing and summaries. No tool calling, so it cannot edit files or search by itself; Shift still checks the web for it.", false),
    ];

    private static readonly Regex NamePattern = new(@"^[a-z0-9][a-z0-9._-]{0,60}(/[a-z0-9][a-z0-9._-]{0,60})?(:[A-Za-z0-9._-]{1,40})?$", RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));
    private static readonly Regex SizeInName = new(@"(?<![\d.])(\d+(?:\.\d+)?)b(?![a-z])", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private readonly ProviderService _providers;
    private readonly string _file;
    private readonly HttpClient _http = new() { Timeout = Timeout.InfiniteTimeSpan };
    private readonly object _lock = new();
    private readonly Dictionary<string, (PullState State, CancellationTokenSource Cts)> _pulls = new();
    private LightweightSettings _settings;

    public LocalModelService(ShiftPaths paths, ProviderService providers)
    {
        _providers = providers;
        _file = paths.File("lightweight.json");
        _settings = Load();
    }

    public LightweightSettings Settings { get { lock (_lock) return _settings; } }

    private LightweightSettings Load()
    {
        try
        {
            if (File.Exists(_file))
                return JsonSerializer.Deserialize<LightweightSettings>(File.ReadAllText(_file), Json) ?? new(true, []);
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
        return new(true, []);
    }

    private void Save(LightweightSettings s)
    {
        lock (_lock)
        {
            var tmp = _file + ".tmp";
            File.WriteAllText(tmp, JsonSerializer.Serialize(s, Json));
            File.Move(tmp, _file, overwrite: true);
            _settings = s;
        }
    }

    public LightweightSettings SetSearchFirst(bool on)
    {
        var s = Settings with { SearchFirst = on };
        Save(s);
        return s;
    }

    /// <summary>A model counts as small if it was downloaded here or its name says 4 billion parameters or fewer (for example llama3.2:1b).</summary>
    public bool IsLightweight(string providerId, string model)
    {
        if (Settings.Models.Any(m => m.ProviderId == providerId && m.Model == model)) return true;
        try
        {
            var match = SizeInName.Match(model);
            return match.Success && double.TryParse(match.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture, out var b) && b > 0 && b <= 4;
        }
        catch (RegexMatchTimeoutException) { return false; }
    }

    public static bool ValidName(string name)
    {
        try { return NamePattern.IsMatch(name); } catch (RegexMatchTimeoutException) { return false; }
    }

    private async Task<string> OllamaBaseAsync(CancellationToken ct)
    {
        var existing = (await _providers.ListAsync(ct)).FirstOrDefault(p => p.Kind == ProviderKind.Ollama);
        var url = existing?.BaseUrl ?? DefaultOllama + "/v1";
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https") || !HostPolicy.IsLocalOrPrivate(uri.Host))
            throw new AgentException("invalid", "Downloads only work with an Ollama on this computer or your local network.");
        var trimmed = uri.GetLeftPart(UriPartial.Authority) + uri.AbsolutePath.TrimEnd('/');
        return trimmed.EndsWith("/v1", StringComparison.Ordinal) ? trimmed[..^3] : trimmed;
    }

    public async Task<LocalModelStatus> StatusAsync(CancellationToken ct = default)
    {
        var baseUrl = await OllamaBaseAsync(ct);
        string? version = null;
        var installed = new List<string>();
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromSeconds(3));
            using var v = await _http.GetAsync(baseUrl + "/api/version", cts.Token);
            if (v.IsSuccessStatusCode)
            {
                using var doc = JsonDocument.Parse(await v.Content.ReadAsStringAsync(cts.Token));
                version = doc.RootElement.TryGetProperty("version", out var ve) ? ve.GetString() : "unknown";
                using var t = await _http.GetAsync(baseUrl + "/api/tags", cts.Token);
                if (t.IsSuccessStatusCode)
                {
                    using var tags = JsonDocument.Parse(await t.Content.ReadAsStringAsync(cts.Token));
                    if (tags.RootElement.TryGetProperty("models", out var arr) && arr.ValueKind == JsonValueKind.Array)
                        foreach (var m in arr.EnumerateArray())
                            if (m.TryGetProperty("name", out var n) && n.GetString() is { } name) installed.Add(name);
                }
            }
        }
        catch (Exception e) when ((e is HttpRequestException or OperationCanceledException or JsonException) && !ct.IsCancellationRequested) { version = null; }
        List<PullState> pulls;
        lock (_lock) pulls = _pulls.Values.Select(p => p.State).OrderByDescending(p => p.StartedAt).Take(8).ToList();
        return new LocalModelStatus(version is not null, version, baseUrl, installed, pulls, Catalog, Settings);
    }

    /// <summary>Starts a background download. Progress is read with <see cref="StatusAsync"/>.</summary>
    public async Task<PullState> StartPullAsync(string model, CancellationToken ct = default)
    {
        model = model.Trim();
        if (!ValidName(model)) throw new AgentException("invalid", "That does not look like an Ollama model name, for example qwen2.5:1.5b.");
        var status = await StatusAsync(ct);
        if (!status.OllamaRunning)
            throw new AgentException("ollama_not_running", "Ollama is not running on this computer. Install it from ollama.com, start it, then try again.");
        var state = new PullState(model, "starting", 0, 0, false, null, DateTimeOffset.UtcNow);
        var cts = new CancellationTokenSource();
        lock (_lock)
        {
            if (_pulls.TryGetValue(model, out var cur) && !cur.State.Done && cur.State.Error is null && cur.State.Status != "cancelled")
                throw new AgentException("conflict", "That model is already downloading.");
            _pulls[model] = (state, cts);
        }
        _ = Task.Run(() => PullAsync(status.OllamaUrl, model, cts.Token));
        return state;
    }

    public bool CancelPull(string model)
    {
        lock (_lock)
        {
            if (!_pulls.TryGetValue(model, out var p) || p.State.Done) return false;
            p.Cts.Cancel();
            return true;
        }
    }

    private void Update(string model, Func<PullState, PullState> f)
    {
        lock (_lock)
            if (_pulls.TryGetValue(model, out var p)) _pulls[model] = (f(p.State), p.Cts);
    }

    private async Task PullAsync(string baseUrl, string model, CancellationToken ct)
    {
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, baseUrl + "/api/pull")
            {
                Content = new StringContent(JsonSerializer.Serialize(new { model, stream = true }), Encoding.UTF8, "application/json"),
            };
            using var resp = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!resp.IsSuccessStatusCode) { Update(model, s => s with { Error = $"Ollama answered {(int)resp.StatusCode}." }); return; }
            using var reader = new StreamReader(await resp.Content.ReadAsStreamAsync(ct));
            while (await reader.ReadLineAsync(ct) is { } line)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                using var doc = JsonDocument.Parse(line);
                var root = doc.RootElement;
                if (root.TryGetProperty("error", out var err))
                {
                    Update(model, s => s with { Error = err.GetString() ?? "Download failed." });
                    return;
                }
                var status = root.TryGetProperty("status", out var st) ? st.GetString() ?? "" : "";
                var total = root.TryGetProperty("total", out var tt) && tt.TryGetInt64(out var tv) ? tv : 0;
                var done = root.TryGetProperty("completed", out var cc) && cc.TryGetInt64(out var cv) ? cv : 0;
                Update(model, s => s with { Status = status.Length > 60 ? status[..60] : status, Total = total > 0 ? total : s.Total, Completed = total > 0 ? done : s.Completed });
                if (status == "success")
                {
                    await RegisterAsync(model);
                    Update(model, s => s with { Done = true, Status = "success" });
                    return;
                }
            }
            Update(model, s => s.Done ? s : s with { Error = "The download ended before it finished. Try again; it resumes where it stopped." });
        }
        catch (OperationCanceledException) { Update(model, s => s with { Status = "cancelled" }); }
        catch (Exception e) when (e is HttpRequestException or IOException or JsonException)
        {
            Update(model, s => s with { Error = "The download stopped: " + e.Message });
        }
    }

    /// <summary>After a successful download: make sure an Ollama provider exists and remember the model as lightweight.</summary>
    private async Task RegisterAsync(string model)
    {
        var existing = (await _providers.ListAsync()).FirstOrDefault(p => p.Kind == ProviderKind.Ollama);
        var id = existing?.Id ?? (await _providers.UpsertAsync("ollama", ProviderKind.Ollama, null, null, null)).Id;
        var s = Settings;
        if (!s.Models.Any(m => m.ProviderId == id && m.Model == model))
            Save(s with { Models = s.Models.Append(new ModelRef(id, model)).ToList() });
    }
}
