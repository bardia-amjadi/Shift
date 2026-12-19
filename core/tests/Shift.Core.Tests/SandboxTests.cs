using System.Diagnostics;
using System.IO.Compression;
using System.Text.Json;
using Shift.Core;
using Shift.Core.Agents;
using Shift.Core.Dev;
using Shift.Core.Events;
using Shift.Core.Providers;
using Shift.Core.Secrets;
using Xunit;

namespace Shift.Core.Tests;

/// <summary>Replaces the docker CLI with a script that records its arguments and runs the command on the host, so the whole path can be exercised without Docker.</summary>
public abstract class FakeDockerTest : TempDirTest, IDisposable
{
    protected string Log => Path.Combine(Dir, "docker.log");
    private readonly string? _oldDocker = Environment.GetEnvironmentVariable("SHIFT_DOCKER");

    protected void UseFakeDocker(bool working = true)
    {
        if (OperatingSystem.IsWindows()) return;
        var script = Path.Combine(Dir, "fake-docker.sh");
        File.WriteAllText(script, $$"""
            #!/bin/sh
            echo "$@" >> "{{Log}}"
            case "$1" in
              version) {{(working ? "echo 27.0.1; exit 0" : "echo 'Cannot connect to the Docker daemon' >&2; exit 1")}} ;;
              rm) exit 0 ;;
              run)
                hostdir=""; prev=""; last=""
                for a in "$@"; do
                  if [ "$prev" = "-v" ]; then case "$a" in *:/workspace) hostdir="${a%:/workspace}";; esac; fi
                  prev="$a"; last="$a"
                done
                [ -z "$hostdir" ] && exit 0
                cd "$hostdir" && exec sh -c "$last" ;;
            esac
            """.Replace("\r", ""));
        File.SetUnixFileMode(script, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        Environment.SetEnvironmentVariable("SHIFT_DOCKER", script);
    }

    protected SandboxService NewSandbox(bool enabled = true, bool network = true)
    {
        var sb = new SandboxService(new ShiftPaths(Path.Combine(Dir, "data")));
        sb.Update(enabled, network, null);
        return sb;
    }

    public new void Dispose() => Environment.SetEnvironmentVariable("SHIFT_DOCKER", _oldDocker);
}

public class SandboxArgsTests
{
    [Fact]
    public void Container_is_locked_down_and_only_the_project_is_mounted()
    {
        var a = SandboxService.BuildRunArgs("/home/u/proj", "npm test", "node:22-bookworm", "shift-abc", network: true, ports: [3000, 3000, 5173], user: (1000, 1000));
        var s = string.Join(' ', a);
        Assert.Contains("--rm", a); Assert.Contains("--cap-drop ALL", s); Assert.Contains("no-new-privileges", s);
        Assert.Contains("-v /home/u/proj:/workspace", s);
        Assert.Contains("--user 1000:1000", s);
        Assert.Contains("--memory 2g", s); Assert.Contains("--pids-limit 1024", s);
        Assert.Equal(2, a.Count(x => x.StartsWith("127.0.0.1:")));
        Assert.Contains("127.0.0.1:3000:3000", a); Assert.Contains("127.0.0.1:5173:5173", a);
        Assert.Equal(["node:22-bookworm", "sh", "-c", "npm test"], a.TakeLast(4).ToArray());
        // only mounts: the project and the cache volume; no host environment variable is forwarded by name
        Assert.Equal(2, a.Count(x => x == "-v"));
        Assert.DoesNotContain(a, x => x.Contains("docker.sock") || x == "--privileged" || x == "--network=host");
        foreach (var x in a.Where((x, i) => i > 0 && a[i - 1] == "-e")) Assert.Contains("=", x);
    }

    [Fact]
    public void Network_can_be_switched_off_and_then_no_ports_are_published()
    {
        var a = SandboxService.BuildRunArgs("/p", "x", "ubuntu:24.04", "n", network: false, ports: [3000], user: null);
        Assert.Equal("none", a[a.IndexOf("--network") + 1]);
        Assert.DoesNotContain(a, x => x.StartsWith("127.0.0.1:"));
        Assert.DoesNotContain("--user", a);
    }

