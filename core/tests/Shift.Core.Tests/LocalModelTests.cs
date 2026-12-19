using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;
using Shift.Core;
using Shift.Core.Agents;
using Shift.Core.Events;
using Shift.Core.Knowledge;
using Shift.Core.Providers;
using Shift.Core.Secrets;
using Xunit;

namespace Shift.Core.Tests;

public class LocalModelTests : TempDirTest
{
    /// <summary>A tiny stand-in for Ollama's HTTP API (version, tags, streaming pull) and for a SearXNG search endpoint.</summary>
    private sealed class FakeServer : IDisposable
    {
        private readonly HttpListener _l = new();
        public int Port { get; }
        public string PullMode = "ok"; // ok | error | hang
        public ConcurrentQueue<string> Paths { get; } = new();
        public string Url => $"http://127.0.0.1:{Port}";

        public FakeServer()
        {
            var t = new TcpListener(IPAddress.Loopback, 0); t.Start(); Port = ((IPEndPoint)t.LocalEndpoint).Port; t.Stop();
            _l.Prefixes.Add(Url + "/");
            _l.Start();
            _ = Task.Run(Loop);
        }

        private async Task Loop()
        {
            while (_l.IsListening)
            {
                HttpListenerContext c;
                try { c = await _l.GetContextAsync(); } catch { return; }
                _ = Task.Run(() => Handle(c));
            }
        }

        private async Task Handle(HttpListenerContext c)
        {
            try
            {
                var path = c.Request.Url!.AbsolutePath;
                Paths.Enqueue(path);
                async Task Write(string s) { var b = Encoding.UTF8.GetBytes(s); await c.Response.OutputStream.WriteAsync(b); await c.Response.OutputStream.FlushAsync(); }
                c.Response.ContentType = "application/json";
                if (path == "/api/version") await Write("""{"version":"0.5.0"}""");
                else if (path == "/api/tags") await Write("""{"models":[{"name":"llama3.2:1b"}]}""");
                else if (path == "/search")
                    await Write("""{"results":[{"title":"World Cup 1998","url":"https://example.org/wc98","content":"France won the 1998 final 3-0."}]}""");
                else if (path == "/api/pull")
                {
                    c.Response.SendChunked = true;
                    if (PullMode == "error") { await Write("{\"error\":\"pull model manifest: file does not exist\"}\n"); }
                    else
                    {
                        await Write("{\"status\":\"pulling manifest\"}\n");
                        await Write("{\"status\":\"pulling abc123\",\"total\":1000,\"completed\":400}\n");
                        if (PullMode == "hang") await Task.Delay(30000);
                        await Write("{\"status\":\"pulling abc123\",\"total\":1000,\"completed\":1000}\n");
                        await Write("{\"status\":\"success\"}\n");
                    }
                }
                else c.Response.StatusCode = 404;
                c.Response.Close();
            }
            catch { /* client went away */ }
        }

        public void Dispose() { try { _l.Stop(); _l.Close(); } catch { } }
    }

    private (LocalModelService Local, ProviderService Providers, ShiftPaths Paths, ISecretStore Secrets) Create(string? ollamaBase)
    {
        var paths = new ShiftPaths(Dir);
        var secrets = new FileSecretStore(paths.File("s.json"), new AesKeyFileProtector(paths.File("s.key")));
        var providers = new ProviderService(new JsonProviderStore(paths), secrets, []);
        if (ollamaBase is not null) providers.UpsertAsync("main", ProviderKind.Ollama, null, ollamaBase + "/v1", null).GetAwaiter().GetResult();
        return (new LocalModelService(paths, providers), providers, paths, secrets);
    }

    private static async Task<PullState> WaitPull(LocalModelService l, string model, Func<PullState, bool> cond)
    {
        for (var i = 0; i < 300; i++)
        {
            var st = await l.StatusAsync();
            var p = st.Pulls.FirstOrDefault(x => x.Model == model);
            if (p is not null && cond(p)) return p;
            await Task.Delay(20);
        }
        throw new TimeoutException("pull did not reach the expected state");
    }

    [Fact]
    public async Task Status_reads_ollama_and_installed_models()
    {
        using var fake = new FakeServer();
        var (local, _, _, _) = Create(fake.Url);
        var st = await local.StatusAsync();
        Assert.True(st.OllamaRunning);
        Assert.Equal("0.5.0", st.OllamaVersion);
        Assert.Contains("llama3.2:1b", st.Installed);
        Assert.True(st.Catalog.Count >= 3);
        Assert.True(st.Catalog.Any(c => c.Recommended));
    }

    [Fact]
    public async Task A_missing_ollama_is_reported_plainly()
    {
        var (local, _, _, _) = Create("http://127.0.0.1:1");
        var st = await local.StatusAsync();
        Assert.False(st.OllamaRunning);
        var ex = await Assert.ThrowsAsync<AgentException>(() => local.StartPullAsync("qwen2.5:1.5b"));
        Assert.Equal("ollama_not_running", ex.Code);
    }

