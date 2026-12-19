using System.Diagnostics;
using System.Net;
using System.Text;
using Shift.Core;
using Shift.Core.Agents;
using Shift.Core.Dev;
using Shift.Core.Events;
using Shift.Core.Secrets;
using Xunit;

namespace Shift.Core.Tests;

public class ProcessHostTests : TempDirTest
{
    private static string Echo(string text) => OperatingSystem.IsWindows() ? $"echo {text}" : $"echo {text}";

    private static async Task<ProcessInfo> WaitDone(ProcessHost h, string id)
    {
        for (var i = 0; i < 100; i++)
        {
            var info = h.Get(id);
            if (info.Status != "running") return info;
            await Task.Delay(50);
        }
        return h.Get(id);
    }

    [Fact]
    public async Task Runs_a_command_and_keeps_its_output_and_exit_code()
    {
        using var host = new ProcessHost(new EventBus(), TimeProvider.System);
        var info = host.Start("p1", Dir, Echo("hello-shift"), "user");
        var done = await WaitDone(host, info.Id);
        Assert.Equal("exited", done.Status);
        Assert.Equal(0, done.ExitCode);
        Assert.Contains("hello-shift", host.ReadOutput(info.Id).Text);
        Assert.Equal("p1", host.ProjectOf(info.Id));
    }

    [Fact]
    public async Task Output_can_be_read_incrementally()
    {
        using var host = new ProcessHost(new EventBus(), TimeProvider.System);
        var info = host.Start("p1", Dir, Echo("abc"), "user");
        await WaitDone(host, info.Id);
        var first = host.ReadOutput(info.Id);
        var second = host.ReadOutput(info.Id, first.Next);
        Assert.Equal("", second.Text);
        Assert.Equal(first.Next, second.Next);
    }

    [Fact]
    public async Task Stop_kills_a_long_running_process()
    {
        if (OperatingSystem.IsWindows()) return;
        using var host = new ProcessHost(new EventBus(), TimeProvider.System);
        var info = host.Start("p1", Dir, "sleep 60", "user");
        Assert.Equal("running", host.Get(info.Id).Status);
        host.Stop(info.Id);
        var done = await WaitDone(host, info.Id);
        Assert.NotEqual("running", done.Status);
    }

    [Fact]
    public async Task Stdin_lines_reach_the_process()
    {
        if (OperatingSystem.IsWindows()) return;
        using var host = new ProcessHost(new EventBus(), TimeProvider.System);
        var info = host.Start("p1", Dir, "read x; echo got-$x", "user");
        host.WriteInput(info.Id, "42");
        var done = await WaitDone(host, info.Id);
        Assert.Contains("got-42", host.ReadOutput(info.Id).Text);
        Assert.Equal("exited", done.Status);
    }

    [Fact]
    public void Too_many_running_processes_per_project_are_refused()
    {
        if (OperatingSystem.IsWindows()) return;
        using var host = new ProcessHost(new EventBus(), TimeProvider.System);
        for (var i = 0; i < ProcessHost.MaxRunningPerProject; i++) host.Start("p1", Dir, "sleep 30", "user");
        var ex = Assert.Throws<AgentException>(() => host.Start("p1", Dir, "sleep 30", "user"));
        Assert.Equal("conflict", ex.Code);
        host.Start("p2", Dir, "sleep 30", "user"); // other projects are unaffected
        host.StopAll("p1"); host.StopAll("p2");
    }

    [Fact]
    public void Empty_and_unknown_requests_are_rejected()
    {
        using var host = new ProcessHost(new EventBus(), TimeProvider.System);
        Assert.Equal("invalid", Assert.Throws<AgentException>(() => host.Start("p1", Dir, "  ", "user")).Code);
        Assert.Equal("not_found", Assert.Throws<AgentException>(() => host.Get("nope")).Code);
    }

    [Fact]
    public async Task Secret_environment_variables_are_not_passed_on()
    {
        if (OperatingSystem.IsWindows()) return;
        Environment.SetEnvironmentVariable("SHIFT_TOKEN_TEST", "leak-me");
        Environment.SetEnvironmentVariable("MY_API_KEY", "leak-me-too");
        try
        {
            using var host = new ProcessHost(new EventBus(), TimeProvider.System);
            var info = host.Start("p1", Dir, "env", "user");
            await WaitDone(host, info.Id);
            var text = host.ReadOutput(info.Id).Text;
            Assert.DoesNotContain("leak-me", text);
            Assert.Contains("PATH=", text);
        }
        finally { Environment.SetEnvironmentVariable("SHIFT_TOKEN_TEST", null); Environment.SetEnvironmentVariable("MY_API_KEY", null); }
    }
}

