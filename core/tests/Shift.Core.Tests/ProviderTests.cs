using System.Net;
using System.Text;
using System.Text.Json;
using Shift.Core;
using Shift.Core.Providers;
using Shift.Core.Secrets;
using Xunit;

namespace Shift.Core.Tests;

internal sealed class StubHandler(Func<HttpRequestMessage, string, HttpResponseMessage> respond) : HttpMessageHandler
{
    public List<(HttpRequestMessage Request, string Body)> Calls { get; } = new();

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(ct);
        Calls.Add((request, body));
        return respond(request, body);
    }

    public static HttpResponseMessage Sse(string text) =>
        new(HttpStatusCode.OK) { Content = new StringContent(text, Encoding.UTF8, "text/event-stream") };
}

public class SseTests
{
    [Fact]
    public async Task Parses_events_comments_and_multiline_data()
    {
        var raw = ": keep-alive\n\nevent: a\ndata: one\n\ndata: two\ndata: three\n\n";
        await using var ms = new MemoryStream(Encoding.UTF8.GetBytes(raw));
        var items = new List<(string?, string)>();
        await foreach (var i in Sse.ReadAsync(ms)) items.Add(i);

        Assert.Equal(2, items.Count);
        Assert.Equal(("a", "one"), items[0]);
        Assert.Equal(((string?)null, "two\nthree"), items[1]);
    }
}

public class OpenAiAdapterTests
{
    private static ProviderConfig Cfg(ProviderKind kind = ProviderKind.OpenAI) =>
        new("p", kind, "P", "https://example.test/v1");

    [Fact]
    public async Task Streams_deltas_and_usage_and_sends_bearer_key()
    {
        var sse = "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}],\"usage\":null}\n\n" +
                  "data: {\"choices\":[{\"delta\":{\"content\":\"lo\"},\"finish_reason\":\"stop\"}],\"usage\":null}\n\n" +
                  "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":5,\"completion_tokens\":2}}\n\n" +
                  "data: [DONE]\n\n";
        var handler = new StubHandler((_, _) => StubHandler.Sse(sse));
        var adapter = new OpenAiCompatibleAdapter(new HttpClient(handler));

        var req = new ChatRequest("gpt-x", [new ChatMessage(ChatRole.User, "hi")], 0.2, 100);
        var chunks = new List<ChatChunk>();
        await foreach (var c in adapter.StreamChatAsync(Cfg(), "sk-secret", req, CancellationToken.None)) chunks.Add(c);

        Assert.Equal("Hello", string.Concat(chunks.Select(c => c.TextDelta)));
        var last = chunks[^1];
        Assert.True(last.Done);
        Assert.Equal("stop", last.FinishReason);
        Assert.Equal(new TokenUsage(5, 2), last.Usage);

        var (sent, body) = handler.Calls.Single();
        Assert.Equal("https://example.test/v1/chat/completions", sent.RequestUri!.ToString());
        Assert.Equal("Bearer sk-secret", sent.Headers.Authorization!.ToString());
        using var doc = JsonDocument.Parse(body);
        Assert.True(doc.RootElement.GetProperty("stream").GetBoolean());
        Assert.Equal(100, doc.RootElement.GetProperty("max_completion_tokens").GetInt32());
        Assert.Equal("user", doc.RootElement.GetProperty("messages")[0].GetProperty("role").GetString());
    }

    [Fact]
    public async Task Custom_endpoints_use_max_tokens_and_no_stream_options()
    {
        var handler = new StubHandler((_, _) => StubHandler.Sse("data: [DONE]\n\n"));
        var adapter = new OpenAiCompatibleAdapter(new HttpClient(handler));
        var req = new ChatRequest("m", [new ChatMessage(ChatRole.User, "hi")], null, 50);
        await foreach (var _ in adapter.StreamChatAsync(Cfg(ProviderKind.OpenAICompatible), null, req, CancellationToken.None)) { }

        using var doc = JsonDocument.Parse(handler.Calls.Single().Body);
        Assert.Equal(50, doc.RootElement.GetProperty("max_tokens").GetInt32());
        Assert.False(doc.RootElement.TryGetProperty("stream_options", out _));
        Assert.Null(handler.Calls.Single().Request.Headers.Authorization);
    }