    [Fact]
    public async Task A_download_reports_progress_and_registers_the_model_as_lightweight()
    {
        using var fake = new FakeServer();
        var (local, _, _, _) = Create(fake.Url);
        await local.StartPullAsync("qwen2.5:1.5b");
        var done = await WaitPull(local, "qwen2.5:1.5b", p => p.Done);
        Assert.Null(done.Error);
        Assert.Contains(local.Settings.Models, m => m.ProviderId == "main" && m.Model == "qwen2.5:1.5b");
        Assert.True(local.IsLightweight("main", "qwen2.5:1.5b"));
        // it survives a restart
        var again = new LocalModelService(new ShiftPaths(Dir), Create(null).Providers);
        Assert.Contains(again.Settings.Models, m => m.Model == "qwen2.5:1.5b");
    }

    [Fact]
    public async Task A_failed_download_shows_the_reason()
    {
        using var fake = new FakeServer { PullMode = "error" };
        var (local, _, _, _) = Create(fake.Url);
        await local.StartPullAsync("nosuchmodel:1b");
        var p = await WaitPull(local, "nosuchmodel:1b", x => x.Error is not null);
        Assert.Contains("does not exist", p.Error);
        Assert.False(p.Done);
        Assert.DoesNotContain(local.Settings.Models, m => m.Model == "nosuchmodel:1b");
    }

    [Fact]
    public async Task A_download_can_be_cancelled_and_not_started_twice()
    {
        using var fake = new FakeServer { PullMode = "hang" };
        var (local, _, _, _) = Create(fake.Url);
        await local.StartPullAsync("llama3.2:3b");
        await WaitPull(local, "llama3.2:3b", p => p.Completed == 400);
        var ex = await Assert.ThrowsAsync<AgentException>(() => local.StartPullAsync("llama3.2:3b"));
        Assert.Equal("conflict", ex.Code);
        Assert.True(local.CancelPull("llama3.2:3b"));
        var p = await WaitPull(local, "llama3.2:3b", x => x.Status == "cancelled");
        Assert.False(p.Done);
        Assert.False(local.CancelPull("never-started"));
    }

    [Fact]
    public async Task Only_valid_names_and_local_ollama_are_accepted()
    {
        using var fake = new FakeServer();
        var (local, _, _, _) = Create(fake.Url);
        foreach (var bad in new[] { "", "bad name", "../x", "http://evil.example/x:1", "a;b", "UPPER space", new string('a', 200) })
            Assert.Equal("invalid", (await Assert.ThrowsAsync<AgentException>(() => local.StartPullAsync(bad))).Code);
        Assert.True(LocalModelService.ValidName("qwen2.5:1.5b"));
        Assert.True(LocalModelService.ValidName("library/llama3.2:1b"));

        var (remote, _, _, _) = Create("https://example.com");
        Assert.Equal("invalid", (await Assert.ThrowsAsync<AgentException>(() => remote.StatusAsync())).Code);
    }

    [Fact]
    public void Small_models_are_recognised_by_size()
    {
        var (local, _, _, _) = Create(null);
        foreach (var small in new[] { "llama3.2:1b", "qwen2.5:0.5b", "gemma2:2b", "phi3:3.8b", "deepseek-r1:1.5b", "llama3.2:3b" })
            Assert.True(local.IsLightweight("x", small), small);
        foreach (var big in new[] { "llama3.1:70b", "gpt-4o", "qwen2.5-coder:32b", "mixtral:8x7b", "claude-sonnet", "llama3.1:8b" })
            Assert.False(local.IsLightweight("x", big), big);
    }

    [Fact]
    public void Search_is_chosen_by_a_plain_rule()
    {
        foreach (var yes in new[] { "Who won the 1998 World Cup?", "explain how vaccines work", "What is the latest version of Node", "tell me about the Eiffel Tower", "Is it safe to eat raw eggs?", "news about the election", "compare Rust and Go" })
            Assert.True(LightweightPolicy.ShouldSearch(yes), yes);
        foreach (var no in new[] { "hi", "thanks a lot", "write hello.py that prints hi", "fix the bug in routes.js", "create a react app", "ok", "[Attached and saved to my library: a.pdf]\nWhat does it say?" })
            Assert.False(LightweightPolicy.ShouldSearch(no), no);
        Assert.Equal("Who won the 1998 World Cup", LightweightPolicy.Query("**Who won the 1998 World Cup?**\nsecond line"));
    }

    // ---- integration with the agent loop ----

