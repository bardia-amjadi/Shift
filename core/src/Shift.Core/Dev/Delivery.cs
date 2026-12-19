using System.IO.Compression;
using Shift.Core.Agents;
using Shift.Core.Knowledge;

namespace Shift.Core.Dev;

public sealed record DeliveredFile(string Path, string Name, long Bytes, int? Files = null);

/// <summary>Hands files the assistant made to the user: zips a project, and serves single files out of the project folder.</summary>
public static class ProjectFiles
{
    public const long MaxFileBytes = 200L * 1024 * 1024, MaxBundleBytes = 200L * 1024 * 1024;
    public const int MaxBundleFiles = 20_000;

    private static readonly HashSet<string> SkipDirs = new(StringComparer.OrdinalIgnoreCase)
    {
        "node_modules", ".git", ".venv", "venv", "__pycache__", ".pytest_cache", "target", "bin", "obj", ".gradle", ".idea", ".vs", ".next", ".cache", ".shift",
    };

    /// <summary>Files that may be downloaded: anything inside the project except secrets and Shift's and git's own folders (other than deliveries, screenshots, exports).</summary>
    public static string Resolve(Workspace ws, string relative)
    {
        string full;
        try { full = ws.Resolve(relative); } catch (ToolInputException e) { throw new AgentException("blocked", e.Message); }
        var rel = System.IO.Path.GetRelativePath(ws.Root, full).Replace('\\', '/');
        if (!File.Exists(full)) throw new AgentException("not_found", "That file does not exist.");
        var parts = rel.Split('/');
        if (parts.Contains(".git")) throw new AgentException("blocked", "Repository internals cannot be downloaded.");
        if (parts[0] == ".shift" && !(parts.Length > 1 && parts[1] is "deliveries" or "screenshots")) throw new AgentException("blocked", "That is one of Shift's own files.");
        if (FolderReader.LooksSecret(System.IO.Path.GetFileName(full))) throw new AgentException("blocked", "That file looks like it holds secrets, so Shift will not hand it out.");
        return full;
    }

    public static DeliveredFile Info(Workspace ws, string relative)
    {
        var full = Resolve(ws, relative);
        var len = new FileInfo(full).Length;
        if (len > MaxFileBytes) throw new AgentException("too_large", "That file is larger than 200 MB.");
        return new DeliveredFile(System.IO.Path.GetRelativePath(ws.Root, full).Replace('\\', '/'), System.IO.Path.GetFileName(full), len);
    }

    private static string SafeName(string? name, string fallback)
    {
        var n = System.Text.RegularExpressions.Regex.Replace(name ?? "", @"[^\p{L}\p{N}._-]+", "-").Trim('-', '.');
        if (n.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) n = n[..^4];
        return n.Length == 0 ? fallback : n[..Math.Min(n.Length, 60)];
    }

    /// <summary>Zips the project (or the given paths) into <c>.shift/deliveries</c>. Dependency folders, build output, git data and secret-looking files are left out.</summary>
    public static DeliveredFile Bundle(Workspace ws, string? name, IReadOnlyList<string>? paths, DateTimeOffset now, out List<string> leftOut)
    {
        var skipped = new List<string>();
        var roots = new List<string>();
        if (paths is { Count: > 0 }) foreach (var p in paths) roots.Add(ws.Resolve(p));
        else roots.Add(ws.Root);

        var files = new List<(string Full, string Entry)>();
        long total = 0;
        void Walk(string dir)
        {
            foreach (var f in Directory.EnumerateFiles(dir))
            {
                var fname = System.IO.Path.GetFileName(f);
                var rel = System.IO.Path.GetRelativePath(ws.Root, f).Replace('\\', '/');
                if (FolderReader.LooksSecret(fname)) { skipped.Add(rel + " (looks like a secret)"); continue; }
                var info = new FileInfo(f);
                if (info.LinkTarget is not null) continue;
                total += info.Length;
                if (total > MaxBundleBytes) throw new AgentException("too_large", "The project is larger than 200 MB even without dependencies. Name the folders to include.");
                if (files.Count >= MaxBundleFiles) throw new AgentException("too_large", "The project has too many files to bundle. Name the folders to include.");
                files.Add((f, rel));
            }
            foreach (var d in Directory.EnumerateDirectories(dir))
            {
                var dn = System.IO.Path.GetFileName(d);
                if (SkipDirs.Contains(dn)) { skipped.Add(System.IO.Path.GetRelativePath(ws.Root, d).Replace('\\', '/') + "/"); continue; }
                if (new DirectoryInfo(d).LinkTarget is not null) continue;
                Walk(d);
            }
        }
        foreach (var r in roots)
        {
            if (File.Exists(r)) { var rel = System.IO.Path.GetRelativePath(ws.Root, r).Replace('\\', '/'); if (FolderReader.LooksSecret(System.IO.Path.GetFileName(r))) skipped.Add(rel); else files.Add((r, rel)); }
            else if (Directory.Exists(r)) Walk(r);
            else throw new AgentException("not_found", $"'{System.IO.Path.GetRelativePath(ws.Root, r)}' does not exist.");
        }
        if (files.Count == 0) throw new AgentException("invalid", "There are no files to bundle.");

        var dirOut = System.IO.Path.Combine(ws.Root, ".shift", "deliveries");
        Directory.CreateDirectory(dirOut);
        var fallback = System.IO.Path.GetFileName(ws.Root);
        var file = $"{SafeName(name, SafeName(fallback, "project"))}-{now:yyyyMMdd-HHmmss}.zip";
        var zipPath = System.IO.Path.Combine(dirOut, file);
        using (var zip = ZipFile.Open(zipPath, ZipArchiveMode.Create))
            foreach (var (full, entry) in files) zip.CreateEntryFromFile(full, entry, CompressionLevel.Optimal);
        leftOut = skipped;
        return new DeliveredFile(".shift/deliveries/" + file, file, new FileInfo(zipPath).Length, files.Count);
    }
}