    [Fact]
    public async Task Rate_limit_maps_to_retryable_error_and_redacts_key()
    {
        var handler = new StubHandler((_, _) =>
        {
            var r = new HttpResponseMessage((HttpStatusCode)429)
            {
                Content = new StringContent("{\"error\":{\"message\":\"slow down sk-secret\"}}"),
            };
            r.Headers.RetryAfter = new System.Net.Http.Headers.RetryConditionHeaderValue(TimeSpan.FromSeconds(7));
            return r;
        });
        var adapter = new OpenAiCompatibleAdapter(new HttpClient(handler));

        var ex = await Assert.ThrowsAsync<ProviderException>(async () =>
        {
            await foreach (var _ in adapter.StreamChatAsync(Cfg(), "sk-secret",
                               new ChatRequest("m", [new ChatMessage(ChatRole.User, "x")]), CancellationToken.None)) { }
        });
        Assert.Equal("rate_limited", ex.Code);
        Assert.True(ex.Retryable);
        Assert.Equal(TimeSpan.FromSeconds(7), ex.RetryAfter);
        Assert.DoesNotContain("sk-secret", ex.Message);
    }

    [Fact]
    public async Task Auth_failure_maps_to_auth_code()
    {
        var handler = new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.Unauthorized)
        {
            Content = new StringContent("{\"error\":{\"message\":\"bad key\"}}"),
        });
        var adapter = new OpenAiCompatibleAdapter(new HttpClient(handler));
        var ex = await Assert.ThrowsAsync<ProviderException>(() => adapter.ListModelsAsync(Cfg(), "k", CancellationToken.None));
        Assert.Equal("auth", ex.Code);
    }

    [Fact]
    public async Task Lists_models_filters_non_chat_openai_models_and_reads_openrouter_metadata()
    {
        var json = "{\"data\":[{\"id\":\"gpt-4o\"},{\"id\":\"text-embedding-3-small\"},{\"id\":\"whisper-1\"}]}";
        var adapter = new OpenAiCompatibleAdapter(new HttpClient(new StubHandler((_, _) =>
            new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json) })));
        var models = await adapter.ListModelsAsync(Cfg(), "k", CancellationToken.None);
        Assert.Equal(new[] { "gpt-4o" }, models.Select(m => m.Id));
        Assert.Null(models[0].SupportsVision); // unknown stays unknown

        var orJson = "{\"data\":[{\"id\":\"a/b\",\"name\":\"B\",\"context_length\":8000," +
                     "\"architecture\":{\"input_modalities\":[\"text\",\"image\"]},\"supported_parameters\":[\"tools\"]}]}";
        var or = new OpenAiCompatibleAdapter(new HttpClient(new StubHandler((_, _) =>
            new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(orJson) })));
        var m = (await or.ListModelsAsync(Cfg(ProviderKind.OpenRouter), "k", CancellationToken.None)).Single();
        Assert.Equal(new ModelInfo("a/b", "B", 8000, true, true), m);
    }
}