public class GitTests : TempDirTest
{
    private static bool HasGit()
    {
        try { using var p = Process.Start(new ProcessStartInfo("git", "--version") { RedirectStandardOutput = true, UseShellExecute = false })!; p.WaitForExit(); return p.ExitCode == 0; }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }

    private static Task<(int, string)> G(string dir, params string[] a) => GitRunner.RunAsync(dir, a, TimeSpan.FromSeconds(30), default);

    [Fact]
    public void Parses_porcelain_status()
    {
        var s = GitRunner.ParseStatus("## main...origin/main [ahead 2, behind 1]\n M src/a.cs\n?? new.txt\nA  added.txt\n D gone.txt\nUU both.txt\nR  old.txt -> renamed.txt\n");
        Assert.Equal("main", s.Branch); Assert.Equal("origin/main", s.Upstream);
        Assert.Equal(2, s.Ahead); Assert.Equal(1, s.Behind);
        Assert.Equal(6, s.Changed.Count);
        Assert.Contains(s.Changed, c => c.Path == "new.txt" && c.Status == "new");
        Assert.Contains(s.Changed, c => c.Path == "both.txt" && c.Status == "conflict");
        Assert.Contains(s.Changed, c => c.Path == "renamed.txt" && c.Status == "renamed");
    }

    [Fact]
    public async Task Not_a_repository_is_reported()
    {
        if (!HasGit()) return;
        var s = await GitRunner.StatusAsync(Dir);
        Assert.True(s.Available); Assert.False(s.IsRepo);
    }

    [Fact]
    public async Task Commit_tool_stages_everything_except_secret_looking_files()
    {
        if (!HasGit()) return;
        await G(Dir, "init", "-q");
        File.WriteAllText(Path.Combine(Dir, "a.txt"), "hello");
        File.WriteAllText(Path.Combine(Dir, ".env"), "KEY=abc");
        var ctx = new ToolContext(new Workspace(Dir), _ => { }, TimeProvider.System);
        var tool = new GitCommitTool();
        var args = Args("""{"message":"first commit"}""");
        Assert.True(tool.Inspect(ctx, args).NeedsApproval);

        var res = await tool.ExecuteAsync(ctx, args, default);
        Assert.False(res.IsError, res.Content);
        Assert.Contains(".env", res.Content); // reported as not staged
        var (_, tracked) = await G(Dir, "ls-files");
        Assert.Contains("a.txt", tracked);
        Assert.DoesNotContain(".env", tracked);
        var (_, log) = await G(Dir, "log", "--format=%s");
        Assert.Equal("first commit", log.Trim());
    }

    [Fact]
    public async Task Push_tool_pushes_to_a_local_bare_remote_and_never_takes_flags_as_names()
    {
        if (!HasGit()) return;
        var bare = Path.Combine(Dir, "remote.git");
        var work = Path.Combine(Dir, "work");
        Directory.CreateDirectory(bare); Directory.CreateDirectory(work);
        await G(bare, "init", "-q", "--bare");
        await G(work, "init", "-q", "-b", "main");
        await G(work, "remote", "add", "origin", bare);
        File.WriteAllText(Path.Combine(work, "f.txt"), "x");
        var ctx = new ToolContext(new Workspace(work), _ => { }, TimeProvider.System);
        Assert.False((await new GitCommitTool().ExecuteAsync(ctx, Args("""{"message":"m"}"""), default)).IsError);

        var push = new GitPushTool();
        Assert.True(push.Inspect(ctx, Args("{}")).NeedsApproval);
        Assert.Throws<ToolInputException>(() => push.Inspect(ctx, Args("""{"remote":"--upload-pack=evil"}""")));
        Assert.Throws<ToolInputException>(() => push.Inspect(ctx, Args("""{"branch":"-f"}""")));

        var res = await push.ExecuteAsync(ctx, Args("{}"), default);
        Assert.False(res.IsError, res.Content);
        var (_, heads) = await G(bare, "branch", "--list");
        Assert.Contains("main", heads);
    }
}

public class GitHubServiceTests : TempDirTest
{
    private const string Token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

    private GitHubService Make(StubHandler handler, bool withToken = true)
    {
        var paths = new ShiftPaths(Dir);
        var store = new FileSecretStore(paths.File("s.json"), new AesKeyFileProtector(paths.File("s.key")));
        var svc = new GitHubService(new HttpClient(handler), store, "https://api.example.test");
        if (withToken) svc.SetTokenAsync(Token).GetAwaiter().GetResult();
        return svc;
    }

    private static HttpResponseMessage Json(HttpStatusCode code, string json) =>
        new(code) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    [Fact]
    public async Task Status_without_a_token_makes_no_request()
    {
        var h = new StubHandler((_, _) => Json(HttpStatusCode.OK, "{}"));
        var s = await Make(h, withToken: false).StatusAsync();
        Assert.False(s.Connected);
        Assert.Empty(h.Calls);
    }

