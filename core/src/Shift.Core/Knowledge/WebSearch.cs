using System.Net.Http.Headers;
using System.Text.Json;
using Shift.Core.Providers;
using Shift.Core.Secrets;

namespace Shift.Core.Knowledge;

public sealed record WebSearchResult(string Title, string Url, string Snippet);

public sealed record WebSearchStatus(string Backend, string? SearxngUrl, bool HasKey, bool Configured);

/// <summary>
/// Web search through a backend the user chooses: the Brave Search API (needs a key) or their own SearXNG
/// instance (needs JSON output enabled). No search backend is bundled; nothing is scraped.
/// </summary>
public sealed class WebSearchService(ShiftPaths paths, ISecretStore secrets, HttpClient http)
{
    private sealed record Config(string Backend = "none", string? SearxngUrl = null);

    private const string KeyName = "search.brave";
    private const string TavilyKey = "search.tavily";
    private static string KeyFor(string backend) => backend == "tavily" ? TavilyKey : KeyName;
    private readonly object _gate = new();

    private Config Load()
    {
        lock (_gate)
        {
            try
            {
                var file = paths.File("research.json");
                return File.Exists(file) ? JsonSerializer.Deserialize<Config>(File.ReadAllText(file), ShiftJson.Options) ?? new Config() : new Config();
            }
            catch (JsonException) { return new Config(); }
        }
    }

    public async Task<WebSearchStatus> GetStatusAsync(CancellationToken ct = default)
    {
        var c = Load();
        var hasKey = await secrets.GetAsync(KeyFor(c.Backend), ct) is not null;
        var configured = c.Backend switch { "brave" or "tavily" => hasKey, "searxng" => !string.IsNullOrEmpty(c.SearxngUrl), "wikipedia" => true, _ => false };
        return new WebSearchStatus(c.Backend, c.SearxngUrl, hasKey, configured);
    }