public class AnthropicAdapterTests
{
    [Fact]
    public async Task Streams_text_deltas_with_system_prompt_and_usage()
    {
        var sse =
            "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":11}}}\n\n" +
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"Hi\"}}\n\n" +
            "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\" there\"}}\n\n" +
            "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"},\"usage\":{\"output_tokens\":4}}\n\n" +
            "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n";
        var handler = new StubHandler((_, _) => StubHandler.Sse(sse));
        var adapter = new AnthropicAdapter(new HttpClient(handler));
        var cfg = new ProviderConfig("a", ProviderKind.Anthropic, "A", "https://api.anthropic.test");

        var chunks = new List<ChatChunk>();
        await foreach (var c in adapter.StreamChatAsync(cfg, "key", new ChatRequest("claude-x",
                           [new ChatMessage(ChatRole.System, "Be brief."), new ChatMessage(ChatRole.User, "hello")]), CancellationToken.None))
            chunks.Add(c);

        Assert.Equal("Hi there", string.Concat(chunks.Select(c => c.TextDelta)));
        Assert.Equal("end_turn", chunks[^1].FinishReason);
        Assert.Equal(new TokenUsage(11, 4), chunks[^1].Usage);

        var (sent, body) = handler.Calls.Single();
        Assert.Equal("https://api.anthropic.test/v1/messages", sent.RequestUri!.ToString());
        Assert.Equal("key", sent.Headers.GetValues("x-api-key").Single());
        Assert.True(sent.Headers.Contains("anthropic-version"));
        using var doc = JsonDocument.Parse(body);
        Assert.Equal("Be brief.", doc.RootElement.GetProperty("system").GetString());
        Assert.Equal(1, doc.RootElement.GetProperty("messages").GetArrayLength());
        Assert.True(doc.RootElement.GetProperty("max_tokens").GetInt32() > 0);
    }

    [Fact]
    public async Task Mid_stream_error_event_throws()
    {
        var sse = "data: {\"type\":\"error\",\"error\":{\"message\":\"overloaded\"}}\n\n";
        var adapter = new AnthropicAdapter(new HttpClient(new StubHandler((_, _) => StubHandler.Sse(sse))));
        var cfg = new ProviderConfig("a", ProviderKind.Anthropic, "A", "https://api.anthropic.test");
        var ex = await Assert.ThrowsAsync<ProviderException>(async () =>
        {
            await foreach (var _ in adapter.StreamChatAsync(cfg, "k", new ChatRequest("m", [new ChatMessage(ChatRole.User, "x")]), CancellationToken.None)) { }
        });
        Assert.Equal("upstream_error", ex.Code);
    }
}

public class GeminiAdapterTests
{
    private static readonly ProviderConfig Cfg = new("g", ProviderKind.Gemini, "G", "https://gemini.test/v1beta");

    [Fact]
    public async Task Streams_text_skips_thoughts_and_maps_roles()
    {
        var sse =
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"plan\",\"thought\":true},{\"text\":\"Hel\"}]}}]}\n\n" +
            "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"lo\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":3,\"candidatesTokenCount\":2}}\n\n";
        var handler = new StubHandler((_, _) => StubHandler.Sse(sse));
        var adapter = new GeminiAdapter(new HttpClient(handler));

        var chunks = new List<ChatChunk>();
        await foreach (var c in adapter.StreamChatAsync(Cfg, "gk", new ChatRequest("gemini-x",
                           [new ChatMessage(ChatRole.User, "hi"), new ChatMessage(ChatRole.Assistant, "yo"), new ChatMessage(ChatRole.User, "again")]), CancellationToken.None))
            chunks.Add(c);

        Assert.Equal("Hello", string.Concat(chunks.Select(c => c.TextDelta)));
        Assert.Equal("STOP", chunks[^1].FinishReason);
        Assert.Equal(new TokenUsage(3, 2), chunks[^1].Usage);

        var (sent, body) = handler.Calls.Single();
        Assert.Equal("https://gemini.test/v1beta/models/gemini-x:streamGenerateContent?alt=sse", sent.RequestUri!.ToString());
        Assert.Equal("gk", sent.Headers.GetValues("x-goog-api-key").Single());
        Assert.DoesNotContain("gk", sent.RequestUri.ToString()); // key must never be in the URL
        using var doc = JsonDocument.Parse(body);
        Assert.Equal("model", doc.RootElement.GetProperty("contents")[1].GetProperty("role").GetString());
    }

    [Fact]
    public async Task Lists_only_generate_content_models()
    {
        var json = "{\"models\":[{\"name\":\"models/gemini-x\",\"displayName\":\"Gemini X\",\"inputTokenLimit\":1000,\"supportedGenerationMethods\":[\"generateContent\"]}," +
                   "{\"name\":\"models/embed\",\"supportedGenerationMethods\":[\"embedContent\"]}]}";
        var adapter = new GeminiAdapter(new HttpClient(new StubHandler((_, _) =>
            new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json) })));
        var models = await adapter.ListModelsAsync(Cfg, "k", CancellationToken.None);
        Assert.Equal(new ModelInfo("gemini-x", "Gemini X", 1000), models.Single());
    }
}

