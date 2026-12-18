using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text.Json;

namespace Shift.Core.Providers;

public interface IProviderAdapter
{
    ProviderKind[] Kinds { get; }
    Task<IReadOnlyList<ModelInfo>> ListModelsAsync(ProviderConfig cfg, string? apiKey, CancellationToken ct);
    IAsyncEnumerable<ChatChunk> StreamChatAsync(ProviderConfig cfg, string? apiKey, ChatRequest request, CancellationToken ct);
}

/// <summary>
/// OpenAI Chat Completions protocol. Serves OpenAI, OpenRouter, Ollama (its /v1 endpoint) and any
/// custom OpenAI-compatible server.
/// </summary>
public interface IEmbeddingAdapter
{
    Task<float[][]> EmbedAsync(ProviderConfig cfg, string? apiKey, string model, IReadOnlyList<string> inputs, CancellationToken ct);
}

/// <summary>Speech to text and text to speech through an OpenAI-compatible server (/audio/transcriptions, /audio/speech).</summary>
public interface IAudioAdapter
{
    Task<string> TranscribeAsync(ProviderConfig cfg, string? apiKey, string model, byte[] audio, string contentType, string? language, CancellationToken ct);
    Task<(byte[] Audio, string ContentType)> SpeakAsync(ProviderConfig cfg, string? apiKey, string model, string voice, string input, CancellationToken ct);
}

public sealed class OpenAiCompatibleAdapter(HttpClient http) : IProviderAdapter, IEmbeddingAdapter, IAudioAdapter
{
    public const int MaxAudioBytes = 25 * 1024 * 1024;

    private static string ExtensionFor(string contentType)
    {
        var t = contentType.Split(';')[0].Trim().ToLowerInvariant();
        return t switch
        {
            "audio/webm" => "webm", "audio/ogg" => "ogg", "audio/wav" or "audio/x-wav" or "audio/wave" => "wav",
            "audio/mp4" or "audio/m4a" or "audio/x-m4a" => "m4a", "audio/mpeg" or "audio/mp3" => "mp3", "audio/flac" => "flac",
            _ => "webm",
        };
    }

    public async Task<string> TranscribeAsync(ProviderConfig cfg, string? apiKey, string model, byte[] audio, string contentType, string? language, CancellationToken ct)
    {
        using var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(audio);
        file.Headers.ContentType = new MediaTypeHeaderValue(contentType.Split(';')[0].Trim().Length > 0 ? contentType.Split(';')[0].Trim() : "audio/webm");
        form.Add(file, "file", "speech." + ExtensionFor(contentType));
        form.Add(new StringContent(model), "model");
        form.Add(new StringContent("json"), "response_format");
        if (!string.IsNullOrWhiteSpace(language)) form.Add(new StringContent(language.Split('-')[0]), "language");
        using var req = new HttpRequestMessage(HttpMethod.Post, ProviderHttp.Url(cfg, "/audio/transcriptions")) { Content = form };
        Authorize(req, apiKey);
        using var resp = await ProviderHttp.SendAsync(http, req, apiKey, ct);
        using var doc = await ProviderHttp.ReadJsonAsync(resp, ct);
        return doc.RootElement.Get("text").Str()
               ?? throw new ProviderException("invalid_response", "The server did not return a transcript. Check that this model does speech-to-text.");
    }