    [Theory]
    [InlineData("package.json", "node:22-bookworm")]
    [InlineData("requirements.txt", "python:3.12-bookworm")]
    [InlineData("Cargo.toml", "rust:1-bookworm")]
    [InlineData("go.mod", "golang:1.23-bookworm")]
    [InlineData("App.csproj", "mcr.microsoft.com/dotnet/sdk:8.0")]
    [InlineData("README.md", "ubuntu:24.04")]
    public void Image_follows_the_project_and_can_be_overridden(string file, string image)
    {
        var dir = Path.Combine(Path.GetTempPath(), "shift-img-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        try
        {
            File.WriteAllText(Path.Combine(dir, file), "x");
            Assert.Equal(image, SandboxImages.For(dir, null));
            Assert.Equal("my/image:1", SandboxImages.For(dir, "my/image:1"));
        }
        finally { Directory.Delete(dir, true); }
    }
}

// These tests point the process-wide SHIFT_DOCKER variable at a fake docker, so they must never run at the same time as each other.
[Collection("fake-docker")]
public class SandboxServiceTests : FakeDockerTest
{
    [Fact]
    public void Settings_persist_and_bad_image_names_are_refused()
    {
        var paths = new ShiftPaths(Path.Combine(Dir, "data"));
        var sb = new SandboxService(paths);
        Assert.False(sb.Active);
        sb.Update(true, false, "node:20");
        var again = new SandboxService(paths);
        Assert.True(again.Active); Assert.False(again.Settings.Network); Assert.Equal("node:20", again.Settings.Image);
        Assert.Equal("invalid", Assert.Throws<AgentException>(() => sb.Update(null, null, "x; rm -rf /")).Code);
        again.Update(null, null, null, clearImage: true);
        Assert.Null(again.Settings.Image);
    }

    [Fact]
    public void Off_means_the_host_shell_and_no_container()
    {
        var l = NewSandbox(enabled: false).Shell(Dir, "echo hi");
        Assert.Null(l.Container);
        Assert.NotEqual(SandboxService.DockerExe, l.Psi.FileName);
    }

    [Fact]
    public async Task Run_command_goes_through_docker_when_the_sandbox_is_on()
    {
        if (OperatingSystem.IsWindows()) return;
        UseFakeDocker();
        var sb = NewSandbox();
        var ctx = new ToolContext(new Workspace(Dir), _ => { }, TimeProvider.System) { Sandbox = sb };
        var res = await new RunCommandTool().ExecuteAsync(ctx, JsonSerializer.SerializeToElement(new { command = "echo from-sandbox > out.txt && cat out.txt" }), default);
        Assert.False(res.IsError, res.Content);
        Assert.Contains("from-sandbox", res.Content);
        Assert.Contains("Docker sandbox", res.Content);
        var log = File.ReadAllText(Log);
        Assert.Contains("--cap-drop ALL", log);
        Assert.Contains($"-v {Dir}:/workspace", log);
    }

    [Fact]
    public async Task A_missing_docker_gives_a_plain_error_not_a_crash()
    {
        if (OperatingSystem.IsWindows()) return;
        UseFakeDocker(working: false);
        var ctx = new ToolContext(new Workspace(Dir), _ => { }, TimeProvider.System) { Sandbox = NewSandbox() };
        var res = await new RunCommandTool().ExecuteAsync(ctx, JsonSerializer.SerializeToElement(new { command = "echo hi" }), default);
        Assert.True(res.IsError);
        Assert.Contains("Docker is not running", res.Content);
        Assert.Contains("turn the sandbox off", res.Content);
    }

    [Fact]
    public async Task Stopping_a_background_process_removes_its_container()
    {
        if (OperatingSystem.IsWindows()) return;
        UseFakeDocker();
        var sb = NewSandbox();
        using var host = new ProcessHost(new EventBus(), TimeProvider.System, sb);
        var info = host.Start("p", Dir, "sleep 30", "user");
        Assert.Contains("Docker sandbox", host.ReadOutput(info.Id).Text);
        host.Stop(info.Id);
        for (var i = 0; i < 100 && !(File.Exists(Log) && File.ReadAllText(Log).Contains("rm -f shift-")); i++) await Task.Delay(50);
        Assert.Contains("rm -f shift-", File.ReadAllText(Log));
    }

    [Fact]
    public void Start_process_ports_are_validated()
    {
        Assert.Throws<ToolInputException>(() => StartProcessTool.Ports(JsonSerializer.SerializeToElement(new { command = "x", ports = new[] { 80 } })));
        Assert.Throws<ToolInputException>(() => StartProcessTool.Ports(JsonSerializer.SerializeToElement(new { command = "x", ports = new[] { 3000, 3001, 3002, 3003, 3004, 3005 } })));
        Assert.Equal([3000], StartProcessTool.Ports(JsonSerializer.SerializeToElement(new { command = "x", ports = new[] { 3000 } })));
    }
}

[Collection("fake-docker")]
public class ProjectCheckTests : FakeDockerTest
{
    private static bool Has(string exe)
    {
        try { using var p = Process.Start(new ProcessStartInfo(exe, "--version") { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false })!; p.WaitForExit(); return p.ExitCode == 0; }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }

