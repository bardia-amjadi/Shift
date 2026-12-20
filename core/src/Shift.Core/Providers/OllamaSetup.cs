using System.Diagnostics;
using System.Text;
using Shift.Core.Agents;

namespace Shift.Core.Providers;

/// <param name="Phase">idle, downloading, verifying, installing, starting, done, failed or cancelled.</param>
/// <param name="Notice">Something worth telling the person that is not an error (for example: the installer is not code-signed).</param>
public sealed record OllamaInstallState(string Phase, long Downloaded, long Total, string? Error, string? Notice);

public sealed record OllamaSetupInfo(
    string Platform, bool CanAutoInstall, string? ManualCommand, string DownloadUrl,
    bool Installed, bool Running, OllamaInstallState Install);

/// <param name="Status">"Valid", "NotSigned", or anything else Windows reports (HashMismatch, NotTrusted, ...).</param>
public sealed record SignatureResult(string Status, string? Subject);

/// <summary>The few things that touch the operating system, so the install steps can be tested without running a real installer.</summary>
public interface IInstallerRunner
{
    Task<SignatureResult> CheckSignatureAsync(string file, CancellationToken ct);
    Task<int> RunAsync(string file, string arguments, CancellationToken ct);
    string? FindInstalled();
    void StartDetached(string file, string arguments);
}

public sealed class SystemInstallerRunner : IInstallerRunner
{
    public async Task<SignatureResult> CheckSignatureAsync(string file, CancellationToken ct)
    {
        var psi = new ProcessStartInfo("powershell.exe") { RedirectStandardOutput = true, UseShellExecute = false, CreateNoWindow = true };
        foreach (var a in new[] { "-NoProfile", "-NonInteractive", "-Command" }) psi.ArgumentList.Add(a);
        // The path is passed as an environment variable, never spliced into the script.
        psi.Environment["SHIFT_CHECK_FILE"] = file;
        psi.ArgumentList.Add("$s = Get-AuthenticodeSignature -LiteralPath $env:SHIFT_CHECK_FILE; $s.Status.ToString() + '|' + $s.SignerCertificate.Subject");
        using var p = Process.Start(psi) ?? throw new InvalidOperationException("Could not start PowerShell.");
        var text = await p.StandardOutput.ReadToEndAsync(ct);
        await p.WaitForExitAsync(ct);
        var line = text.Trim().Split('\n')[0].Trim();
        var i = line.IndexOf('|');
        return i < 0 ? new SignatureResult(line.Length == 0 ? "Unknown" : line, null) : new SignatureResult(line[..i], line[(i + 1)..]);
    }

    public async Task<int> RunAsync(string file, string arguments, CancellationToken ct)
    {
        var psi = new ProcessStartInfo(file, arguments) { UseShellExecute = false, CreateNoWindow = true };
        using var p = Process.Start(psi) ?? throw new InvalidOperationException("Could not start the installer.");
        try { await p.WaitForExitAsync(ct); }
        catch (OperationCanceledException) { try { p.Kill(entireProcessTree: true); } catch (InvalidOperationException) { } throw; }
        return p.ExitCode;
    }

    public string? FindInstalled()
    {
        var local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
        var candidates = new List<string>();
        if (!string.IsNullOrEmpty(local))
        {
            candidates.Add(Path.Combine(local, "Programs", "Ollama", "ollama app.exe"));
            candidates.Add(Path.Combine(local, "Programs", "Ollama", "ollama.exe"));
        }
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
            candidates.Add(Path.Combine(dir, OperatingSystem.IsWindows() ? "ollama.exe" : "ollama"));
        return candidates.FirstOrDefault(File.Exists);
    }

    public void StartDetached(string file, string arguments)
    {
        var psi = new ProcessStartInfo(file, arguments) { UseShellExecute = false, CreateNoWindow = true };
        Process.Start(psi)?.Dispose();
    }
}

/// <summary>
/// Installs and starts Ollama for the person, because the small local models run in it. On Windows the official installer is downloaded
/// over HTTPS from ollama.com, checked, and run silently (it needs no administrator rights and installs in the user's home folder).
/// On other systems the installer needs administrator rights, so Shift shows the official command instead of running it.
/// It only ever runs when the person clicks Install.
/// </summary>
public sealed class OllamaSetup
{
    public const string OfficialUrl = "https://ollama.com/download/OllamaSetup.exe";
    public const string LinuxCommand = "curl -fsSL https://ollama.com/install.sh | sh";
    public const string SilentArguments = "/SP- /VERYSILENT /SUPPRESSMSGBOXES /NORESTART";
    private const long MaxInstallerBytes = 3L * 1024 * 1024 * 1024;
    /// <summary>Ollama documents at least 4 GB for the program itself; models need more.</summary>
    private const long RequiredFreeBytes = 5L * 1024 * 1024 * 1024;