    [Fact]
    public async Task Status_sends_the_token_and_reads_the_login()
    {
        var h = new StubHandler((_, _) => Json(HttpStatusCode.OK, """{"login":"octo"}"""));
        var s = await Make(h).StatusAsync();
        Assert.True(s.Connected); Assert.Equal("octo", s.Login);
        var (req, _) = Assert.Single(h.Calls);
        Assert.Equal("https://api.example.test/user", req.RequestUri!.ToString());
        Assert.Equal(Token, req.Headers.Authorization!.Parameter);
    }

    [Fact]
    public async Task Create_repo_defaults_are_sent_and_the_result_is_parsed()
    {
        var h = new StubHandler((_, _) => Json(HttpStatusCode.Created,
            """{"full_name":"octo/demo","html_url":"https://github.com/octo/demo","clone_url":"https://github.com/octo/demo.git","private":true}"""));
        var r = await Make(h).CreateRepoAsync("demo", "d", true);
        Assert.Equal("octo/demo", r.FullName); Assert.True(r.Private);
        var (req, body) = Assert.Single(h.Calls);
        Assert.Equal(HttpMethod.Post, req.Method);
        Assert.Contains("\"private\":true", body); Assert.Contains("\"name\":\"demo\"", body);
    }

    [Theory]
    [InlineData("bad name")]
    [InlineData("../x")]
    [InlineData("..")]
    public async Task Bad_repository_names_never_reach_github(string name)
    {
        var h = new StubHandler((_, _) => Json(HttpStatusCode.OK, "{}"));
        var ex = await Assert.ThrowsAsync<AgentException>(() => Make(h).CreateRepoAsync(name, null, true));
        Assert.Equal("invalid", ex.Code);
        Assert.Empty(h.Calls);
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized, "auth")]
    [InlineData(HttpStatusCode.NotFound, "not_found")]
    [InlineData(HttpStatusCode.UnprocessableEntity, "invalid")]
    public async Task Github_errors_map_to_codes_and_never_echo_the_token(HttpStatusCode status, string code)
    {
        var h = new StubHandler((_, _) => Json(status, $"{{\"message\":\"nope {Token}\"}}"));
        var ex = await Assert.ThrowsAsync<AgentException>(() => Make(h).CreatePullRequestAsync("o", "r", "t", null, "feat", "main"));
        Assert.Equal(code, ex.Code);
        Assert.DoesNotContain(Token, ex.Message);
    }

    [Fact]
    public async Task Calls_without_a_saved_token_ask_for_one()
    {
        var ex = await Assert.ThrowsAsync<AgentException>(() => Make(new StubHandler((_, _) => Json(HttpStatusCode.OK, "{}")), false).CreateRepoAsync("demo", null, true));
        Assert.Equal("key_missing", ex.Code);
    }

    [Theory]
    [InlineData("short")]
    [InlineData("has space in the middle of a long token value")]
    public async Task Implausible_tokens_are_rejected(string token)
    {
        var ex = await Assert.ThrowsAsync<AgentException>(() => Make(new StubHandler((_, _) => Json(HttpStatusCode.OK, "{}")), false).SetTokenAsync(token));
        Assert.Equal("invalid", ex.Code);
    }
}

public class PageShotTests : TempDirTest
{
    [Theory]
    [InlineData("http://localhost:3000/", PageShot.Kind.Loopback)]
    [InlineData("http://127.0.0.1:8080", PageShot.Kind.Loopback)]
    [InlineData("http://[::1]:5173", PageShot.Kind.Loopback)]
    [InlineData("https://example.com/page", PageShot.Kind.External)]
    [InlineData("file:///etc/passwd", PageShot.Kind.Blocked)]
    [InlineData("ftp://example.com", PageShot.Kind.Blocked)]
    [InlineData("http://169.254.169.254/latest", PageShot.Kind.Blocked)]
    [InlineData("http://10.0.0.5", PageShot.Kind.Blocked)]
    [InlineData("http://intranet/", PageShot.Kind.Blocked)]
    [InlineData("http://printer.local/", PageShot.Kind.Blocked)]
    [InlineData("https://user:pw@example.com", PageShot.Kind.Blocked)]
    [InlineData("not a url", PageShot.Kind.Blocked)]
    public void Classifies_addresses(string url, PageShot.Kind expected) => Assert.Equal(expected, PageShot.Classify(url).Kind);