public class SecretStoreTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "shift-test-" + Guid.NewGuid().ToString("N"));
    public SecretStoreTests() => Directory.CreateDirectory(_dir);
    public void Dispose() => Directory.Delete(_dir, true);

    [Fact]
    public async Task Round_trips_without_writing_plaintext()
    {
        var store = new FileSecretStore(Path.Combine(_dir, "s.json"), new AesKeyFileProtector(Path.Combine(_dir, "s.key")));
        await store.SetAsync("provider:x", "sk-very-secret");
        Assert.Equal("sk-very-secret", await store.GetAsync("provider:x"));
        Assert.DoesNotContain("sk-very-secret", File.ReadAllText(Path.Combine(_dir, "s.json")));

        // A fresh instance with the same key file can read it back.
        var again = new FileSecretStore(Path.Combine(_dir, "s.json"), new AesKeyFileProtector(Path.Combine(_dir, "s.key")));
        Assert.Equal("sk-very-secret", await again.GetAsync("provider:x"));

        Assert.True(await again.DeleteAsync("provider:x"));
        Assert.Null(await again.GetAsync("provider:x"));
        Assert.False(await again.DeleteAsync("provider:x"));
    }

    [Fact]
    public void Tampered_ciphertext_is_rejected()
    {
        var p = new AesKeyFileProtector(Path.Combine(_dir, "k"));
        var blob = p.Protect(Encoding.UTF8.GetBytes("hello"));
        blob[^1] ^= 0xFF;
        Assert.ThrowsAny<System.Security.Cryptography.CryptographicException>(() => p.Unprotect(blob));
    }

    [Fact]
    public void Key_file_is_user_only_on_unix()
    {
        if (OperatingSystem.IsWindows()) return;
        _ = new AesKeyFileProtector(Path.Combine(_dir, "k"));
        Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(Path.Combine(_dir, "k")));
    }
}

public class ProviderServiceTests : IDisposable
{
    private readonly string _dir = Path.Combine(Path.GetTempPath(), "shift-test-" + Guid.NewGuid().ToString("N"));

