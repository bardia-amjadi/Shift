using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;

namespace Shift.Core.Knowledge;

public sealed record FolderRead(List<(string Path, ExtractedDocument Doc)> Files, int Skipped);

public static class FolderReader
{
    public const int MaxFiles = 3000;
    public const long MaxTotalBytes = 60L * 1024 * 1024;
    private const long MaxTextFileBytes = 1024 * 1024;

    private static readonly HashSet<string> SkipDirs = new(StringComparer.OrdinalIgnoreCase)
    {
        ".git", ".hg", ".svn", "node_modules", "bin", "obj", "dist", "build", "target", "out", ".venv", "venv", "__pycache__",
        ".idea", ".vscode", ".next", ".gradle", "vendor", "Pods", ".terraform", "coverage",
    };

    /// <summary>Files that commonly hold credentials are never read, because indexed text is later sent to AI models.</summary>
    public static bool LooksSecret(string fileName)
    {
        var n = fileName.ToLowerInvariant();
        return n == ".env" || n.StartsWith(".env.", StringComparison.Ordinal) || n.EndsWith(".pem", StringComparison.Ordinal)
               || n.EndsWith(".key", StringComparison.Ordinal) || n.EndsWith(".pfx", StringComparison.Ordinal) || n.EndsWith(".p12", StringComparison.Ordinal)
               || n.StartsWith("id_rsa", StringComparison.Ordinal) || n.StartsWith("id_ed25519", StringComparison.Ordinal)
               || n.Contains("secret", StringComparison.Ordinal) || n.Contains("credential", StringComparison.Ordinal)
               || n is ".npmrc" or ".pypirc" or ".netrc" or "appsettings.production.json";
    }

    public static FolderRead Read(string root, CancellationToken ct)
    {
        var files = new List<(string, ExtractedDocument)>();
        var skipped = 0;
        long total = 0;
        var stack = new Stack<string>();
        stack.Push(root);

        while (stack.Count > 0)
        {
            ct.ThrowIfCancellationRequested();
            var dir = stack.Pop();
            IEnumerable<string> subdirs, entries;
            try
            {
                subdirs = Directory.EnumerateDirectories(dir).OrderByDescending(d => d, StringComparer.Ordinal).ToList();
                entries = Directory.EnumerateFiles(dir).OrderBy(f => f, StringComparer.Ordinal).ToList();
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { skipped++; continue; }

            foreach (var sub in subdirs)
            {
                var name = Path.GetFileName(sub);
                if (name.StartsWith('.') && name != ".github" || SkipDirs.Contains(name)) continue;
                if (new DirectoryInfo(sub).Attributes.HasFlag(FileAttributes.ReparsePoint)) { skipped++; continue; }
                stack.Push(sub);
            }

            foreach (var file in entries)
            {
                var name = Path.GetFileName(file);
                var ext = Path.GetExtension(name);
                if (LooksSecret(name) || (!DocumentExtractor.IsSupportedExtension(ext) && !string.Equals(name, "Dockerfile", StringComparison.OrdinalIgnoreCase))) { skipped++; continue; }
                var info = new FileInfo(file);
                if (info.Attributes.HasFlag(FileAttributes.ReparsePoint)) { skipped++; continue; }
                var limit = ext.ToLowerInvariant() is ".pdf" or ".docx" ? DocumentExtractor.MaxBytes : MaxTextFileBytes;
                if (info.Length > limit || info.Length == 0) { skipped++; continue; }
                if (files.Count >= MaxFiles || total + info.Length > MaxTotalBytes) { skipped++; continue; }

                try
                {
                    var doc = DocumentExtractor.Extract(name, File.ReadAllBytes(file));
                    files.Add((Path.GetRelativePath(root, file).Replace('\\', '/'), doc));
                    total += info.Length;
                }
                catch (Exception ex) when (ex is KnowledgeException or IOException or UnauthorizedAccessException) { skipped++; }
            }
        }
        return new FolderRead(files, skipped);
    }
}

public static class GitCloner
{
    public static Uri ParseRepoUrl(string url)
    {
        if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri) || uri.Scheme != "https")
            throw new KnowledgeException("invalid", "Enter an https:// repository address (for example https://github.com/owner/repo).");
        if (!string.IsNullOrEmpty(uri.UserInfo)) throw new KnowledgeException("invalid", "Addresses with embedded credentials are not allowed.");
        if (HostPolicy.IsLocalOrPrivate(uri.Host)) throw new KnowledgeException("blocked", "Shift only clones repositories from public hosts.");
        return uri;
    }

    /// <summary>Shallow-clones into a new temp folder. The caller deletes it with <see cref="Cleanup"/>.</summary>
    public static async Task<(string Dir, string Revision)> CloneAsync(Uri url, CancellationToken ct)
    {
        var dir = Path.Combine(Path.GetTempPath(), "shift-clone-" + Guid.NewGuid().ToString("N")[..12]);
        try
        {
            var (code, _, err) = await RunGitAsync(
                ["-c", "core.symlinks=false", "-c", "protocol.file.allow=never", "-c", "protocol.ext.allow=never",
                 "clone", "--depth", "1", "--no-tags", "--single-branch", "--", url.AbsoluteUri, dir],
                null, TimeSpan.FromSeconds(180), ct);
            if (code != 0)
                throw new KnowledgeException("fetch_failed", "git could not clone the repository: " + Tail(err));

            var (_, rev, _) = await RunGitAsync(["rev-parse", "HEAD"], dir, TimeSpan.FromSeconds(15), ct);
            return (dir, rev.Trim());
        }
        catch
        {
            Cleanup(dir);
            throw;
        }
    }

    public static void Cleanup(string dir)
    {
        try
        {
            if (!Directory.Exists(dir)) return;
            foreach (var f in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories))
                try { File.SetAttributes(f, FileAttributes.Normal); } catch (Exception) { /* best effort */ }
            Directory.Delete(dir, true);
        }
        catch (Exception) { /* a leftover temp folder is harmless */ }
    }

    private static string Tail(string s)
    {
        s = Regex.Replace(s.Trim(), @"\s+", " ");
        return s.Length > 300 ? s[^300..] : s;
    }

    private static async Task<(int Code, string Out, string Err)> RunGitAsync(string[] args, string? cwd, TimeSpan timeout, CancellationToken ct)
    {
        var psi = new ProcessStartInfo("git")
        {
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true,
            UseShellExecute = false, CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        if (cwd is not null) psi.WorkingDirectory = cwd;
        foreach (var a in args) psi.ArgumentList.Add(a);
        psi.Environment["GIT_TERMINAL_PROMPT"] = "0";
        psi.Environment["GIT_ASKPASS"] = "echo";

        Process process;
        try { process = Process.Start(psi) ?? throw new KnowledgeException("fetch_failed", "git could not be started."); }
        catch (System.ComponentModel.Win32Exception)
        {
            throw new KnowledgeException("fetch_failed", "git is not installed or not on PATH. Install Git to add repositories.");
        }

        using (process)
        {
            process.StandardInput.Close();
            var outTask = process.StandardOutput.ReadToEndAsync(ct);
            var errTask = process.StandardError.ReadToEndAsync(ct);
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(timeout);
            try
            {
                await process.WaitForExitAsync(timeoutCts.Token);
            }
            catch (OperationCanceledException)
            {
                try { process.Kill(true); } catch (Exception) { /* already gone */ }
                if (ct.IsCancellationRequested) throw;
                throw new KnowledgeException("fetch_failed", "git took too long and was stopped.");
            }
            return (process.ExitCode, await outTask, await errTask);
        }
    }
}