    private ProjectChecker Checker(SandboxService sb) => new(sb, new EventBus(), TimeProvider.System);

    [Fact]
    public void Detects_project_types_and_only_the_scripts_that_exist()
    {
        File.WriteAllText(Path.Combine(Dir, "package.json"), """{"scripts":{"build":"x","test":"echo \"Error: no test specified\" && exit 1","lint":"y"}}""");
        var (type, steps) = ProjectCheckPlan.Detect(Dir)!.Value;
        Assert.Equal("node", type);
        Assert.Equal(["Install dependencies", "Lint", "Build"], steps.Select(s => s.Name).ToArray());

        var py = Directory.CreateDirectory(Path.Combine(Dir, "py")).FullName;
        File.WriteAllText(Path.Combine(py, "requirements.txt"), "flask");
        Directory.CreateDirectory(Path.Combine(py, "tests"));
        Assert.Contains("Tests", ProjectCheckPlan.Detect(py)!.Value.Steps.Select(s => s.Name));

        var empty = Directory.CreateDirectory(Path.Combine(Dir, "empty")).FullName;
        Assert.Null(ProjectCheckPlan.Detect(empty));
    }

    [Fact]
    public async Task Nothing_to_check_is_reported_as_not_run()
    {
        var r = await Checker(NewSandbox(false)).RunAsync("p", Dir, default);
        Assert.Null(r.Passed);
        Assert.Contains("could not tell", r.Summary);
    }

    [Fact]
    public async Task Host_mode_never_installs_packages()
    {
        if (OperatingSystem.IsWindows() || !Has("node")) return;
        File.WriteAllText(Path.Combine(Dir, "package.json"), """{"scripts":{"build":"node -e \"process.exit(0)\""}}""");
        var r = await Checker(NewSandbox(false)).RunAsync("p", Dir, default);
        var install = r.Steps.First(s => s.Name == "Install dependencies");
        Assert.Equal("skipped", install.Status);
        Assert.Contains("Docker sandbox", install.Output);
        Assert.False(Directory.Exists(Path.Combine(Dir, "node_modules")));
    }

    [Fact]
    public async Task Failing_step_stops_the_rest_and_the_report_is_saved()
    {
        if (OperatingSystem.IsWindows() || !Has("node") || !Has("npm")) return;
        UseFakeDocker();
        File.WriteAllText(Path.Combine(Dir, "package.json"), """{"name":"t","version":"1.0.0","scripts":{"build":"node -e \"console.log('compiling'); process.exit(0)\"","test":"node -e \"console.error('1 failing'); process.exit(3)\""}}""");
        var checker = Checker(NewSandbox());
        var r = await checker.RunAsync("p", Dir, default);
        Assert.Equal(false, r.Passed);
        Assert.True(r.Sandboxed);
        Assert.Equal("passed", r.Steps.First(s => s.Name == "Build").Status);
        var test = r.Steps.First(s => s.Name == "Tests");
        Assert.Equal("failed", test.Status); Assert.Equal(3, test.ExitCode); Assert.Contains("1 failing", test.Output);
        Assert.Contains("Tests failed", r.Summary);
        var saved = checker.Latest(Dir)!;
        Assert.Equal(r.Summary, saved.Summary);
        Assert.True(File.Exists(ProjectChecker.ReportPath(Dir)));
    }

    [Fact]
    public async Task Sandbox_on_but_docker_down_fails_the_check_with_the_reason()
    {
        if (OperatingSystem.IsWindows()) return;
        UseFakeDocker(working: false);
        File.WriteAllText(Path.Combine(Dir, "package.json"), """{"scripts":{"build":"x"}}""");
        var r = await Checker(NewSandbox()).RunAsync("p", Dir, default);
        Assert.Equal(false, r.Passed);
        Assert.Contains("Docker is not running", r.Summary);
    }

    [Fact]
    public void Check_tool_needs_approval_only_outside_the_sandbox()
    {
        var host = new ToolContext(new Workspace(Dir), _ => { }, TimeProvider.System) { Sandbox = NewSandbox(false) };
        var box = new ToolContext(new Workspace(Dir), _ => { }, TimeProvider.System) { Sandbox = NewSandbox(true) };
        var args = JsonSerializer.SerializeToElement(new { });
        Assert.True(new CheckProjectTool().Inspect(host, args).NeedsApproval);
        Assert.False(new CheckProjectTool().Inspect(box, args).NeedsApproval);
    }
}

public class DeliveryTests : TempDirTest
{
    private static readonly DateTimeOffset Now = new(2026, 12, 19, 1, 0, 0, TimeSpan.Zero);

