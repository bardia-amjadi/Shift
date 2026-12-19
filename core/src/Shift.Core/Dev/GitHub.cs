using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Shift.Core.Agents;
using Shift.Core.Secrets;

namespace Shift.Core.Dev;

public sealed record GitHubStatus(bool Connected, string? Login);
public sealed record GitHubRepo(string FullName, string HtmlUrl, string CloneUrl, bool Private);
public sealed record GitHubPull(int Number, string HtmlUrl, string State);

/// <summary>
/// GitHub through the REST API with the user's personal access token. The token lives only in the secret store; it is
/// never returned by the API, never logged, and is removed from any output that could contain it.
/// </summary>
public sealed partial class GitHubService(HttpClient http, ISecretStore secrets, string apiBase = "https://api.github.com")
{
    public const string SecretName = "github.token";

    [GeneratedRegex(@"^[A-Za-z0-9._-]{1,100}$")] private static partial Regex NameRx();

    public async Task<string?> TokenAsync(CancellationToken ct = default) => await secrets.GetAsync(SecretName, ct);

    public async Task SetTokenAsync(string token, CancellationToken ct = default)
    {
        token = token.Trim();
        if (token.Length < 20 || token.Length > 500 || token.Any(char.IsWhiteSpace))
            throw new AgentException("invalid", "That does not look like a GitHub token.");
        await secrets.SetAsync(SecretName, token, ct);
    }

    public Task<bool> ClearTokenAsync(CancellationToken ct = default) => secrets.DeleteAsync(SecretName, ct);

    public async Task<GitHubStatus> StatusAsync(CancellationToken ct = default)
    {
        var token = await TokenAsync(ct);
        if (token is null) return new GitHubStatus(false, null);
        using var doc = await SendAsync(HttpMethod.Get, "/user", null, token, ct);
        return new GitHubStatus(true, doc.RootElement.TryGetProperty("login", out var l) ? l.GetString() : null);
    }

    public async Task<GitHubRepo> CreateRepoAsync(string name, string? description, bool isPrivate, CancellationToken ct = default)
    {
        if (!NameRx().IsMatch(name) || name is "." or "..") throw new AgentException("invalid", "Repository names may only contain letters, digits, '.', '-' and '_'.");
        var token = await RequireTokenAsync(ct);
        using var doc = await SendAsync(HttpMethod.Post, "/user/repos", new { name, description = description ?? "", @private = isPrivate, auto_init = false }, token, ct);
        var r = doc.RootElement;
        return new GitHubRepo(Str(r, "full_name"), Str(r, "html_url"), Str(r, "clone_url"), r.TryGetProperty("private", out var p) && p.GetBoolean());
    }

    public async Task<GitHubPull> CreatePullRequestAsync(string owner, string repo, string title, string? body, string head, string @base, CancellationToken ct = default)
    {
        if (!NameRx().IsMatch(owner) || !NameRx().IsMatch(repo)) throw new AgentException("invalid", "Invalid owner or repository name.");
        if (string.IsNullOrWhiteSpace(title)) throw new AgentException("invalid", "A pull request needs a title.");
        if (string.IsNullOrWhiteSpace(head) || string.IsNullOrWhiteSpace(@base)) throw new AgentException("invalid", "head and base branches are required.");
        var token = await RequireTokenAsync(ct);
        using var doc = await SendAsync(HttpMethod.Post, $"/repos/{owner}/{repo}/pulls", new { title, body = body ?? "", head, @base }, token, ct);
        var r = doc.RootElement;
        return new GitHubPull(r.TryGetProperty("number", out var n) ? n.GetInt32() : 0, Str(r, "html_url"), Str(r, "state"));
    }

    private async Task<string> RequireTokenAsync(CancellationToken ct) =>
        await TokenAsync(ct) ?? throw new AgentException("key_missing", "GitHub is not connected. Add a personal access token in Settings → GitHub.");

    private static string Str(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";

    private async Task<JsonDocument> SendAsync(HttpMethod method, string path, object? body, string token, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(method, apiBase.TrimEnd('/') + path);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/vnd.github+json"));
        req.Headers.UserAgent.Add(new ProductInfoHeaderValue("Shift", "1"));
        req.Headers.Add("X-GitHub-Api-Version", "2022-11-28");
        if (body is not null) req.Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

        HttpResponseMessage resp;
        try { resp = await http.SendAsync(req, ct); }
        catch (HttpRequestException ex) { throw new AgentException("unavailable", "Could not reach GitHub: " + Redact(ex.Message, token)); }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested) { throw new AgentException("timeout", "GitHub did not respond in time."); }

        using (resp)
        {
            var text = await resp.Content.ReadAsStringAsync(ct);
            if (!resp.IsSuccessStatusCode) throw Map((int)resp.StatusCode, text, token);
            try { return JsonDocument.Parse(text); }
            catch (JsonException) { throw new AgentException("invalid_response", "GitHub returned something unexpected."); }
        }
    }

    private static string Redact(string s, string token) => s.Replace(token, "***", StringComparison.Ordinal);

    private static AgentException Map(int status, string body, string token)
    {
        string? message = null;
        try
        {
            using var d = JsonDocument.Parse(body);
            message = d.RootElement.TryGetProperty("message", out var m) ? m.GetString() : null;
            if (d.RootElement.TryGetProperty("errors", out var errs) && errs.ValueKind == JsonValueKind.Array)
            {
                var detail = string.Join("; ", errs.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.Object && x.TryGetProperty("message", out var em) ? em.GetString() : x.ToString()).Where(x => !string.IsNullOrEmpty(x)));
                if (detail.Length > 0) message = $"{message} ({detail})";
            }
        }
        catch (JsonException) { }
        message = Redact(message ?? "error", token);
        return status switch
        {
            401 => new AgentException("auth", "GitHub rejected the token. Check it in Settings → GitHub."),
            403 => new AgentException("auth", $"GitHub refused: {message}. The token may lack the 'repo' permission."),
            404 => new AgentException("not_found", $"GitHub says not found: {message}"),
            422 => new AgentException("invalid", $"GitHub could not do that: {message}"),
            429 => new AgentException("rate_limited", "GitHub is rate limiting requests. Try again later."),
            >= 500 => new AgentException("unavailable", $"GitHub error ({status}). Try again later."),
            _ => new AgentException("bad_request", $"GitHub rejected the request ({status}): {message}"),
        };
    }
}
