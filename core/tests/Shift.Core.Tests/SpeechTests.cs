using System.Net;
using System.Net.Http.Headers;
using System.Text;
using Shift.Core;
using Shift.Core.Providers;
using Shift.Core.Secrets;
using Xunit;

namespace Shift.Core.Tests;

public class SpeechTests : TempDirTest
{
    private static ProviderConfig Cfg(ProviderKind kind = ProviderKind.OpenAI) => new("p", kind, "P", "https://example.test/v1");

    [Fact]
    public async Task Transcription_posts_multipart_with_model_file_and_key_and_returns_text()
    {
        var handler = new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.OK)
        { Content = new StringContent("{\"text\":\" hello there \"}", Encoding.UTF8, "application/json") });
        var adapter = new OpenAiCompatibleAdapter(new HttpClient(handler));
        var text = await adapter.TranscribeAsync(Cfg(), "sk-secret", "whisper-1", [1, 2, 3], "audio/webm;codecs=opus", "fa-IR", default);

        Assert.Equal(" hello there ", text);
        var (req, body) = Assert.Single(handler.Calls);
        Assert.Equal("https://example.test/v1/audio/transcriptions", req.RequestUri!.ToString());
        Assert.Equal("Bearer", req.Headers.Authorization!.Scheme);
        Assert.StartsWith("multipart/form-data", req.Content!.Headers.ContentType!.MediaType!);
        Assert.Contains("name=model", body); Assert.Contains("whisper-1", body);
        Assert.Contains("filename=speech.webm", body);
        Assert.Contains("name=language", body); Assert.Contains("\r\nfa\r\n", body);
    }

    [Fact]
    public async Task Transcription_without_text_field_is_reported_not_guessed()
    {
        var adapter = new OpenAiCompatibleAdapter(new HttpClient(new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.OK)
        { Content = new StringContent("{\"result\":1}", Encoding.UTF8, "application/json") })));
        var ex = await Assert.ThrowsAsync<ProviderException>(() => adapter.TranscribeAsync(Cfg(), null, "m", [1], "audio/wav", null, default));
        Assert.Equal("invalid_response", ex.Code);
    }

    [Fact]
    public async Task Speech_posts_json_and_returns_the_audio_bytes()
    {
        var handler = new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.OK)
        { Content = new ByteArrayContent([9, 8, 7]) { Headers = { ContentType = new MediaTypeHeaderValue("audio/mpeg") } } });
        var adapter = new OpenAiCompatibleAdapter(new HttpClient(handler));
        var (audio, type) = await adapter.SpeakAsync(Cfg(), "k", "tts-1", "alloy", "Hi there.", default);

        Assert.Equal(new byte[] { 9, 8, 7 }, audio);
        Assert.Equal("audio/mpeg", type);
        var (req, body) = Assert.Single(handler.Calls);
        Assert.Equal("https://example.test/v1/audio/speech", req.RequestUri!.ToString());
        Assert.Contains("\"voice\":\"alloy\"", body); Assert.Contains("\"input\":\"Hi there.\"", body); Assert.Contains("\"model\":\"tts-1\"", body);
    }

    [Fact]
    public async Task Speech_answered_with_json_is_an_error()
    {
        var adapter = new OpenAiCompatibleAdapter(new HttpClient(new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.OK)
        { Content = new StringContent("{}", Encoding.UTF8, "application/json") })));
        var ex = await Assert.ThrowsAsync<ProviderException>(() => adapter.SpeakAsync(Cfg(), null, "m", "v", "x", default));
        Assert.Equal("invalid_response", ex.Code);
    }

    [Fact]
    public async Task Provider_errors_are_mapped_and_the_key_is_not_leaked()
    {
        var adapter = new OpenAiCompatibleAdapter(new HttpClient(new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.Unauthorized)
        { Content = new StringContent("{\"error\":{\"message\":\"bad key sk-secret\"}}", Encoding.UTF8, "application/json") })));
        var ex = await Assert.ThrowsAsync<ProviderException>(() => adapter.SpeakAsync(Cfg(), "sk-secret", "m", "v", "x", default));
        Assert.Equal("auth", ex.Code);
        Assert.DoesNotContain("sk-secret", ex.Message);
    }

    private async Task<(ProviderService Svc, StubHandler Handler)> Service(ProviderKind kind)
    {
        var paths = new ShiftPaths(Dir);
        var handler = new StubHandler((req, _) => req.RequestUri!.AbsolutePath.EndsWith("/speech")
            ? new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent([1]) { Headers = { ContentType = new MediaTypeHeaderValue("audio/mpeg") } } }
            : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{\"text\":\"ok\"}", Encoding.UTF8, "application/json") });
        var svc = new ProviderService(new JsonProviderStore(paths),
            new FileSecretStore(paths.File("s.json"), new AesKeyFileProtector(paths.File("s.key"))),
            [new OpenAiCompatibleAdapter(new HttpClient(handler)), new AnthropicAdapter(new HttpClient(handler))]);
        await svc.UpsertAsync("p", kind, "P", kind == ProviderKind.OpenAI ? "https://example.test/v1" : null, true);
        await svc.SetKeyAsync("p", "key");
        return (svc, handler);
    }

    [Fact]
    public async Task Service_validates_input_before_calling_the_provider()
    {
        var (svc, handler) = await Service(ProviderKind.OpenAI);
        Assert.Equal("invalid", (await Assert.ThrowsAsync<ProviderException>(() => svc.TranscribeAsync("p", "", [1], "audio/webm", null))).Code);
        Assert.Equal("invalid", (await Assert.ThrowsAsync<ProviderException>(() => svc.TranscribeAsync("p", "m", [], "audio/webm", null))).Code);
        Assert.Equal("invalid", (await Assert.ThrowsAsync<ProviderException>(() => svc.SpeakAsync("p", "m", "v", "   "))).Code);
        Assert.Equal("invalid", (await Assert.ThrowsAsync<ProviderException>(() => svc.SpeakAsync("p", "m", "", "text"))).Code);
        Assert.Equal("invalid", (await Assert.ThrowsAsync<ProviderException>(() => svc.SpeakAsync("p", "m", "v", new string('a', 4001)))).Code);
        Assert.Empty(handler.Calls);
        Assert.Equal("ok", await svc.TranscribeAsync("p", "whisper-1", [1, 2], "audio/webm", null));
    }

    [Fact]
    public async Task Providers_without_speech_support_say_so()
    {
        var (svc, _) = await Service(ProviderKind.Anthropic);
        var ex = await Assert.ThrowsAsync<ProviderException>(() => svc.SpeakAsync("p", "m", "v", "hi"));
        Assert.Equal("invalid", ex.Code);
        Assert.Contains("cannot be used for speech", ex.Message);
    }
}