    [Fact]
    public void Inspect_requires_approval_only_for_outside_sites()
    {
        var ctx = new ToolContext(new Workspace(Dir), _ => { }, TimeProvider.System);
        var tool = new ScreenshotPageTool();
        Assert.False(tool.Inspect(ctx, Args("""{"url":"http://localhost:3000"}""")).NeedsApproval);
        Assert.True(tool.Inspect(ctx, Args("""{"url":"https://example.com"}""")).NeedsApproval);
        Assert.Throws<ToolInputException>(() => tool.Inspect(ctx, Args("""{"url":"http://192.168.1.1"}""")));
    }

    [Fact]
    public async Task Captures_a_local_page_with_a_real_browser_when_one_is_installed()
    {
        var browser = PageShot.FindBrowser();
        if (browser is null) return; // nothing to verify on this machine

        var port = new Random().Next(20000, 40000);
        using var listener = new HttpListener();
        listener.Prefixes.Add($"http://127.0.0.1:{port}/");
        listener.Start();
        _ = Task.Run(async () =>
        {
            while (listener.IsListening)
            {
                try
                {
                    var c = await listener.GetContextAsync();
                    var bytes = Encoding.UTF8.GetBytes("<html><body style='background:#336;color:white'><h1>Shift test page</h1></body></html>");
                    c.Response.ContentType = "text/html"; c.Response.OutputStream.Write(bytes); c.Response.Close();
                }
                catch { break; }
            }
        });

        var ctx = new ToolContext(new Workspace(Dir), _ => { }, TimeProvider.System);
        var res = await new ScreenshotPageTool().ExecuteAsync(ctx, Args($$"""{"url":"http://127.0.0.1:{{port}}/","name":"test page","width":640,"height":360}"""), default);
        Assert.False(res.IsError, res.Content);
        var dir = Path.Combine(Dir, ".shift", "screenshots");
        var file = Assert.Single(Directory.GetFiles(dir, "test-page-*.png"));
        var head = File.ReadAllBytes(file).Take(8).ToArray();
        Assert.Equal(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }, head);
        Assert.Contains("![", res.Content);
        listener.Stop();
    }
}

public class ExportTests : TempDirTest
{
    private static readonly DateTimeOffset Now = new(2026, 12, 18, 12, 0, 0, TimeSpan.Zero);
    private const string Page = "<!doctype html><html><body style='margin:0'><section style='height:100vh;background:#123'><h1>Deck</h1></section></body></html>";

    [Theory]
    [InlineData("../../etc/passwd", "etc-passwd")]
    [InlineData("My deck: Q4/2026!", "My deck- Q4-2026")]
    [InlineData("", "presentation")]
    [InlineData("report.pdf", "report")]
    public void Names_are_made_safe(string input, string expected) => Assert.Equal(expected, DocumentExporter.SafeName(input));

    [Theory]
    [InlineData("<script>alert(1)</script>", true)]
    [InlineData("<SCRIPT src=x>", true)]
    [InlineData("<iframe src='x'>", true)]
    [InlineData("<link rel=stylesheet href=x>", true)]
    [InlineData("<meta http-equiv=refresh content=0>", true)]
    [InlineData("<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'\"><p>x</p>", false)]
    [InlineData("<p>a &lt;script&gt; in text</p><svg></svg>", false)]
    public void Detects_active_content(string html, bool expected) => Assert.Equal(expected, DocumentExporter.HasActiveContent(html));

    [Fact]
    public async Task Html_is_saved_in_the_exports_folder()
    {
        var r = await DocumentExporter.SaveAsync(Dir, "My deck", "html", Page, Now, default);
        Assert.Equal("exports/My deck-20261218-120000.html", r.Path);
        Assert.Equal(Page, File.ReadAllText(Path.Combine(Dir, r.Path)));
    }

    [Fact]
    public async Task Bad_requests_are_rejected_before_anything_is_written()
    {
        await Assert.ThrowsAsync<AgentException>(() => DocumentExporter.SaveAsync(Dir, "x", "docx", Page, Now, default));
        await Assert.ThrowsAsync<AgentException>(() => DocumentExporter.SaveAsync(Dir, "x", "html", "  ", Now, default));
        var ex = await Assert.ThrowsAsync<AgentException>(() => DocumentExporter.SaveAsync(Dir, "x", "pdf", "<script>1</script>", Now, default));
        Assert.Equal("invalid", ex.Code);
        Assert.False(Directory.Exists(Path.Combine(Dir, "exports", "x")));
    }

    [Fact]
    public async Task Pdf_is_printed_by_a_real_browser_when_one_is_installed()
    {
        if (PageShot.FindBrowser() is null) return;
        var r = await DocumentExporter.SaveAsync(Dir, "deck", "pdf", Page, Now, default);
        var bytes = File.ReadAllBytes(Path.Combine(Dir, r.Path));
        Assert.Equal("%PDF", Encoding.ASCII.GetString(bytes, 0, 4));
        Assert.True(r.Bytes > 500);
    }
}
