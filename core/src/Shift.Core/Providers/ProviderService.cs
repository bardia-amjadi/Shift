using System.Text.Json;
using System.Text.RegularExpressions;
using Shift.Core.Secrets;

namespace Shift.Core.Providers;

public interface IProviderStore
{
    Task<IReadOnlyList<ProviderConfig>> ListAsync(CancellationToken ct = default);
    Task<ProviderConfig?> GetAsync(string id, CancellationToken ct = default);
    Task UpsertAsync(ProviderConfig config, CancellationToken ct = default);
    Task<bool> DeleteAsync(string id, CancellationToken ct = default);
}

/// <summary>Provider configuration (no secrets) in providers.json, written atomically.</summary>
public sealed class JsonProviderStore(ShiftPaths paths) : IProviderStore
{
    private readonly SemaphoreSlim _lock = new(1, 1);
    private string FilePath => paths.File("providers.json");

    public async Task<IReadOnlyList<ProviderConfig>> ListAsync(CancellationToken ct = default)
    {
        await _lock.WaitAsync(ct);
        try { return Load(); }
        finally { _lock.Release(); }
    }

    public async Task<ProviderConfig?> GetAsync(string id, CancellationToken ct = default) =>
        (await ListAsync(ct)).FirstOrDefault(p => p.Id == id);

    public async Task UpsertAsync(ProviderConfig config, CancellationToken ct = default)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var all = Load().Where(p => p.Id != config.Id).Append(config).OrderBy(p => p.DisplayName, StringComparer.OrdinalIgnoreCase).ToList();
            Save(all);
        }
        finally { _lock.Release(); }
    }

    public async Task<bool> DeleteAsync(string id, CancellationToken ct = default)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var all = Load().ToList();
            if (all.RemoveAll(p => p.Id == id) == 0) return false;
            Save(all);
            return true;
        }
        finally { _lock.Release(); }
    }

    private List<ProviderConfig> Load()
    {
        if (!File.Exists(FilePath)) return new();
        return JsonSerializer.Deserialize<List<ProviderConfig>>(File.ReadAllText(FilePath), ShiftJson.Options) ?? new();
    }

    private void Save(List<ProviderConfig> all)
    {
        var tmp = FilePath + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(all, ShiftJson.Options));
        File.Move(tmp, FilePath, overwrite: true);
    }
}

/// <summary>Coordinates configuration, secrets and adapters. The only place that knows all three.</summary>
public sealed partial class ProviderService(IProviderStore store, ISecretStore secrets, IEnumerable<IProviderAdapter> adapters)
{
    private readonly IReadOnlyList<IProviderAdapter> _adapters = adapters.ToList();

    [GeneratedRegex("^[a-z0-9][a-z0-9-]{0,39}$")]
    private static partial Regex IdPattern();

    private static string KeyName(string providerId) => "provider:" + providerId;

    public string SecretStorageDescription => secrets.Description;
    public bool SecretStorageIsOsBacked => secrets.IsOsBacked;

    public async Task<IReadOnlyList<ProviderStatus>> ListAsync(CancellationToken ct = default)
    {
        var result = new List<ProviderStatus>();
        foreach (var p in await store.ListAsync(ct))
            result.Add(await ToStatusAsync(p, ct));
        return result;
    }

    private async Task<ProviderStatus> ToStatusAsync(ProviderConfig p, CancellationToken ct)
    {
        var hasKey = await secrets.GetAsync(KeyName(p.Id), ct) is not null;
        return new ProviderStatus(p.Id, p.Kind, p.DisplayName, p.BaseUrl, p.Enabled, hasKey, IsLocal(p));
    }

    /// <summary>True when requests stay on this machine or local network (offline-capable).</summary>
    public static bool IsLocal(ProviderConfig p) =>
        Uri.TryCreate(p.BaseUrl, UriKind.Absolute, out var uri) && HostPolicy.IsLocalOrPrivate(uri.Host);

    public async Task<ProviderStatus> UpsertAsync(string id, ProviderKind kind, string? displayName, string? baseUrl, bool? enabled, CancellationToken ct = default)
    {
        if (!IdPattern().IsMatch(id))
            throw new ProviderException("invalid", "Provider id must be 1-40 characters: lowercase letters, digits and dashes.");
        if (!Enum.IsDefined(kind))
            throw new ProviderException("invalid", "Unknown provider kind.");

        var info = ProviderCatalog.Get(kind);
        var url = string.IsNullOrWhiteSpace(baseUrl) ? info.DefaultBaseUrl : baseUrl.Trim();
        if (url.Length == 0)
            throw new ProviderException("invalid", "A base URL is required for this provider kind.");
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
            throw new ProviderException("invalid", "Base URL must be an absolute http(s) URL.");
        if (!string.IsNullOrEmpty(uri.UserInfo))
            throw new ProviderException("invalid", "Do not put credentials in the base URL; use the API key field.");
        if (uri.Scheme == "http" && !HostPolicy.IsLocalOrPrivate(uri.Host))
            throw new ProviderException("invalid", "Remote providers must use https so API keys are never sent in clear text.");

        var existing = await store.GetAsync(id, ct);
        var config = new ProviderConfig(
            id, kind,
            string.IsNullOrWhiteSpace(displayName) ? (existing?.DisplayName ?? info.Label) : displayName.Trim(),
            uri.ToString().TrimEnd('/'),
            enabled ?? existing?.Enabled ?? true);
        await store.UpsertAsync(config, ct);
        return await ToStatusAsync(config, ct);
    }

    public async Task DeleteAsync(string id, CancellationToken ct = default)
    {
        if (!await store.DeleteAsync(id, ct))
            throw new ProviderException("provider_not_found", $"No provider with id '{id}'.");
        await secrets.DeleteAsync(KeyName(id), ct);
    }