    private Workspace Project()
    {
        var root = Directory.CreateDirectory(Path.Combine(Dir, "app")).FullName;
        File.WriteAllText(Path.Combine(root, "package.json"), "{}");
        Directory.CreateDirectory(Path.Combine(root, "src")); File.WriteAllText(Path.Combine(root, "src", "index.js"), "console.log(1)");
        Directory.CreateDirectory(Path.Combine(root, "node_modules", "x")); File.WriteAllText(Path.Combine(root, "node_modules", "x", "i.js"), "x");
        Directory.CreateDirectory(Path.Combine(root, ".git")); File.WriteAllText(Path.Combine(root, ".git", "HEAD"), "ref");
        File.WriteAllText(Path.Combine(root, ".env"), "KEY=secret");
        return new Workspace(root);
    }

    [Fact]
    public void Bundle_leaves_out_dependencies_git_and_secrets()
    {
        var ws = Project();
        var f = ProjectFiles.Bundle(ws, "My App", null, Now, out var left);
        Assert.Equal(".shift/deliveries/My-App-20261219-010000.zip", f.Path);
        using var zip = ZipFile.OpenRead(Path.Combine(ws.Root, f.Path));
        var names = zip.Entries.Select(e => e.FullName).OrderBy(x => x).ToList();
        Assert.Equal(["package.json", "src/index.js"], names);
        Assert.Contains(left, x => x.StartsWith("node_modules")); Assert.Contains(left, x => x.StartsWith(".env"));
        Assert.Equal(2, f.Files);
    }

    [Fact]
    public void Bundle_of_chosen_paths_and_escapes_are_handled()
    {
        var ws = Project();
        var f = ProjectFiles.Bundle(ws, null, ["src"], Now, out _);
        using (var zip = ZipFile.OpenRead(Path.Combine(ws.Root, f.Path))) Assert.Equal(["src/index.js"], zip.Entries.Select(e => e.FullName).ToArray());
        Assert.Throws<ToolInputException>(() => ProjectFiles.Bundle(ws, null, ["../outside"], Now, out _));
        Assert.Throws<AgentException>(() => ProjectFiles.Bundle(ws, null, ["nope"], Now, out _));
    }

    [Theory]
    [InlineData("../app2/x", "blocked")]
    [InlineData(".env", "blocked")]
    [InlineData(".git/HEAD", "blocked")]
    [InlineData("missing.txt", "not_found")]
    public void Downloads_are_confined_and_never_hand_out_secrets(string path, string code)
    {
        var ws = Project();
        Assert.Equal(code, Assert.Throws<AgentException>(() => ProjectFiles.Info(ws, path)).Code);
    }

    [Fact]
    public void Shift_internals_are_hidden_except_deliveries_and_screenshots()
    {
        var ws = Project();
        Directory.CreateDirectory(Path.Combine(ws.Root, ".shift", "checks")); File.WriteAllText(Path.Combine(ws.Root, ".shift", "checks", "latest.json"), "{}");
        Assert.Equal("blocked", Assert.Throws<AgentException>(() => ProjectFiles.Info(ws, ".shift/checks/latest.json")).Code);
        var f = ProjectFiles.Bundle(ws, "x", null, Now, out _);
        Assert.Equal(f.Bytes, ProjectFiles.Info(ws, f.Path).Bytes);
    }