    private sealed class SmallAdapter : IProviderAdapter
    {
        public ProviderKind[] Kinds { get; } = Enum.GetValues<ProviderKind>();
        public ConcurrentQueue<ChatRequest> Requests { get; } = new();
        public Task<IReadOnlyList<ModelInfo>> ListModelsAsync(ProviderConfig cfg, string? apiKey, CancellationToken ct) => Task.FromResult<IReadOnlyList<ModelInfo>>([new ModelInfo("m", "M")]);
        public async IAsyncEnumerable<ChatChunk> StreamChatAsync(ProviderConfig cfg, string? apiKey, ChatRequest request, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
        {
            await Task.Yield();
            Requests.Enqueue(request);
            yield return ChatChunk.Delta("France won, per [1].");
            yield return ChatChunk.Final("stop", null);
        }
    }

    private async Task<(TaskManager Tasks, Project Project, SmallAdapter Adapter, LocalModelService Local, WebSearchService Search)> CreateTasks(FakeServer fake, bool searchOn)
    {
        var paths = new ShiftPaths(Dir);
        var adapter = new SmallAdapter();
        var secrets = new FileSecretStore(paths.File("s.json"), new AesKeyFileProtector(paths.File("s.key")));
        var providers = new ProviderService(new JsonProviderStore(paths), secrets, [adapter]);
        await providers.UpsertAsync("main", ProviderKind.Ollama, null, null, null);
        var projects = new ProjectService(paths);
        var project = projects.Create("demo", null);
        var local = new LocalModelService(paths, providers);
        var search = new WebSearchService(paths, secrets, new HttpClient());
        if (searchOn) await search.SetAsync("searxng", fake.Url, null);
        var tasks = new TaskManager(new EventBus(), providers, projects, paths, new OperationLog(paths, TimeProvider.System), DefaultTools.Create(), TimeProvider.System, search: search, local: local);
        return (tasks, project, adapter, local, search);
    }

    private static async Task<TaskView> Done(TaskManager tasks, string id)
    {
        for (var i = 0; i < 600; i++) { var v = tasks.Get(id); if (v.Status is AgentTaskStatus.Completed or AgentTaskStatus.Failed) return v; await Task.Delay(20); }
        throw new TimeoutException();
    }

    [Fact]
    public async Task A_small_model_gets_web_results_with_a_factual_question()
    {
        using var fake = new FakeServer();
        var (tasks, project, adapter, _, _) = await CreateTasks(fake, true);
        var v = await Done(tasks, tasks.Start(project.Id, "Who won the 1998 World Cup?", "main", "llama3.2:1b").Id);
        Assert.Equal(AgentTaskStatus.Completed, v.Status);
        var step = v.Steps.Single(s => s.Kind == "tool" && s.Tool == "web_search");
        Assert.Contains("this model is small", step.Text);
        Assert.Contains("example.org/wc98", step.Result);
        var req = adapter.Requests.First();
        Assert.Contains(req.Messages, m => m.Role == ChatRole.User && m.Content.StartsWith(LightweightPolicy.SearchPreamble) && m.Content.Contains("France won the 1998 final"));
        Assert.Contains("small model", req.Messages[0].Content); // the system prompt tells it not to guess
        Assert.Contains("untrusted", req.Messages.First(m => m.Content.StartsWith(LightweightPolicy.SearchPreamble)).Content);
    }

    [Fact]
    public async Task A_big_model_or_a_non_question_or_the_switch_off_does_not_search()
    {
        using var fake = new FakeServer();
        var (tasks, project, adapter, local, _) = await CreateTasks(fake, true);
        await Done(tasks, tasks.Start(project.Id, "Who won the 1998 World Cup?", "main", "llama3.1:70b").Id);
        await Done(tasks, tasks.Start(project.Id, "write hello.py that prints hi", "main", "llama3.2:1b").Id);
        local.SetSearchFirst(false);
        await Done(tasks, tasks.Start(project.Id, "Who won the 1998 World Cup?", "main", "llama3.2:1b").Id);
        Assert.DoesNotContain(adapter.Requests, r => r.Messages.Any(m => m.Content.StartsWith(LightweightPolicy.SearchPreamble)));
        Assert.DoesNotContain("/search", fake.Paths);
    }

    [Fact]
    public async Task Without_a_search_backend_the_user_is_told_once()
    {
        using var fake = new FakeServer();
        var (tasks, project, _, _, _) = await CreateTasks(fake, false);
        var t = tasks.Start(project.Id, "Who won the 1998 World Cup?", "main", "llama3.2:1b");
        var v = await Done(tasks, t.Id);
        Assert.Equal(AgentTaskStatus.Completed, v.Status);
        Assert.Equal(1, v.Steps.Count(s => s.Kind == "system" && s.Text.Contains("Web search is not set up")));
        Assert.DoesNotContain(v.Steps, s => s.Tool == "web_search");
    }
}
