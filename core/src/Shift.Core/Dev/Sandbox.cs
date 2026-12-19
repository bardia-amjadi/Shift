using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Shift.Core.Agents;

namespace Shift.Core.Dev;

public sealed record SandboxSettings(bool Enabled, bool Network, string? Image)
{
    public static SandboxSettings Default => new(false, true, null);
}

public sealed record SandboxStatus(bool DockerAvailable, string? DockerVersion, string? Problem, SandboxSettings Settings, string DefaultImage);

/// <summary>
/// Runs commands inside a Docker container that has only the project folder mounted. Nothing from the host environment is passed in,
/// all Linux capabilities are dropped, memory/CPU/process counts are limited, and only ports the caller names are published (to 127.0.0.1).
/// When the sandbox is off, commands run on the host exactly as before.
/// </summary>
public sealed class SandboxService
{
    public const string CacheVolume = "shift-cache";
    private readonly string _file;
    private readonly object _lock = new();
    private SandboxSettings _settings;
    private (DateTimeOffset At, string? Version, string? Problem)? _probe;
    private readonly HashSet<string> _cacheReady = [];

    public SandboxService(ShiftPaths paths)
    {
        _file = paths.File("sandbox.json");
        _settings = Load();
    }

    public SandboxSettings Settings { get { lock (_lock) return _settings; } }
    public bool Active => Settings.Enabled;

    private SandboxSettings Load()
    {
        try
        {
            if (File.Exists(_file))
                return JsonSerializer.Deserialize<SandboxSettings>(File.ReadAllText(_file), new JsonSerializerOptions(JsonSerializerDefaults.Web)) ?? SandboxSettings.Default;
        }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { }
        return SandboxSettings.Default;
    }