    public async Task<(byte[] Audio, string ContentType)> SpeakAsync(ProviderConfig cfg, string? apiKey, string model, string voice, string input, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, ProviderHttp.Url(cfg, "/audio/speech"))
        {
            Content = ProviderHttp.JsonBody(new { model, voice, input, response_format = "mp3" }),
        };
        Authorize(req, apiKey);
        using var resp = await ProviderHttp.SendAsync(http, req, apiKey, ct);
        var type = resp.Content.Headers.ContentType?.MediaType ?? "audio/mpeg";
        if (!type.StartsWith("audio/", StringComparison.OrdinalIgnoreCase) && type != "application/octet-stream")
            throw new ProviderException("invalid_response", "The server did not return audio. Check that this model does text-to-speech.");
        if (resp.Content.Headers.ContentLength is > MaxAudioBytes)
            throw new ProviderException("invalid_response", "The audio returned was unexpectedly large.");
        var bytes = await resp.Content.ReadAsByteArrayAsync(ct);
        if (bytes.Length > MaxAudioBytes) throw new ProviderException("invalid_response", "The audio returned was unexpectedly large.");
        return (bytes, type == "application/octet-stream" ? "audio/mpeg" : type);
    }

    private static readonly string[] NonChatMarkers = ["embedding", "whisper", "tts", "dall-e", "moderation", "gpt-image", "transcribe"];

    public ProviderKind[] Kinds { get; } =
        [ProviderKind.OpenAI, ProviderKind.OpenRouter, ProviderKind.Ollama, ProviderKind.OpenAICompatible];

    private static void Authorize(HttpRequestMessage req, string? apiKey)
    {
        if (!string.IsNullOrEmpty(apiKey)) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
    }

    public async Task<IReadOnlyList<ModelInfo>> ListModelsAsync(ProviderConfig cfg, string? apiKey, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, ProviderHttp.Url(cfg, "/models"));
        Authorize(req, apiKey);
        using var resp = await ProviderHttp.SendAsync(http, req, apiKey, ct);
        using var doc = await ProviderHttp.ReadJsonAsync(resp, ct);

        var models = new List<ModelInfo>();
        foreach (var m in doc.RootElement.Get("data").Items())
        {
            var id = m.Get("id").Str();
            if (string.IsNullOrEmpty(id)) continue;
            if (cfg.Kind == ProviderKind.OpenAI &&
                NonChatMarkers.Any(x => id.Contains(x, StringComparison.OrdinalIgnoreCase))) continue;

            // OpenRouter reports richer metadata; other servers usually only the id. Missing = unknown (null).
            var arch = m.Get("architecture");
            models.Add(new ModelInfo(
                id,
                m.Get("name").Str() ?? id,
                m.Get("context_length").Int(),
                arch.Get("input_modalities").ArrayContains("image"),
                m.Get("supported_parameters").ArrayContains("tools")));
        }
        return models.OrderBy(m => m.Id, StringComparer.OrdinalIgnoreCase).ToList();
    }

    public async Task<float[][]> EmbedAsync(ProviderConfig cfg, string? apiKey, string model, IReadOnlyList<string> inputs, CancellationToken ct)
    {
        const int batch = 64;
        var result = new List<float[]>(inputs.Count);
        for (var offset = 0; offset < inputs.Count; offset += batch)
        {
            var slice = inputs.Skip(offset).Take(batch).ToList();
            using var req = new HttpRequestMessage(HttpMethod.Post, ProviderHttp.Url(cfg, "/embeddings"))
            {
                Content = ProviderHttp.JsonBody(new { model, input = slice }),
            };
            Authorize(req, apiKey);
            using var resp = await ProviderHttp.SendAsync(http, req, apiKey, ct);
            using var doc = await ProviderHttp.ReadJsonAsync(resp, ct);

            var vectors = new SortedDictionary<int, float[]>();
            var position = 0;
            foreach (var item in doc.RootElement.Get("data").Items())
            {
                var index = item.Get("index").Int() ?? position;
                var embedding = item.Get("embedding");
                if (embedding is not { ValueKind: JsonValueKind.Array } arr)
                    throw new ProviderException("invalid_response", "The server did not return embeddings. Check that this model supports embeddings.");
                vectors[index] = arr.EnumerateArray().Select(x => x.GetSingle()).ToArray();
                position++;
            }
            if (vectors.Count != slice.Count)
                throw new ProviderException("invalid_response", "The server returned a different number of embeddings than requested.");
            result.AddRange(vectors.Values);
        }
        return result.ToArray();
    }

    public async IAsyncEnumerable<ChatChunk> StreamChatAsync(
        ProviderConfig cfg, string? apiKey, ChatRequest request, [EnumeratorCancellation] CancellationToken ct)
    {
        var body = new Dictionary<string, object?>
        {
            ["model"] = request.Model,
            ["messages"] = request.Messages.Select(MapMessage).ToList(),
            ["stream"] = true,
        };
        if (request.Tools is { Count: > 0 })
            body["tools"] = request.Tools.Select(t => new { type = "function", function = new { name = t.Name, description = t.Description, parameters = t.Parameters } }).ToList();
        if (cfg.Kind is ProviderKind.OpenAI or ProviderKind.OpenRouter or ProviderKind.Ollama)
            body["stream_options"] = new { include_usage = true };
        if (request.Temperature is { } t) body["temperature"] = t;
        if (request.MaxTokens is { } max)
            body[cfg.Kind == ProviderKind.OpenAI ? "max_completion_tokens" : "max_tokens"] = max;

        using var req = new HttpRequestMessage(HttpMethod.Post, ProviderHttp.Url(cfg, "/chat/completions"))
        {
            Content = ProviderHttp.JsonBody(body),
        };
        Authorize(req, apiKey);
        using var resp = await ProviderHttp.SendAsync(http, req, apiKey, ct);
        await using var stream = await resp.Content.ReadAsStreamAsync(ct);

        string? finish = null;
        TokenUsage? usage = null;
        var calls = new SortedDictionary<int, (string Id, string Name, System.Text.StringBuilder Args)>();
        await foreach (var (_, data) in Sse.ReadAsync(stream, ct))
        {
            if (data == "[DONE]") break;
            JsonDocument doc;
            try { doc = JsonDocument.Parse(data); }
            catch (JsonException) { continue; }

            using (doc)
            {
                var root = doc.RootElement;
                var err = root.Get("error");
                if (err is { ValueKind: JsonValueKind.Object or JsonValueKind.String })
                    throw new ProviderException("upstream_error", ProviderHttp.Redact(err.Get("message").Str() ?? "The provider reported an error.", apiKey));

                var choice = root.Get("choices").At(0);
                var text = choice.Get("delta").Get("content").Str();
                if (!string.IsNullOrEmpty(text)) yield return ChatChunk.Delta(text);
                foreach (var tc in choice.Get("delta").Get("tool_calls").Items())
                {
                    var idx = tc.Get("index").Int() ?? calls.Count;
                    calls.TryGetValue(idx, out var cur);
                    var fn = tc.Get("function");
                    calls[idx] = (
                        tc.Get("id").Str() ?? cur.Id ?? $"call_{idx}",
                        fn.Get("name").Str() ?? cur.Name ?? "",
                        (cur.Args ?? new System.Text.StringBuilder()).Append(fn.Get("arguments").Str() ?? ""));
                }
                finish = choice.Get("finish_reason").Str() ?? finish;

                var u = root.Get("usage");
                if (u is { ValueKind: JsonValueKind.Object }) usage = new TokenUsage(u.Get("prompt_tokens").Int(), u.Get("completion_tokens").Int());
            }
        }
        var toolCalls = calls.Values.Select(c => new ToolCall(c.Id, c.Name, c.Args.Length == 0 ? "{}" : c.Args.ToString())).ToList();
        yield return ChatChunk.Final(finish, usage, toolCalls.Count > 0 ? toolCalls : null);
    }

    private static object MapMessage(ChatMessage m) => m.Role switch
    {
        ChatRole.Tool => new { role = "tool", tool_call_id = m.ToolCallId, content = m.Content },
        ChatRole.Assistant when m.ToolCalls is { Count: > 0 } => new
        {
            role = "assistant",
            content = string.IsNullOrEmpty(m.Content) ? null : m.Content,
            tool_calls = m.ToolCalls.Select(c => new { id = c.Id, type = "function", function = new { name = c.Name, arguments = c.ArgumentsJson } }).ToList(),
        },
        _ => new { role = ProviderHttp.RoleName(m.Role), content = m.Content },
    };
}

