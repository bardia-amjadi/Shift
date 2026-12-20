using System.Net;
using Shift.Core;
using Shift.Core.Agents;
using Shift.Core.Providers;
using Xunit;

namespace Shift.Core.Tests;

public class OllamaSetupTests : TempDirTest
{
    private sealed class FakeRunner : IInstallerRunner
    {
        public SignatureResult Signature = new("Valid", "CN=Ollama Inc.");
        public int ExitCode;
        public bool Installed;
        public bool RunStartsServer = true;
        public List<string> Ran = new();
        public Action? OnRun;
        public Task<SignatureResult> CheckSignatureAsync(string file, CancellationToken ct) => Task.FromResult(Signature);
        public Task<int> RunAsync(string file, string arguments, CancellationToken ct)
        { Ran.Add(arguments); OnRun?.Invoke(); return Task.FromResult(ExitCode); }
        public string? FindInstalled() => Installed ? "ollama.exe" : null;
        public void StartDetached(string file, string arguments) => Ran.Add("start " + arguments);
    }

    private static byte[] FakeExe(int size = 1_200_000)
    {
        var b = new byte[size]; b[0] = (byte)'M'; b[1] = (byte)'Z'; return b;
    }

    private (OllamaSetup Setup, FakeRunner Runner, bool[] Running) Make(byte[]? payload = null, string url = "https://ollama.com/download/OllamaSetup.exe",
        bool windows = true, Func<long>? free = null)
    {
        var runner = new FakeRunner();
        var running = new[] { false };
        runner.OnRun = () => { runner.Installed = true; running[0] = true; };
        var handler = new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.OK) { Content = new ByteArrayContent(payload ?? FakeExe()) });
        var setup = new OllamaSetup(new ShiftPaths(Dir), new HttpClient(handler), runner, _ => Task.FromResult(running[0]), url, windows, free ?? (() => long.MaxValue));
        return (setup, runner, running);
    }

    private static async Task<OllamaInstallState> Settle(OllamaSetup s)
    {
        for (var i = 0; i < 200; i++)
        {
            var st = s.State;
            if (st.Phase is "done" or "failed" or "cancelled") return st;
            await Task.Delay(25);
        }
        throw new Exception("install did not settle: " + s.State.Phase);
    }

    [Fact]
    public async Task Installs_silently_and_reports_done_when_ollama_answers()
    {
        var (s, r, _) = Make();
        s.StartInstall();
        var st = await Settle(s);
        Assert.Equal("done", st.Phase);
        Assert.Contains(OllamaSetup.SilentArguments, r.Ran);
        Assert.Null(st.Notice);
    }

    [Fact]
    public async Task Unsigned_installer_still_installs_but_tells_the_person()
    {
        var (s, r, _) = Make();
        r.Signature = new("NotSigned", null);
        s.StartInstall();
        var st = await Settle(s);
        Assert.Equal("done", st.Phase);
        Assert.Contains("not code-signed", st.Notice);
    }

    [Theory]
    [InlineData("HashMismatch", "CN=Ollama")]
    [InlineData("Valid", "CN=Somebody Else")]
    public async Task Bad_or_foreign_signatures_are_refused_and_nothing_runs(string status, string subject)
    {
        var (s, r, _) = Make();
        r.Signature = new(status, subject);
        s.StartInstall();
        var st = await Settle(s);
        Assert.Equal("failed", st.Phase);
        Assert.Empty(r.Ran);
    }

    [Fact]
    public async Task A_file_that_is_not_a_windows_program_is_refused()
    {
        var bytes = new byte[1_500_000]; bytes[0] = (byte)'<';
        var (s, r, _) = Make(bytes);
        s.StartInstall();
        var st = await Settle(s);
        Assert.Equal("failed", st.Phase);
        Assert.Empty(r.Ran);
    }

    [Fact]
    public async Task Plain_http_addresses_are_refused_without_downloading()
    {
        var (s, r, _) = Make(url: "http://ollama.com/download/OllamaSetup.exe");
        s.StartInstall();
        var st = await Settle(s);
        Assert.Equal("failed", st.Phase);
        Assert.Contains("secure", st.Error);
        Assert.Empty(r.Ran);
    }

    [Fact]
    public async Task Not_enough_disk_space_stops_before_downloading()
    {
        var (s, r, _) = Make(free: () => 1024);
        s.StartInstall();
        var st = await Settle(s);
        Assert.Equal("failed", st.Phase);
        Assert.Contains("disk space", st.Error);
    }

    [Fact]
    public async Task A_failing_installer_is_reported_with_its_exit_code()
    {
        var (s, r, _) = Make();
        r.ExitCode = 5;
        r.OnRun = null;
        s.StartInstall();
        var st = await Settle(s);
        Assert.Equal("failed", st.Phase);
        Assert.Contains("code 5", st.Error);
    }

    [Fact]
    public void Other_systems_get_a_command_to_run_and_cannot_auto_install()
    {
        var (s, _, _) = Make(windows: false);
        var info = s.InfoAsync().GetAwaiter().GetResult();
        Assert.False(info.CanAutoInstall);
        Assert.Equal(OllamaSetup.LinuxCommand, info.ManualCommand);
        var ex = Assert.Throws<AgentException>(() => s.StartInstall());
        Assert.Equal("unsupported", ex.Code);
    }

    [Fact]
    public async Task Already_running_ollama_needs_no_install()
    {
        var (s, r, running) = Make();
        running[0] = true;
        s.StartInstall();
        var st = await Settle(s);
        Assert.Equal("done", st.Phase);
        Assert.Empty(r.Ran);
    }

    [Fact]
    public async Task Starting_when_not_installed_is_an_error()
    {
        var (s, _, _) = Make();
        var ex = await Assert.ThrowsAsync<AgentException>(() => s.StartInstalledAsync());
        Assert.Equal("not_found", ex.Code);
    }
}