    public async Task<WebSearchStatus> SetAsync(string backend, string? searxngUrl, string? apiKey, CancellationToken ct = default)
    {
        backend = backend.Trim().ToLowerInvariant();
        if (backend is not ("none" or "brave" or "tavily" or "searxng" or "wikipedia")) throw new KnowledgeException("invalid", "Backend must be none, brave, tavily, searxng or wikipedia.");

        string? url = null;
        if (backend == "searxng")
        {
            if (!Uri.TryCreate(searxngUrl?.Trim(), UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
                throw new KnowledgeException("invalid", "Enter the SearXNG address, for example http://localhost:8080.");
            if (!string.IsNullOrEmpty(uri.UserInfo)) throw new KnowledgeException("invalid", "Addresses with embedded credentials are not allowed.");
            if (uri.Scheme == "http" && !HostPolicy.IsLocalOrPrivate(uri.Host))
                throw new KnowledgeException("invalid", "Use https:// unless the SearXNG server is on this computer or your local network.");
            url = uri.AbsoluteUri.TrimEnd('/');
        }
        if (!string.IsNullOrWhiteSpace(apiKey)) await secrets.SetAsync(KeyFor(backend), apiKey.Trim(), ct);

        lock (_gate)
            File.WriteAllText(paths.File("research.json"), JsonSerializer.Serialize(new Config(backend, url), ShiftJson.Options));
        return await GetStatusAsync(ct);
    }

    public async Task ClearKeyAsync(CancellationToken ct = default) => await secrets.DeleteAsync(KeyName, ct);

    public async Task<IReadOnlyList<WebSearchResult>> SearchAsync(string query, int count, CancellationToken ct)
    {
        query = query.Trim();
        if (query.Length == 0) throw new KnowledgeException("invalid", "Enter a search query.");
        count = Math.Clamp(count, 1, 10);
        var c = Load();

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(25));
        try
        {
            return c.Backend switch
            {
                "brave" => await BraveAsync(query, count, timeout.Token),
                "tavily" => await TavilyAsync(query, count, timeout.Token),
                "wikipedia" => await WikipediaAsync(query, count, timeout.Token),
                "searxng" when c.SearxngUrl is not null => await SearxngAsync(c.SearxngUrl, query, count, timeout.Token),
                _ => throw new KnowledgeException("search_unconfigured",
                    "Web search is not set up. In Research settings choose Wikipedia, Tavily or Brave Search (API key), or a SearXNG address."),
            };
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new KnowledgeException("search_failed", "The search service did not respond in time.");
        }
        catch (HttpRequestException ex)
        {
            throw new KnowledgeException("search_failed", "Could not reach the search service: " + ex.Message);
        }
    }

    private async Task<IReadOnlyList<WebSearchResult>> BraveAsync(string query, int count, CancellationToken ct)
    {
        var key = await secrets.GetAsync(KeyName, ct) ?? throw new KnowledgeException("search_unconfigured", "No Brave Search API key is stored.");
        using var req = new HttpRequestMessage(HttpMethod.Get,
            $"https://api.search.brave.com/res/v1/web/search?q={Uri.EscapeDataString(query)}&count={count}");
        req.Headers.Add("X-Subscription-Token", key);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        using var resp = await http.SendAsync(req, ct);
        if (resp.StatusCode is System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden)
            throw new KnowledgeException("search_failed", "Brave Search rejected the API key.");
        if (!resp.IsSuccessStatusCode) throw new KnowledgeException("search_failed", $"Brave Search answered {(int)resp.StatusCode}.");

        using var doc = await ParseAsync(resp, ct);
        return Collect(doc.RootElement.Get("web").Get("results").Items(), "title", "url", "description", count);
    }

    /// <summary>Tavily's search API: built for AI agents, has a free monthly allowance, and needs an API key.</summary>
    private async Task<IReadOnlyList<WebSearchResult>> TavilyAsync(string query, int count, CancellationToken ct)
    {
        var key = await secrets.GetAsync(TavilyKey, ct) ?? throw new KnowledgeException("search_unconfigured", "No Tavily API key is stored.");
        using var req = new HttpRequestMessage(HttpMethod.Post, "https://api.tavily.com/search")
        {
            Content = new StringContent(JsonSerializer.Serialize(new { query, max_results = count, search_depth = "basic" }), System.Text.Encoding.UTF8, "application/json"),
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        using var resp = await http.SendAsync(req, ct);
        if (resp.StatusCode is System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden)
            throw new KnowledgeException("search_failed", "Tavily rejected the API key.");
        if (!resp.IsSuccessStatusCode) throw new KnowledgeException("search_failed", $"Tavily answered {(int)resp.StatusCode}. Its free monthly allowance may be used up.");

        using var doc = await ParseAsync(resp, ct);
        return Collect(doc.RootElement.Get("results").Items(), "title", "url", "content", count);
    }

    /// <summary>
    /// Wikipedia's official search API: free, no account or key. It only finds Wikipedia articles, so it suits "what is / who is" lookups
    /// and not news or prices. Meant as a no-setup default for small local models; Brave or SearXNG cover the rest of the web.
    /// </summary>
    private async Task<IReadOnlyList<WebSearchResult>> WikipediaAsync(string query, int count, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get,
            $"https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={Uri.EscapeDataString(query)}&srlimit={count}&format=json&utf8=1");
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        req.Headers.UserAgent.ParseAdd("Shift/1.0 (local assistant; https://github.com/)");
        using var resp = await http.SendAsync(req, ct);
        if (!resp.IsSuccessStatusCode) throw new KnowledgeException("search_failed", $"Wikipedia answered {(int)resp.StatusCode}.");

        using var doc = await ParseAsync(resp, ct);
        var list = new List<WebSearchResult>();
        foreach (var item in doc.RootElement.Get("query").Get("search").Items())
        {
            var title = item.Get("title").Str();
            if (string.IsNullOrWhiteSpace(title)) continue;
            var url = "https://en.wikipedia.org/wiki/" + Uri.EscapeDataString(title.Replace(' ', '_')).Replace("%3A", ":");
            list.Add(new WebSearchResult(title, url, Plain(item.Get("snippet").Str()) ?? ""));
            if (list.Count >= count) break;
        }
        return list;
    }

    private async Task<IReadOnlyList<WebSearchResult>> SearxngAsync(string baseUrl, string query, int count, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, $"{baseUrl}/search?q={Uri.EscapeDataString(query)}&format=json");
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        using var resp = await http.SendAsync(req, ct);
        if (resp.StatusCode == System.Net.HttpStatusCode.Forbidden)
            throw new KnowledgeException("search_failed", "The SearXNG server refused JSON output. Enable the json format in its settings.");
        if (!resp.IsSuccessStatusCode) throw new KnowledgeException("search_failed", $"SearXNG answered {(int)resp.StatusCode}.");

        using var doc = await ParseAsync(resp, ct);
        return Collect(doc.RootElement.Get("results").Items(), "title", "url", "content", count);
    }

    private static async Task<JsonDocument> ParseAsync(HttpResponseMessage resp, CancellationToken ct)
    {
        try { return await JsonDocument.ParseAsync(await resp.Content.ReadAsStreamAsync(ct), cancellationToken: ct); }
        catch (JsonException) { throw new KnowledgeException("search_failed", "The search service did not return JSON."); }
    }

    private static List<WebSearchResult> Collect(IEnumerable<JsonElement> items, string titleKey, string urlKey, string snippetKey, int count)
    {
        var seen = new HashSet<string>();
        var list = new List<WebSearchResult>();
        foreach (var item in items)
        {
            var url = item.Get(urlKey).Str();
            if (url is null || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https") || !seen.Add(uri.AbsoluteUri)) continue;
            list.Add(new WebSearchResult(Plain(item.Get(titleKey).Str()) ?? uri.Host, uri.AbsoluteUri, Plain(item.Get(snippetKey).Str()) ?? ""));
            if (list.Count >= count) break;
        }
        return list;
    }

    private static string? Plain(string? s) =>
        s is null ? null : System.Net.WebUtility.HtmlDecode(System.Text.RegularExpressions.Regex.Replace(s, "<[^>]+>", "")).Trim();
}