    public async Task SetKeyAsync(string id, string apiKey, CancellationToken ct = default)
    {
        await RequireAsync(id, ct);
        apiKey = apiKey.Trim();
        if (apiKey.Length == 0 || apiKey.Length > 4096 || apiKey.Any(char.IsControl))
            throw new ProviderException("invalid", "API key is empty, too long, or contains control characters.");
        await secrets.SetAsync(KeyName(id), apiKey, ct);
    }

    public async Task ClearKeyAsync(string id, CancellationToken ct = default)
    {
        await RequireAsync(id, ct);
        await secrets.DeleteAsync(KeyName(id), ct);
    }

    public async Task<IReadOnlyList<ModelInfo>> ListModelsAsync(string id, CancellationToken ct = default)
    {
        var (cfg, key, adapter) = await ResolveAsync(id, ct);
        return await adapter.ListModelsAsync(cfg, key, ct);
    }

    /// <summary>Validates everything that can fail locally, then returns a lazy stream. Nothing is sent until enumerated.</summary>
    public async Task<IAsyncEnumerable<ChatChunk>> StartChatAsync(string providerId, ChatRequest request, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(request.Model))
            throw new ProviderException("invalid", "A model is required.");
        if (request.Messages.Count == 0 || !request.Messages.Any(m => m.Role != ChatRole.System))
            throw new ProviderException("invalid", "At least one user message is required.");
        if (request.Messages.Sum(m => (long)m.Content.Length) > 2_000_000)
            throw new ProviderException("invalid", "The conversation is too large.");

        var (cfg, key, adapter) = await ResolveAsync(providerId, ct);
        return adapter.StreamChatAsync(cfg, key, request, ct);
    }

    public async Task<float[][]> EmbedAsync(string providerId, string model, IReadOnlyList<string> inputs, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(model)) throw new ProviderException("invalid", "An embedding model is required.");
        var (cfg, key, adapter) = await ResolveAsync(providerId, ct);
        if (adapter is not IEmbeddingAdapter embedder)
            throw new ProviderException("invalid", $"{ProviderCatalog.Get(cfg.Kind).Label} cannot be used for embeddings in Shift yet. Use OpenAI, Ollama or an OpenAI-compatible server.");
        return await embedder.EmbedAsync(cfg, key, model, inputs, ct);
    }

    public async Task<string> TranscribeAsync(string providerId, string model, byte[] audio, string contentType, string? language, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(model)) throw new ProviderException("invalid", "A speech-to-text model is required.");
        if (audio.Length == 0) throw new ProviderException("invalid", "No audio was received.");
        if (audio.Length > OpenAiCompatibleAdapter.MaxAudioBytes) throw new ProviderException("invalid", "That recording is larger than 25 MB.");
        var (cfg, key, adapter) = await ResolveAsync(providerId, ct);
        if (adapter is not IAudioAdapter audioAdapter)
            throw new ProviderException("invalid", $"{ProviderCatalog.Get(cfg.Kind).Label} cannot be used for speech in Shift yet. Use OpenAI or an OpenAI-compatible server.");
        return (await audioAdapter.TranscribeAsync(cfg, key, model, audio, contentType, language, ct)).Trim();
    }

    public async Task<(byte[] Audio, string ContentType)> SpeakAsync(string providerId, string model, string voice, string input, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(model)) throw new ProviderException("invalid", "A text-to-speech model is required.");
        if (string.IsNullOrWhiteSpace(voice)) throw new ProviderException("invalid", "A voice name is required.");
        if (string.IsNullOrWhiteSpace(input)) throw new ProviderException("invalid", "There is no text to speak.");
        if (input.Length > 4000) throw new ProviderException("invalid", "That text is too long to speak in one piece (4000 characters).");
        var (cfg, key, adapter) = await ResolveAsync(providerId, ct);
        if (adapter is not IAudioAdapter audioAdapter)
            throw new ProviderException("invalid", $"{ProviderCatalog.Get(cfg.Kind).Label} cannot be used for speech in Shift yet. Use OpenAI or an OpenAI-compatible server.");
        return await audioAdapter.SpeakAsync(cfg, key, model, voice, input, ct);
    }

    public async Task<bool> SupportsEmbeddingsAsync(string providerId, CancellationToken ct = default)
    {
        var (_, _, adapter) = await ResolveAsync(providerId, ct);
        return adapter is IEmbeddingAdapter;
    }

    /// <summary>Throws if the provider cannot be used right now (unknown, disabled, or missing its key).</summary>
    public async Task ValidateAsync(string id, CancellationToken ct = default) => _ = await ResolveAsync(id, ct);

    private async Task<ProviderConfig> RequireAsync(string id, CancellationToken ct) =>
        await store.GetAsync(id, ct) ?? throw new ProviderException("provider_not_found", $"No provider with id '{id}'.");

    private async Task<(ProviderConfig Config, string? Key, IProviderAdapter Adapter)> ResolveAsync(string id, CancellationToken ct)
    {
        var cfg = await RequireAsync(id, ct);
        if (!cfg.Enabled) throw new ProviderException("invalid", $"Provider '{cfg.DisplayName}' is disabled.");

        var key = await secrets.GetAsync(KeyName(id), ct);
        if (key is null && ProviderCatalog.Get(cfg.Kind).RequiresApiKey)
            throw new ProviderException("key_missing", $"No API key is stored for '{cfg.DisplayName}'. Add one in Providers.");

        var adapter = _adapters.FirstOrDefault(a => a.Kinds.Contains(cfg.Kind))
                      ?? throw new ProviderException("invalid", $"No adapter is available for {cfg.Kind}.");
        return (cfg, key, adapter);
    }
}