    private readonly string _dir;
    private readonly HttpClient _http;
    private readonly IInstallerRunner _runner;
    private readonly Func<CancellationToken, Task<bool>> _isRunning;
    private readonly string _url;
    private readonly bool _windows;
    private readonly Func<long> _freeBytes;
    private readonly object _lock = new();
    private OllamaInstallState _state = new("idle", 0, 0, null, null);
    private CancellationTokenSource? _cts;

    public OllamaSetup(ShiftPaths paths, HttpClient http, IInstallerRunner runner, Func<CancellationToken, Task<bool>> isRunning,
        string? url = null, bool? windows = null, Func<long>? freeBytes = null)
    {
        _dir = Path.Combine(paths.DataDir, "downloads");
        _http = http; _runner = runner; _isRunning = isRunning;
        _url = url ?? OfficialUrl;
        _windows = windows ?? OperatingSystem.IsWindows();
        _freeBytes = freeBytes ?? (() => FreeSpaceOf(_dir));
    }

    private static long FreeSpaceOf(string dir)
    {
        try { Directory.CreateDirectory(dir); return new DriveInfo(Path.GetPathRoot(Path.GetFullPath(dir))!).AvailableFreeSpace; }
        catch (Exception e) when (e is IOException or ArgumentException or UnauthorizedAccessException) { return long.MaxValue; }
    }

    public OllamaInstallState State { get { lock (_lock) return _state; } }
    private void Set(string phase, long done = 0, long total = 0, string? error = null, string? notice = null)
    {
        lock (_lock) _state = new OllamaInstallState(phase, done, total, error, notice ?? (phase is "idle" ? null : _state.Notice));
    }

