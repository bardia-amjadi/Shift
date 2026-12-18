using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;

namespace Shift.Core.Providers;

internal static class ProviderHttp
{
    public static string Url(ProviderConfig cfg, string path) => cfg.BaseUrl.TrimEnd('/') + path;

    public static string Redact(string text, string? apiKey) =>
        string.IsNullOrEmpty(apiKey) ? text : text.Replace(apiKey, "***", StringComparison.Ordinal);

    /// <summary>Sends a request and returns the response only if successful; otherwise throws a mapped <see cref="ProviderException"/>.</summary>
    public static async Task<HttpResponseMessage> SendAsync(HttpClient http, HttpRequestMessage req, string? apiKey, CancellationToken ct)
    {
        HttpResponseMessage resp;
        try
        {
            resp = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
        }
        catch (HttpRequestException ex)
        {
            throw new ProviderException("unavailable", "Could not reach the provider: " + Redact(ex.Message, apiKey), retryable: true, inner: ex);
        }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
        {
            throw new ProviderException("timeout", "The provider did not respond in time.", retryable: true, inner: ex);
        }

        if (resp.IsSuccessStatusCode) return resp;

        string body;
        try { body = await resp.Content.ReadAsStringAsync(ct); }
        catch (Exception) { body = ""; }
        var ex2 = Map(resp, body, apiKey);
        resp.Dispose();
        throw ex2;
    }

    public static ProviderException Map(HttpResponseMessage resp, string body, string? apiKey)
    {
        var status = (int)resp.StatusCode;
        var detail = Redact(ExtractMessage(body) ?? resp.ReasonPhrase ?? "error", apiKey);

        TimeSpan? retryAfter = null;
        var ra = resp.Headers.RetryAfter;
        if (ra?.Delta is { } delta) retryAfter = delta;
        else if (ra?.Date is { } date) retryAfter = date - DateTimeOffset.UtcNow;

        switch (status)
        {
            case 401:
            case 403:
                return new ProviderException("auth", $"Authentication failed ({status}): {detail}");
            case 404:
                return new ProviderException("upstream_not_found", $"Not found (404): {detail}");
            case 429:
                return new ProviderException("rate_limited", $"Rate limited: {detail}", true, retryAfter);
            case >= 500:
                return new ProviderException("unavailable", $"Provider error ({status}): {detail}", true, retryAfter);
            default:
                return new ProviderException("bad_request", $"Request rejected ({status}): {detail}");
        }
    }

    private static string? ExtractMessage(string body)
    {
        if (string.IsNullOrWhiteSpace(body)) return null;
        try
        {
            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            var err = root.Get("error");
            if (err is { ValueKind: JsonValueKind.String } s) return s.GetString();
            var msg = err.Get("message").Str() ?? root.Get("message").Str();
            if (msg is not null) return msg;
        }
        catch (JsonException) { }
        return body.Length > 300 ? body[..300] : body;
    }

    public static async Task<JsonDocument> ReadJsonAsync(HttpResponseMessage resp, CancellationToken ct)
    {
        await using var s = await resp.Content.ReadAsStreamAsync(ct);
        try
        {
            return await JsonDocument.ParseAsync(s, cancellationToken: ct);
        }
        catch (JsonException ex)
        {
            throw new ProviderException("invalid_response", "The server did not return valid JSON. Check the base URL.", inner: ex);
        }
    }

    public static StringContent JsonBody(object body) =>
        new(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

    public static string RoleName(ChatRole role) => role.ToString().ToLowerInvariant();
}

/// <summary>Minimal Server-Sent Events reader (data and event fields).</summary>
public static class Sse
{
    public static async IAsyncEnumerable<(string? Event, string Data)> ReadAsync(
        Stream stream, [EnumeratorCancellation] CancellationToken ct = default)
    {
        using var reader = new StreamReader(stream, Encoding.UTF8);
        string? ev = null;
        var data = new StringBuilder();
        while (true)
        {
            var line = await reader.ReadLineAsync(ct);
            if (line is null) break;
            if (line.Length == 0)
            {
                if (data.Length > 0) { yield return (ev, data.ToString()); data.Clear(); }
                ev = null;
                continue;
            }
            if (line[0] == ':') continue; // comment / keep-alive
            if (line.StartsWith("event:", StringComparison.Ordinal)) ev = line[6..].Trim();
            else if (line.StartsWith("data:", StringComparison.Ordinal))
            {
                if (data.Length > 0) data.Append('\n');
                data.Append(line[5..].TrimStart());
            }
        }
        if (data.Length > 0) yield return (ev, data.ToString());
    }
}

/// <summary>Null-safe JSON navigation helpers.</summary>
internal static class J
{
    public static JsonElement? Get(this JsonElement e, string name) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(name, out var v) ? (JsonElement?)v : null;

    public static JsonElement? Get(this JsonElement? e, string name) => e is { } v ? v.Get(name) : null;

    public static JsonElement? At(this JsonElement? e, int index) =>
        e is { ValueKind: JsonValueKind.Array } v && v.GetArrayLength() > index ? (JsonElement?)v[index] : null;

    public static string? Str(this JsonElement? e) => e is { ValueKind: JsonValueKind.String } v ? v.GetString() : null;

    public static int? Int(this JsonElement? e) =>
        e is { ValueKind: JsonValueKind.Number } v && v.TryGetInt32(out var i) ? i : null;

    public static IEnumerable<JsonElement> Items(this JsonElement? e) =>
        e is { ValueKind: JsonValueKind.Array } v ? v.EnumerateArray() : Enumerable.Empty<JsonElement>();

    public static bool? ArrayContains(this JsonElement? e, string value) =>
        e is { ValueKind: JsonValueKind.Array } v ? v.EnumerateArray().Any(x => x.ValueKind == JsonValueKind.String && x.GetString() == value) : null;
}