    private sealed class FakeAdapter : IProviderAdapter
    {
        public ProviderKind[] Kinds { get; } = Enum.GetValues<ProviderKind>();
        public string? SeenKey;
        public Task<IReadOnlyList<ModelInfo>> ListModelsAsync(ProviderConfig cfg, string? apiKey, CancellationToken ct)
        {
            SeenKey = apiKey;
            return Task.FromResult<IReadOnlyList<ModelInfo>>([new ModelInfo("m1", "M1")]);
        }
        public async IAsyncEnumerable<ChatChunk> StreamChatAsync(ProviderConfig cfg, string? apiKey, ChatRequest request,
            [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
        {
            SeenKey = apiKey;
            await Task.Yield();
            yield return ChatChunk.Delta("ok");
            yield return ChatChunk.Final("stop", null);
        }
    }

    private (ProviderService Svc, FakeAdapter Adapter) Create()
    {
        var paths = new ShiftPaths(_dir);
        var secrets = new FileSecretStore(paths.File("s.json"), new AesKeyFileProtector(paths.File("s.key")));
        var adapter = new FakeAdapter();
        return (new ProviderService(new JsonProviderStore(paths), secrets, [adapter]), adapter);
    }

    public void Dispose() { if (Directory.Exists(_dir)) Directory.Delete(_dir, true); }

    [Fact]
    public async Task Config_persists_and_key_never_appears_in_provider_file()
    {
        var (svc, _) = Create();
        await svc.UpsertAsync("openai-main", ProviderKind.OpenAI, null, null, null);
        await svc.SetKeyAsync("openai-main", "sk-topsecret");

        var status = Assert.Single(await svc.ListAsync());
        Assert.True(status.HasKey);
        Assert.False(status.IsLocal);
        Assert.Equal("https://api.openai.com/v1", status.BaseUrl);
        Assert.DoesNotContain("sk-topsecret", File.ReadAllText(Path.Combine(_dir, "providers.json")));

        var (svc2, _) = Create(); // new instance, same files
        Assert.Single(await svc2.ListAsync());
    }

    [Theory]
    [InlineData("Bad Id", "https://x.test")]
    [InlineData("ok", "ftp://x.test")]
    [InlineData("ok", "http://api.example.com/v1")]   // plain http to a remote host
    [InlineData("ok", "https://user:pw@x.test")]      // credentials in URL
    public async Task Invalid_input_is_rejected(string id, string url)
    {
        var (svc, _) = Create();
        var ex = await Assert.ThrowsAsync<ProviderException>(() => svc.UpsertAsync(id, ProviderKind.OpenAICompatible, null, url, null));
        Assert.Equal("invalid", ex.Code);
    }

    [Fact]
    public async Task Local_http_is_allowed_and_flagged_local()
    {
        var (svc, _) = Create();
        var s = await svc.UpsertAsync("ollama", ProviderKind.Ollama, null, null, null);
        Assert.True(s.IsLocal);
        var lan = await svc.UpsertAsync("lan", ProviderKind.OpenAICompatible, "LAN box", "http://192.168.1.20:8000/v1", null);
        Assert.True(lan.IsLocal);
    }

    [Fact]
    public async Task Chat_requires_key_for_hosted_providers_but_not_for_ollama()
    {
        var (svc, adapter) = Create();
        await svc.UpsertAsync("claude", ProviderKind.Anthropic, null, null, null);
        var req = new ChatRequest("m", [new ChatMessage(ChatRole.User, "hi")]);

        var ex = await Assert.ThrowsAsync<ProviderException>(() => svc.StartChatAsync("claude", req));
        Assert.Equal("key_missing", ex.Code);

        await svc.SetKeyAsync("claude", "k1");
        var stream = await svc.StartChatAsync("claude", req);
        await foreach (var _ in stream) { }
        Assert.Equal("k1", adapter.SeenKey);

        await svc.UpsertAsync("local", ProviderKind.Ollama, null, null, null);
        await foreach (var _ in await svc.StartChatAsync("local", req)) { }
        Assert.Null(adapter.SeenKey);
    }

    [Fact]
    public async Task Unknown_provider_and_empty_conversation_are_reported()
    {
        var (svc, _) = Create();
        var e1 = await Assert.ThrowsAsync<ProviderException>(() => svc.ListModelsAsync("nope"));
        Assert.Equal("provider_not_found", e1.Code);

        await svc.UpsertAsync("local", ProviderKind.Ollama, null, null, null);
        var e2 = await Assert.ThrowsAsync<ProviderException>(() =>
            svc.StartChatAsync("local", new ChatRequest("m", [new ChatMessage(ChatRole.System, "only system")])));
        Assert.Equal("invalid", e2.Code);
    }

    [Fact]
    public async Task Deleting_a_provider_removes_its_key()
    {
        var (svc, _) = Create();
        await svc.UpsertAsync("claude", ProviderKind.Anthropic, null, null, null);
        await svc.SetKeyAsync("claude", "k1");
        await svc.DeleteAsync("claude");
        await svc.UpsertAsync("claude", ProviderKind.Anthropic, null, null, null);
        Assert.False(Assert.Single(await svc.ListAsync()).HasKey);
    }
}

public class TokenAuthTests
{
    [Theory]
    [InlineData(null, null, null, true)]            // dev mode: no token configured
    [InlineData("abc", "Bearer abc", null, true)]
    [InlineData("abc", null, "abc", true)]
    [InlineData("abc", "Bearer nope", null, false)]
    [InlineData("abc", null, null, false)]
    [InlineData("abc", "abc", null, false)]         // missing Bearer scheme
    public void Validates_token(string? expected, string? header, string? query, bool ok)
        => Assert.Equal(ok, TokenAuth.IsAuthorized(expected, header, query));
}