    public async Task<OllamaSetupInfo> InfoAsync(CancellationToken ct = default)
    {
        var running = false;
        try { running = await _isRunning(ct); } catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException) { }
        var platform = _windows ? "windows" : OperatingSystem.IsLinux() ? "linux" : OperatingSystem.IsMacOS() ? "mac" : "other";
        return new OllamaSetupInfo(platform, _windows, _windows ? null : LinuxCommand, OfficialUrl, _runner.FindInstalled() is not null, running, State);
    }

    /// <summary>Starts the download and install in the background; progress is read from <see cref="State"/>.</summary>
    public OllamaInstallState StartInstall()
    {
        if (!_windows)
            throw new AgentException("unsupported", "Shift can only install Ollama by itself on Windows. On this system, run the command shown on the screen in a terminal.");
        lock (_lock)
        {
            if (_state.Phase is "downloading" or "verifying" or "installing" or "starting")
                throw new AgentException("conflict", "Ollama is already being installed.");
            _cts = new CancellationTokenSource();
            _state = new OllamaInstallState("downloading", 0, 0, null, null);
        }
        var cts = _cts;
        _ = Task.Run(() => InstallAsync(cts.Token));
        return State;
    }

    public bool Cancel()
    {
        lock (_lock)
        {
            if (_cts is null || _state.Phase is not ("downloading" or "verifying" or "installing" or "starting")) return false;
            _cts.Cancel();
            return true;
        }
    }

    /// <summary>Starts an installed Ollama that is not running (it normally starts with Windows, but may have been closed).</summary>
    public async Task<bool> StartInstalledAsync(CancellationToken ct = default)
    {
        if (await _isRunning(ct)) return true;
        var exe = _runner.FindInstalled() ?? throw new AgentException("not_found", "Ollama is not installed yet.");
        _runner.StartDetached(exe, Path.GetFileName(exe).Equals("ollama.exe", StringComparison.OrdinalIgnoreCase) ? "serve" : "");
        return await WaitRunningAsync(TimeSpan.FromSeconds(30), ct);
    }

    private async Task<bool> WaitRunningAsync(TimeSpan limit, CancellationToken ct)
    {
        var until = DateTime.UtcNow + limit;
        while (DateTime.UtcNow < until)
        {
            ct.ThrowIfCancellationRequested();
            try { if (await _isRunning(ct)) return true; } catch (Exception e) when (e is HttpRequestException or TaskCanceledException or IOException) { }
            await Task.Delay(500, ct);
        }
        return false;
    }

    private async Task InstallAsync(CancellationToken ct)
    {
        string? part = null, file = null;
        try
        {
            if (await _isRunning(ct)) { Set("done"); return; }
            if (!Uri.TryCreate(_url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
                { Set("failed", error: "The download address is not a secure (https) address, so Shift will not use it."); return; }
            if (_freeBytes() < RequiredFreeBytes)
                { Set("failed", error: "There is not enough free disk space. Ollama needs about 5 GB, plus room for the models you download."); return; }

            Directory.CreateDirectory(_dir);
            file = Path.Combine(_dir, "OllamaSetup.exe");
            part = file + ".part";
            await DownloadAsync(uri, part, ct);

            Set("verifying", State.Downloaded, State.Total);
            var notice = await VerifyAsync(part, ct);
            File.Move(part, file, overwrite: true); part = null;

            Set("installing", State.Downloaded, State.Total, notice: notice);
            using (var limit = CancellationTokenSource.CreateLinkedTokenSource(ct))
            {
                limit.CancelAfter(TimeSpan.FromMinutes(20));
                int code;
                try { code = await _runner.RunAsync(file, SilentArguments, limit.Token); }
                catch (OperationCanceledException) when (!ct.IsCancellationRequested) { Set("failed", error: "The Ollama installer took too long and was stopped."); return; }
                if (code != 0) { Set("failed", error: $"The Ollama installer stopped with code {code}. You can install Ollama yourself from ollama.com/download and press Check again."); return; }
            }

            Set("starting", State.Downloaded, State.Total);
            if (!await WaitRunningAsync(TimeSpan.FromSeconds(40), ct))
            {
                var exe = _runner.FindInstalled();
                if (exe is not null) _runner.StartDetached(exe, Path.GetFileName(exe).Equals("ollama.exe", StringComparison.OrdinalIgnoreCase) ? "serve" : "");
                if (!await WaitRunningAsync(TimeSpan.FromSeconds(30), ct))
                    { Set("failed", error: "Ollama was installed but did not start. Open Ollama from the Start menu, then press Check again."); return; }
            }
            Set("done", State.Downloaded, State.Total);
        }
        catch (OperationCanceledException) { Set("cancelled"); }
        catch (HttpRequestException e) { Set("failed", error: "The download failed: " + e.Message); }
        catch (IOException e) { Set("failed", error: "Could not save or run the installer: " + e.Message); }
        catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception or UnauthorizedAccessException)
            { Set("failed", error: "Could not run the installer: " + e.Message); }
        finally
        {
            try { if (part is not null && File.Exists(part)) File.Delete(part); } catch (IOException) { }
            try { if (file is not null && File.Exists(file) && State.Phase is "done" or "failed" or "cancelled") File.Delete(file); } catch (IOException) { }
        }
    }

    private async Task DownloadAsync(Uri uri, string part, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, uri);
        using var resp = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
        resp.EnsureSuccessStatusCode();
        // A redirect must not drop us onto a plain-http address.
        if (resp.RequestMessage?.RequestUri is { } final && final.Scheme != Uri.UriSchemeHttps)
            throw new HttpRequestException("the download was redirected to an address that is not secure");
        var total = resp.Content.Headers.ContentLength ?? 0;
        if (total > MaxInstallerBytes) throw new HttpRequestException("the file is unexpectedly large");
        Set("downloading", 0, total);
        await using var src = await resp.Content.ReadAsStreamAsync(ct);
        await using var dst = File.Create(part);
        var buffer = new byte[256 * 1024];
        long done = 0; var last = DateTime.MinValue;
        int n;
        while ((n = await src.ReadAsync(buffer, ct)) > 0)
        {
            await dst.WriteAsync(buffer.AsMemory(0, n), ct);
            done += n;
            if (done > MaxInstallerBytes) throw new HttpRequestException("the file is unexpectedly large");
            if (DateTime.UtcNow - last > TimeSpan.FromMilliseconds(200)) { Set("downloading", done, total); last = DateTime.UtcNow; }
        }
        Set("downloading", done, total == 0 ? done : total);
    }

    /// <summary>Refuses anything that is not a Windows program, or whose signature is broken or from someone else. Returns a notice when it is simply unsigned.</summary>
    private async Task<string?> VerifyAsync(string part, CancellationToken ct)
    {
        var info = new FileInfo(part);
        var head = new byte[2];
        await using (var f = File.OpenRead(part)) { _ = await f.ReadAsync(head, ct); }
        if (info.Length < 1_000_000 || head[0] != (byte)'M' || head[1] != (byte)'Z')
            throw new IOException("the downloaded file is not a Windows installer");
        var sig = await _runner.CheckSignatureAsync(part, ct);
        if (sig.Status == "NotSigned") return "This installer is not code-signed. It was downloaded over a secure connection from ollama.com.";
        if (sig.Status != "Valid") throw new IOException($"the installer's signature is not valid ({sig.Status})");
        if (sig.Subject is null || !sig.Subject.Contains("Ollama", StringComparison.OrdinalIgnoreCase))
            throw new IOException("the installer is signed by someone other than Ollama");
        return null;
    }
}
