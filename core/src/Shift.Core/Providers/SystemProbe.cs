using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;

namespace Shift.Core.Providers;

/// <summary>What this computer can run, used to recommend a set of local models. Nothing here leaves the computer.</summary>
public sealed record SystemInfo(double RamGb, int Cpus, string Os, string Arch, string? Gpu, double? GpuMemoryGb, bool SharedMemory, string Tier);

/// <summary>Runs one fixed command and returns its standard output, or null when it is missing or fails.</summary>
public interface IProbeRunner { Task<string?> RunAsync(string file, string[] args, CancellationToken ct); }

public sealed class SystemProbeRunner : IProbeRunner
{
    public async Task<string?> RunAsync(string file, string[] args, CancellationToken ct)
    {
        try
        {
            var psi = new ProcessStartInfo(file) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
            foreach (var a in args) psi.ArgumentList.Add(a);
            using var p = Process.Start(psi);
            if (p is null) return null;
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            cts.CancelAfter(TimeSpan.FromSeconds(5));
            var text = await p.StandardOutput.ReadToEndAsync(cts.Token);
            await p.WaitForExitAsync(cts.Token);
            return p.ExitCode == 0 ? text : null;
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or OperationCanceledException or InvalidOperationException or IOException) { return null; }
    }
}

public sealed class SystemProbe(IProbeRunner runner, Func<double>? ramGb = null)
{
    private readonly Func<double> _ramGb = ramGb ?? (() => GC.GetGCMemoryInfo().TotalAvailableMemoryBytes / 1073741824.0);

    public async Task<SystemInfo> ProbeAsync(CancellationToken ct = default)
    {
        var ram = Math.Round(_ramGb(), 1);
        var arch = RuntimeInformation.OSArchitecture.ToString().ToLowerInvariant();
        var os = OperatingSystem.IsWindows() ? "windows" : OperatingSystem.IsMacOS() ? "macos" : "linux";
        string? gpu = null; double? vram = null; var shared = false;

        // NVIDIA graphics cards report their memory through nvidia-smi. Other cards are not detected, and the app says so.
        var text = await runner.RunAsync("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], ct);
        if (ParseNvidia(text) is { } g) { gpu = g.Name; vram = g.Gb; }
        else if (os == "macos" && arch.StartsWith("arm")) { gpu = "Apple silicon"; vram = ram; shared = true; }

        return new SystemInfo(ram, Environment.ProcessorCount, os, arch, gpu, vram, shared, TierFor(ram, vram));
    }

    /// <summary>The largest line wins when there are several cards. Memory is reported in MiB.</summary>
    public static (string Name, double Gb)? ParseNvidia(string? output)
    {
        if (string.IsNullOrWhiteSpace(output)) return null;
        (string Name, double Gb)? best = null;
        foreach (var line in output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var i = line.LastIndexOf(',');
            if (i <= 0 || !double.TryParse(line[(i + 1)..].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var mib) || mib <= 0) continue;
            var gb = Math.Round(mib / 1024.0, 1);
            if (best is null || gb > best.Value.Gb) best = (line[..i].Trim(), gb);
        }
        return best;
    }

    /// <summary>"full" runs the whole offline plan, "mid" runs chat, coding and pictures-in, "light" runs small chat models only.</summary>
    public static string TierFor(double ramGb, double? vramGb)
    {
        var v = vramGb ?? 0;
        if (ramGb >= 30 && v >= 15) return "full";
        if (ramGb >= 14) return "mid";
        return "light";
    }
}