/// <summary>Anthropic Messages API.</summary>
public sealed class AnthropicAdapter(HttpClient http) : IProviderAdapter
{
    private const string Version = "2023-06-01";
    private const int DefaultMaxTokens = 4096;

    public ProviderKind[] Kinds { get; } = [ProviderKind.Anthropic];

    private static void Authorize(HttpRequestMessage req, string? apiKey)
    {
        req.Headers.Add("x-api-key", apiKey ?? "");
        req.Headers.Add("anthropic-version", Version);
    }

    public async Task<IReadOnlyList<ModelInfo>> ListModelsAsync(ProviderConfig cfg, string? apiKey, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, ProviderHttp.Url(cfg, "/v1/models?limit=1000"));
        Authorize(req, apiKey);
        using var resp = await ProviderHttp.SendAsync(http, req, apiKey, ct);
        using var doc = await ProviderHttp.ReadJsonAsync(resp, ct);

        var models = new List<ModelInfo>();
        foreach (var m in doc.RootElement.Get("data").Items())
        {
            var id = m.Get("id").Str();
            if (string.IsNullOrEmpty(id)) continue;
            models.Add(new ModelInfo(id, m.Get("display_name").Str() ?? id));
        }
        return models;
    }

    public async IAsyncEnumerable<ChatChunk> StreamChatAsync(
        ProviderConfig cfg, string? apiKey, ChatRequest request, [EnumeratorCancellation] CancellationToken ct)
    {
        var system = string.Join("\n\n", request.Messages.Where(m => m.Role == ChatRole.System).Select(m => m.Content));
        var body = new Dictionary<string, object?>
        {
            ["model"] = request.Model,
            ["max_tokens"] = request.MaxTokens ?? DefaultMaxTokens,
            ["stream"] = true,
            ["messages"] = MapMessages(request.Messages),
        };
        if (request.Tools is { Count: > 0 })
            body["tools"] = request.Tools.Select(t => new { name = t.Name, description = t.Description, input_schema = t.Parameters }).ToList();
        if (system.Length > 0) body["system"] = system;
        if (request.Temperature is { } t) body["temperature"] = t;

        using var req = new HttpRequestMessage(HttpMethod.Post, ProviderHttp.Url(cfg, "/v1/messages"))
        {
            Content = ProviderHttp.JsonBody(body),
        };
        Authorize(req, apiKey);
        using var resp = await ProviderHttp.SendAsync(http, req, apiKey, ct);
        await using var stream = await resp.Content.ReadAsStreamAsync(ct);

        string? finish = null;
        int? inTokens = null, outTokens = null;
        var blocks = new SortedDictionary<int, (string Id, string Name, System.Text.StringBuilder Args)>();
        await foreach (var (_, data) in Sse.ReadAsync(stream, ct))
        {
            JsonDocument doc;
            try { doc = JsonDocument.Parse(data); }
            catch (JsonException) { continue; }

            var stop = false;
            using (doc)
            {
                var root = doc.RootElement;
                switch (root.Get("type").Str())
                {
                    case "message_start":
                        inTokens = root.Get("message").Get("usage").Get("input_tokens").Int();
                        break;
                    case "content_block_start":
                        var block = root.Get("content_block");
                        if (block.Get("type").Str() == "tool_use")
                            blocks[root.Get("index").Int() ?? blocks.Count] = (block.Get("id").Str() ?? "", block.Get("name").Str() ?? "", new System.Text.StringBuilder());
                        break;
                    case "content_block_delta":
                        var delta = root.Get("delta");
                        var deltaType = delta.Get("type").Str();
                        if (deltaType == "text_delta")
                        {
                            var text = delta.Get("text").Str();
                            if (!string.IsNullOrEmpty(text)) yield return ChatChunk.Delta(text);
                        }
                        else if (deltaType == "input_json_delta" && blocks.TryGetValue(root.Get("index").Int() ?? -1, out var open))
                        {
                            open.Args.Append(delta.Get("partial_json").Str() ?? "");
                        }
                        break;
                    case "message_delta":
                        finish = root.Get("delta").Get("stop_reason").Str() ?? finish;
                        outTokens = root.Get("usage").Get("output_tokens").Int() ?? outTokens;
                        break;
                    case "message_stop":
                        stop = true;
                        break;
                    case "error":
                        throw new ProviderException("upstream_error", ProviderHttp.Redact(root.Get("error").Get("message").Str() ?? "The provider reported an error.", apiKey));
                }
            }
            if (stop) break;
        }
        var toolCalls = blocks.Values.Select(b => new ToolCall(b.Id, b.Name, b.Args.Length == 0 ? "{}" : b.Args.ToString())).ToList();
        yield return ChatChunk.Final(finish, new TokenUsage(inTokens, outTokens), toolCalls.Count > 0 ? toolCalls : null);
    }

    /// <summary>Anthropic wants tool results as blocks in a user message; consecutive Tool messages share one.</summary>
    private static List<object> MapMessages(IReadOnlyList<ChatMessage> messages)
    {
        var result = new List<object>();
        List<object>? pendingResults = null;
        void Flush()
        {
            if (pendingResults is null) return;
            result.Add(new { role = "user", content = pendingResults });
            pendingResults = null;
        }

        foreach (var m in messages)
        {
            if (m.Role == ChatRole.System) continue;
            if (m.Role == ChatRole.Tool)
            {
                pendingResults ??= new List<object>();
                pendingResults.Add(new { type = "tool_result", tool_use_id = m.ToolCallId, content = m.Content });
                continue;
            }
            Flush();
            if (m.Role == ChatRole.Assistant && m.ToolCalls is { Count: > 0 })
            {
                var content = new List<object>();
                if (!string.IsNullOrEmpty(m.Content)) content.Add(new { type = "text", text = m.Content });
                foreach (var c in m.ToolCalls)
                    content.Add(new { type = "tool_use", id = c.Id, name = c.Name, input = ToolArgs.Parse(c.ArgumentsJson) });
                result.Add(new { role = "assistant", content });
            }
            else
            {
                result.Add(new { role = ProviderHttp.RoleName(m.Role), content = m.Content });
            }
        }
        Flush();
        return result;
    }
}

