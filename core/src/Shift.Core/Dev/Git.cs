using System.Diagnostics;
using System.Text;

namespace Shift.Core.Dev;

public sealed record GitChange(string Path, string Status);
public sealed record GitStatus(bool Available, bool IsRepo, string? Branch, string? Upstream, int Ahead, int Behind, IReadOnlyList<GitChange> Changed, bool Truncated);

/// <summary>Runs git directly (no shell, so no quoting problems or injection), in a project folder, never prompting for credentials.</summary>
public static class GitRunner
{
    public const int MaxOutput = 64_000;

    public static async Task<(int Exit, string Output)> RunAsync(string workDir, IEnumerable<string> args, TimeSpan timeout, CancellationToken ct,
        IEnumerable<string>? secretsToRedact = null)
    {
        var psi = new ProcessStartInfo("git")
        {
            WorkingDirectory = workDir, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true,
            StandardOutputEncoding = new UTF8Encoding(false), StandardErrorEncoding = new UTF8Encoding(false),
        };
        foreach (var a in args) psi.ArgumentList.Add(a);
        ProcessEnv.Scrub(psi);
        psi.Environment["GIT_TERMINAL_PROMPT"] = "0";
        psi.Environment["GCM_INTERACTIVE"] = "never";
        psi.Environment["LC_ALL"] = "C";

        var sb = new StringBuilder();
        var gate = new object();
        void Add(string? l) { if (l is null) return; lock (gate) { if (sb.Length < MaxOutput * 2) sb.AppendLine(l); } }

        using var p = new Process { StartInfo = psi };
        p.OutputDataReceived += (_, e) => Add(e.Data);
        p.ErrorDataReceived += (_, e) => Add(e.Data);
        try { p.Start(); }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        { return (127, "git is not installed or not on the PATH."); }
        p.StandardInput.Close();
        p.BeginOutputReadLine(); p.BeginErrorReadLine();

        using var tcts = new CancellationTokenSource(timeout);
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, tcts.Token);
        try { await p.WaitForExitAsync(linked.Token); p.WaitForExit(); }
        catch (OperationCanceledException)
        {
            try { p.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
            if (ct.IsCancellationRequested) throw;
            return (124, $"git timed out after {(int)timeout.TotalSeconds}s.");
        }
        var text = sb.ToString().TrimEnd();
        foreach (var s in secretsToRedact ?? []) if (!string.IsNullOrEmpty(s)) text = text.Replace(s, "***", StringComparison.Ordinal);
        if (text.Length > MaxOutput) text = text[..(MaxOutput / 2)] + "\n… [output truncated] …\n" + text[^(MaxOutput / 2)..];
        return (p.ExitCode, text);
    }

    public static async Task<GitStatus> StatusAsync(string workDir, CancellationToken ct = default)
    {
        var (exit, outp) = await RunAsync(workDir, ["rev-parse", "--is-inside-work-tree"], TimeSpan.FromSeconds(10), ct);
        if (exit == 127) return new GitStatus(false, false, null, null, 0, 0, [], false);
        if (exit != 0 || !outp.Trim().Equals("true", StringComparison.Ordinal)) return new GitStatus(true, false, null, null, 0, 0, [], false);
        var (e2, o2) = await RunAsync(workDir, ["status", "--porcelain=v1", "-b", "--untracked-files=all"], TimeSpan.FromSeconds(20), ct);
        return e2 != 0 ? new GitStatus(true, true, null, null, 0, 0, [], false) : ParseStatus(o2);
    }

    public static GitStatus ParseStatus(string porcelain)
    {
        string? branch = null, upstream = null;
        int ahead = 0, behind = 0;
        var changes = new List<GitChange>();
        var truncated = false;
        foreach (var raw in porcelain.Split('\n'))
        {
            var line = raw.TrimEnd('\r');
            if (line.Length == 0) continue;
            if (line.StartsWith("## "))
            {
                var h = line[3..];
                if (h.StartsWith("No commits yet on ")) { branch = h["No commits yet on ".Length..]; continue; }
                if (h.StartsWith("HEAD (no branch)")) { branch = "(detached)"; continue; }
                var bracket = h.IndexOf(" [", StringComparison.Ordinal);
                var track = bracket >= 0 ? h[(bracket + 2)..].TrimEnd(']') : "";
                var names = bracket >= 0 ? h[..bracket] : h;
                var dots = names.IndexOf("...", StringComparison.Ordinal);
                branch = dots >= 0 ? names[..dots] : names;
                upstream = dots >= 0 ? names[(dots + 3)..] : null;
                foreach (var part in track.Split(',', StringSplitOptions.TrimEntries))
                {
                    if (part.StartsWith("ahead ") && int.TryParse(part[6..], out var a)) ahead = a;
                    if (part.StartsWith("behind ") && int.TryParse(part[7..], out var b)) behind = b;
                }
                continue;
            }
            if (line.Length < 4) continue;
            if (changes.Count >= 200) { truncated = true; continue; }
            var xy = line[..2];
            var path = line[3..];
            var arrow = path.IndexOf(" -> ", StringComparison.Ordinal);
            if (arrow >= 0) path = path[(arrow + 4)..];
            changes.Add(new GitChange(path.Trim('"'), Describe(xy)));
        }
        return new GitStatus(true, true, branch, upstream, ahead, behind, changes, truncated);
    }

    private static string Describe(string xy) => xy switch
    {
        "??" => "new", "UU" or "AA" or "DD" or "AU" or "UA" or "DU" or "UD" => "conflict",
        _ when xy.Contains('D') => "deleted",
        _ when xy.Contains('R') => "renamed",
        _ when xy.Contains('A') => "added",
        _ => "modified",
    };
}