    public SandboxSettings Update(bool? enabled, bool? network, string? image, bool clearImage = false)
    {
        string? img = clearImage ? null : image is null ? Settings.Image : image.Trim();
        if (!string.IsNullOrEmpty(img) && !ImageName.IsMatch(img)) throw new AgentException("invalid", "That does not look like a Docker image name (for example node:22-bookworm).");
        lock (_lock)
        {
            _settings = new SandboxSettings(enabled ?? _settings.Enabled, network ?? _settings.Network, string.IsNullOrEmpty(img) ? null : img);
            File.WriteAllText(_file, JsonSerializer.Serialize(_settings, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
            return _settings;
        }
    }

    private static readonly System.Text.RegularExpressions.Regex ImageName = new(@"^[a-z0-9][a-z0-9._\-/:@]{0,199}$", System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.Compiled);

    public static string DockerExe => Environment.GetEnvironmentVariable("SHIFT_DOCKER") is { Length: > 0 } e ? e : "docker";

    // ---------------------------------------------------------------- availability

    /// <summary>Asks the Docker daemon for its version. Cached for a few seconds.</summary>
    public (string? Version, string? Problem) Probe(bool force = false)
    {
        lock (_lock)
        {
            if (!force && _probe is { } p && (DateTimeOffset.UtcNow - p.At).TotalSeconds < 8) return (p.Version, p.Problem);
        }
        var (version, problem) = RunDocker(["version", "--format", "{{.Server.Version}}"], TimeSpan.FromSeconds(8));
        lock (_lock) _probe = (DateTimeOffset.UtcNow, version, problem);
        return (version, problem);
    }

    public SandboxStatus Status(string? projectPath = null)
    {
        var (v, p) = Probe(force: true);
        return new SandboxStatus(v is not null, v, p, Settings, SandboxImages.For(projectPath, null));
    }

    /// <summary>Throws a clear error when the sandbox is on but Docker is not reachable, instead of a confusing failure from inside a command.</summary>
    public void EnsureReady()
    {
        var (v, p) = Probe();
        if (v is null) throw new AgentException("unavailable", "The Docker sandbox is turned on, but Docker is not running or not installed. " + p + " Start Docker, or turn the sandbox off in Settings → Sandbox.");
    }

    private static (string? Output, string? Problem) RunDocker(IEnumerable<string> args, TimeSpan timeout)
    {
        var psi = new ProcessStartInfo(DockerExe) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        foreach (var a in args) psi.ArgumentList.Add(a);
        try
        {
            using var proc = Process.Start(psi)!;
            var stdout = proc.StandardOutput.ReadToEndAsync();
            var stderr = proc.StandardError.ReadToEndAsync();
            if (!proc.WaitForExit((int)timeout.TotalMilliseconds))
            {
                try { proc.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
                return (null, "Docker did not answer in time.");
            }
            var o = stdout.GetAwaiter().GetResult().Trim();
            if (proc.ExitCode == 0 && o.Length > 0) return (o, null);
            var e = stderr.GetAwaiter().GetResult().Trim();
            return (null, e.Length > 0 ? e.Split('\n')[0].Trim() : $"docker exited with code {proc.ExitCode}.");
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            return (null, "The docker command was not found.");
        }
    }

    // ---------------------------------------------------------------- launching

    [DllImport("libc", EntryPoint = "getuid")] private static extern uint GetUid();
    [DllImport("libc", EntryPoint = "getgid")] private static extern uint GetGid();

    /// <summary>The docker arguments for one sandboxed command. Pure, so it can be tested without Docker.</summary>
    public static List<string> BuildRunArgs(string projectPath, string command, string image, string containerName, bool network, IReadOnlyList<int>? ports, (uint Uid, uint Gid)? user)
    {
        var a = new List<string>
        {
            "run", "--rm", "-i", "--init", "--name", containerName,
            "--workdir", "/workspace", "-v", $"{projectPath}:/workspace",
            "-v", $"{CacheVolume}:/cache",
            "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "2g", "--cpus", "2", "--pids-limit", "1024",
            "-e", "HOME=/cache/home", "-e", "npm_config_cache=/cache/npm", "-e", "PIP_CACHE_DIR=/cache/pip", "-e", "GOCACHE=/cache/go",
            "-e", "GOPATH=/cache/gopath", "-e", "NUGET_PACKAGES=/cache/nuget", "-e", "DOTNET_CLI_HOME=/cache/dotnet", "-e", "CARGO_HOME=/cache/cargo",
            "-e", "DOTNET_NOLOGO=1", "-e", "CI=true",
        };
        if (user is { } u) { a.Add("--user"); a.Add($"{u.Uid}:{u.Gid}"); }
        if (!network) { a.Add("--network"); a.Add("none"); }
        if (ports is not null && network) foreach (var p in ports.Distinct()) { a.Add("-p"); a.Add($"127.0.0.1:{p}:{p}"); }
        a.Add(image); a.Add("sh"); a.Add("-c"); a.Add(command);
        return a;
    }

    private static (uint, uint)? CurrentUser() =>
        OperatingSystem.IsLinux() || OperatingSystem.IsMacOS() ? (GetUid(), GetGid()) : null;

    /// <summary>The cache volume must be writable by the unprivileged user the commands run as. Done once per image.</summary>
    private void PrepareCache(string image)
    {
        lock (_lock) { if (!_cacheReady.Add(image)) return; }
        var (_, problem) = RunDocker(["run", "--rm", "--user", "0", "-v", $"{CacheVolume}:/cache", image, "sh", "-c", "mkdir -p /cache/home && chmod -R 1777 /cache"], TimeSpan.FromMinutes(15));
        if (problem is not null) lock (_lock) _cacheReady.Remove(image);
    }

    public sealed record Launch(ProcessStartInfo Psi, string? Container, string Description);

    public static Launch HostShell(string workDir, string command)
    {
        var host = new ProcessStartInfo
        {
            FileName = OperatingSystem.IsWindows() ? "cmd.exe" : "/bin/sh",
            WorkingDirectory = workDir,
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true,
            UseShellExecute = false, CreateNoWindow = true,
            StandardOutputEncoding = new UTF8Encoding(false), StandardErrorEncoding = new UTF8Encoding(false),
        };
        if (OperatingSystem.IsWindows()) host.Arguments = "/d /s /c \"" + command + "\"";
        else { host.ArgumentList.Add("-c"); host.ArgumentList.Add(command); }
        ProcessEnv.Scrub(host);
        return new Launch(host, null, "on this computer");
    }

    /// <summary>A start-info for a shell command: inside the container when the sandbox is on, otherwise on the host.</summary>
    public Launch Shell(string workDir, string command, IReadOnlyList<int>? ports = null)
    {
        if (!Active) return HostShell(workDir, command);

        EnsureReady();
        var s = Settings;
        var image = SandboxImages.For(workDir, s.Image);
        PrepareCache(image);
        var name = "shift-" + Guid.NewGuid().ToString("N")[..12];
        var psi = new ProcessStartInfo(DockerExe)
        {
            WorkingDirectory = workDir,
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true,
            UseShellExecute = false, CreateNoWindow = true,
            StandardOutputEncoding = new UTF8Encoding(false), StandardErrorEncoding = new UTF8Encoding(false),
        };
        foreach (var a in BuildRunArgs(Path.GetFullPath(workDir), command, image, name, s.Network, ports, CurrentUser())) psi.ArgumentList.Add(a);
        ProcessEnv.Scrub(psi);
        return new Launch(psi, name, $"in the Docker sandbox ({image})");
    }

    /// <summary>Killing the docker client does not stop the container, so containers are removed by name.</summary>
    public void Kill(string? container)
    {
        if (string.IsNullOrEmpty(container)) return;
        _ = Task.Run(() => RunDocker(["rm", "-f", container], TimeSpan.FromSeconds(20)));
    }
}

/// <summary>Picks a base image from what the project contains. The user can override it in Settings.</summary>
public static class SandboxImages
{
    public static string For(string? projectPath, string? overrideImage)
    {
        if (!string.IsNullOrWhiteSpace(overrideImage)) return overrideImage;
        if (projectPath is null || !Directory.Exists(projectPath)) return "ubuntu:24.04";
        bool Has(string n) => File.Exists(Path.Combine(projectPath, n));
        bool Any(string pattern) => Directory.EnumerateFiles(projectPath, pattern, new EnumerationOptions { MaxRecursionDepth = 2, RecurseSubdirectories = true, IgnoreInaccessible = true }).Any();
        if (Has("package.json")) return "node:22-bookworm";
        if (Has("pyproject.toml") || Has("requirements.txt") || Has("setup.py")) return "python:3.12-bookworm";
        if (Has("Cargo.toml")) return "rust:1-bookworm";
        if (Has("go.mod")) return "golang:1.23-bookworm";
        if (Any("*.sln") || Any("*.csproj")) return "mcr.microsoft.com/dotnet/sdk:8.0";
        return "ubuntu:24.04";
    }
}