internal static class ToolArgs
{
    /// <summary>Parses model-supplied arguments; anything that is not a JSON object becomes {}.</summary>
    public static JsonElement Parse(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(json) ? "{}" : json);
            if (doc.RootElement.ValueKind == JsonValueKind.Object) return doc.RootElement.Clone();
        }
        catch (JsonException) { }
        using var empty = JsonDocument.Parse("{}");
        return empty.RootElement.Clone();
    }
}

/// <summary>Google Gemini API (generateContent, streamed over SSE).</summary>
public sealed class GeminiAdapter(HttpClient http) : IProviderAdapter
{
    public ProviderKind[] Kinds { get; } = [ProviderKind.Gemini];

    private static void Authorize(HttpRequestMessage req, string? apiKey) => req.Headers.Add("x-goog-api-key", apiKey ?? "");

    public async Task<IReadOnlyList<ModelInfo>> ListModelsAsync(ProviderConfig cfg, string? apiKey, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, ProviderHttp.Url(cfg, "/models?pageSize=1000"));
        Authorize(req, apiKey);
        using var resp = await ProviderHttp.SendAsync(http, req, apiKey, ct);
        using var doc = await ProviderHttp.ReadJsonAsync(resp, ct);

        var models = new List<ModelInfo>();
        foreach (var m in doc.RootElement.Get("models").Items())
        {
            if (m.Get("supportedGenerationMethods").ArrayContains("generateContent") != true) continue;
            var name = m.Get("name").Str();
            if (string.IsNullOrEmpty(name)) continue;
            var id = name.StartsWith("models/", StringComparison.Ordinal) ? name["models/".Length..] : name;
            models.Add(new ModelInfo(id, m.Get("displayName").Str() ?? id, m.Get("inputTokenLimit").Int()));
        }
        return models.OrderBy(m => m.Id, StringComparer.OrdinalIgnoreCase).ToList();
    }

    public async IAsyncEnumerable<ChatChunk> StreamChatAsync(
        ProviderConfig cfg, string? apiKey, ChatRequest request, [EnumeratorCancellation] CancellationToken ct)
    {
        var system = string.Join("\n\n", request.Messages.Where(m => m.Role == ChatRole.System).Select(m => m.Content));
        var generationConfig = new Dictionary<string, object?>();
        if (request.Temperature is { } t) generationConfig["temperature"] = t;
        if (request.MaxTokens is { } max) generationConfig["maxOutputTokens"] = max;

        var body = new Dictionary<string, object?>
        {
            ["contents"] = MapContents(request.Messages),
        };
        if (request.Tools is { Count: > 0 })
            body["tools"] = new[]
            {
                new { functionDeclarations = request.Tools.Select(t => new { name = t.Name, description = t.Description, parameters = t.Parameters }).ToList() },
            };
        if (system.Length > 0) body["systemInstruction"] = new { parts = new[] { new { text = system } } };
        if (generationConfig.Count > 0) body["generationConfig"] = generationConfig;

        var path = $"/models/{Uri.EscapeDataString(request.Model)}:streamGenerateContent?alt=sse";
        using var req = new HttpRequestMessage(HttpMethod.Post, ProviderHttp.Url(cfg, path))
        {
            Content = ProviderHttp.JsonBody(body),
        };
        Authorize(req, apiKey);
        using var resp = await ProviderHttp.SendAsync(http, req, apiKey, ct);
        await using var stream = await resp.Content.ReadAsStreamAsync(ct);

        string? finish = null;
        TokenUsage? usage = null;
        var toolCalls = new List<ToolCall>();
        await foreach (var (_, data) in Sse.ReadAsync(stream, ct))
        {
            JsonDocument doc;
            try { doc = JsonDocument.Parse(data); }
            catch (JsonException) { continue; }

            using (doc)
            {
                var root = doc.RootElement;
                var block = root.Get("promptFeedback").Get("blockReason").Str();
                if (block is not null)
                    throw new ProviderException("blocked", $"Gemini blocked the prompt ({block}).");

                var candidate = root.Get("candidates").At(0);
                foreach (var part in candidate.Get("content").Get("parts").Items())
                {
                    if (part.Get("thought") is { ValueKind: JsonValueKind.True }) continue; // skip reasoning summaries
                    var call = part.Get("functionCall");
                    if (call is { ValueKind: JsonValueKind.Object })
                    {
                        var args = call.Get("args");
                        toolCalls.Add(new ToolCall(
                            $"call_{toolCalls.Count}",
                            call.Get("name").Str() ?? "",
                            args is { } a ? a.GetRawText() : "{}",
                            part.Get("thoughtSignature").Str()));
                        continue;
                    }
                    var text = part.Get("text").Str();
                    if (!string.IsNullOrEmpty(text)) yield return ChatChunk.Delta(text);
                }
                finish = candidate.Get("finishReason").Str() ?? finish;

                var u = root.Get("usageMetadata");
                if (u is { ValueKind: JsonValueKind.Object }) usage = new TokenUsage(u.Get("promptTokenCount").Int(), u.Get("candidatesTokenCount").Int());
            }
        }
        yield return ChatChunk.Final(finish, usage, toolCalls.Count > 0 ? toolCalls : null);
    }

    private static List<object> MapContents(IReadOnlyList<ChatMessage> messages)
    {
        var result = new List<object>();
        List<object>? pendingResults = null;
        void Flush()
        {
            if (pendingResults is null) return;
            result.Add(new { role = "user", parts = pendingResults });
            pendingResults = null;
        }

        foreach (var m in messages)
        {
            if (m.Role == ChatRole.System) continue;
            if (m.Role == ChatRole.Tool)
            {
                pendingResults ??= new List<object>();
                pendingResults.Add(new { functionResponse = new { name = m.ToolName ?? "tool", response = new { result = m.Content } } });
                continue;
            }
            Flush();
            if (m.Role == ChatRole.Assistant && m.ToolCalls is { Count: > 0 })
            {
                var parts = new List<object>();
                if (!string.IsNullOrEmpty(m.Content)) parts.Add(new { text = m.Content });
                foreach (var c in m.ToolCalls)
                {
                    var fc = new { name = c.Name, args = ToolArgs.Parse(c.ArgumentsJson) };
                    parts.Add(c.ProviderMeta is null ? new { functionCall = fc } : (object)new { functionCall = fc, thoughtSignature = c.ProviderMeta });
                }
                result.Add(new { role = "model", parts });
            }
            else
            {
                result.Add(new { role = m.Role == ChatRole.Assistant ? "model" : "user", parts = new[] { new { text = m.Content } } });
            }
        }
        Flush();
        return result;
    }
}