    [Fact]
    public async Task Tools_return_a_file_block_for_the_chat()
    {
        var ws = Project();
        var ctx = new ToolContext(ws, _ => { }, TimeProvider.System);
        var res = await new BundleProjectTool().ExecuteAsync(ctx, JsonSerializer.SerializeToElement(new { name = "demo", description = "The app" }), default);
        Assert.False(res.IsError, res.Content);
        Assert.Contains("```file", res.Content); Assert.Contains(".shift/deliveries/demo-", res.Content);
        var bad = await new DeliverFileTool().ExecuteAsync(ctx, JsonSerializer.SerializeToElement(new { path = ".env" }), default);
        Assert.True(bad.IsError);
        var ok = await new DeliverFileTool().ExecuteAsync(ctx, JsonSerializer.SerializeToElement(new { path = "package.json" }), default);
        Assert.False(ok.IsError); Assert.Contains("```file", ok.Content);
    }
}

public class EditGateTests : TempDirTest
{
    /// <summary>Tries to write first, then (after being told off) checks, then writes again.</summary>
    private sealed class GateAdapter : IProviderAdapter
    {
        public ProviderKind[] Kinds { get; } = Enum.GetValues<ProviderKind>();
        public Task<IReadOnlyList<ModelInfo>> ListModelsAsync(ProviderConfig cfg, string? apiKey, CancellationToken ct) => Task.FromResult<IReadOnlyList<ModelInfo>>([new ModelInfo("m", "M")]);
        public async IAsyncEnumerable<ChatChunk> StreamChatAsync(ProviderConfig cfg, string? apiKey, ChatRequest request, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
        {
            await Task.Yield();
            var n = request.Messages.Count(m => m.Role == ChatRole.Tool);
            if (n == 0) yield return ChatChunk.Final("tool_calls", null, [new ToolCall("w1", "write_file", """{"path":"a.txt","content":"one"}""")]);
            else if (n == 1) yield return ChatChunk.Final("tool_calls", null, [new ToolCall("c1", "check_project", "{}")]);
            else if (n == 2) yield return ChatChunk.Final("tool_calls", null, [new ToolCall("w2", "write_file", """{"path":"a.txt","content":"two"}""")]);
            else { yield return ChatChunk.Delta("done"); yield return ChatChunk.Final("stop", null); }
        }
    }

    private (TaskManager Tasks, Project Project) Create(bool withManifest)
    {
        var paths = new ShiftPaths(Dir);
        var providers = new ProviderService(new JsonProviderStore(paths), new FileSecretStore(paths.File("s.json"), new AesKeyFileProtector(paths.File("s.key"))), [new GateAdapter()]);
        providers.UpsertAsync("local", ProviderKind.Ollama, null, null, null).GetAwaiter().GetResult();
        var projects = new ProjectService(paths);
        var project = projects.Create("demo", null);
        if (withManifest) File.WriteAllText(Path.Combine(project.Path, "package.json"), """{"scripts":{"build":"node -e \"process.exit(0)\""}}""");
        var sandbox = new SandboxService(paths); // off: the check tool then needs approval, which the test grants
        var checker = new ProjectChecker(sandbox, new EventBus(), TimeProvider.System);
        var tasks = new TaskManager(new EventBus(), providers, projects, paths, new OperationLog(paths, TimeProvider.System), DefaultTools.Create(), TimeProvider.System,
            sandbox: sandbox, checker: checker);
        return (tasks, project);
    }

    private static async Task<TaskView> WaitFor(TaskManager tasks, string id, Func<TaskView, bool> cond)
    {
        for (var i = 0; i < 600; i++) { var v = tasks.Get(id); if (cond(v)) return v; await Task.Delay(20); }
        throw new TimeoutException(JsonSerializer.Serialize(tasks.Get(id), ShiftJson.Options));
    }

    [Fact]
    public async Task An_existing_project_must_be_checked_before_the_first_edit()
    {
        var (tasks, project) = Create(withManifest: true);
        var t = tasks.Start(project.Id, "change a.txt", "local", "m");
        var waiting = await WaitFor(tasks, t.Id, v => v.Status == AgentTaskStatus.WaitingApproval);
        Assert.Equal("check_project", waiting.PendingApproval!.Tool);
        Assert.False(File.Exists(Path.Combine(project.Path, "a.txt")));                 // the first write was refused
        tasks.Approve(t.Id, waiting.PendingApproval.Id, ApprovalDecision.Approve);
        var done = await WaitFor(tasks, t.Id, v => v.Status == AgentTaskStatus.Completed);
        Assert.Equal("two", File.ReadAllText(Path.Combine(project.Path, "a.txt")));     // the second write went through
    }

    [Fact]
    public async Task A_new_empty_project_is_not_held_up()
    {
        var (tasks, project) = Create(withManifest: false);
        var t = tasks.Start(project.Id, "make a.txt", "local", "m");
        var waiting = await WaitFor(tasks, t.Id, v => v.Status == AgentTaskStatus.WaitingApproval || v.Status == AgentTaskStatus.Completed);
        Assert.Equal("one", File.ReadAllText(Path.Combine(project.Path, "a.txt")));     // written straight away
        if (waiting.Status == AgentTaskStatus.WaitingApproval) tasks.Approve(t.Id, waiting.PendingApproval!.Id, ApprovalDecision.Approve);
    }
}
