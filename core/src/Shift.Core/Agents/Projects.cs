using System.Text.Json;
using System.Text.RegularExpressions;

namespace Shift.Core.Agents;

/// <summary>Projects = folders the agent may work in. Removing a project never deletes its files.</summary>
public sealed class ProjectService(ShiftPaths paths)
{
    private readonly object _lock = new();
    private string FilePath => paths.File("projects.json");

    public IReadOnlyList<Project> List()
    {
        lock (_lock) return Load().OrderByDescending(p => p.CreatedAt).ToList();
    }

    public Project? Get(string id)
    {
        lock (_lock) return Load().FirstOrDefault(p => p.Id == id);
    }

    public Project Create(string name, string? path)
    {
        name = name.Trim();
        if (name.Length is 0 or > 80) throw new AgentException("invalid", "Project name must be 1-80 characters.");

        string folder;
        if (string.IsNullOrWhiteSpace(path))
        {
            folder = Path.Combine(paths.DataDir, "workspaces", Slug(name));
            for (var n = 2; Directory.Exists(folder); n++) folder = Path.Combine(paths.DataDir, "workspaces", $"{Slug(name)}-{n}");
        }
        else
        {
            if (!Path.IsPathRooted(path)) throw new AgentException("invalid", "Folder must be an absolute path.");
            folder = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path.Trim()));
            if (IsProtected(folder)) throw new AgentException("invalid", "That folder is a system or personal root and cannot be used as a project.");
        }

        try { Directory.CreateDirectory(folder); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            throw new AgentException("invalid", "Could not create or open that folder: " + e.Message);
        }

        lock (_lock)
        {
            var all = Load();
            var cmp = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
            var existing = all.FirstOrDefault(p => p.Path.Equals(folder, cmp));
            if (existing is not null) return existing;

            var project = new Project(Slug(name) + "-" + Guid.NewGuid().ToString("N")[..6], name, folder, DateTimeOffset.UtcNow);
            all.Add(project);
            Save(all);
            return project;
        }
    }

    public void Delete(string id)
    {
        lock (_lock)
        {
            var all = Load();
            if (all.RemoveAll(p => p.Id == id) == 0) throw new AgentException("not_found", $"No project with id '{id}'.");
            Save(all);
        }
    }

    internal bool IsProtected(string full)
    {
        var cmp = OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        bool Same(string? other) => !string.IsNullOrEmpty(other) && full.Equals(Path.TrimEndingDirectorySeparator(other), cmp);
        bool Under(string? other) => !string.IsNullOrEmpty(other) && (Same(other) || full.StartsWith(Path.TrimEndingDirectorySeparator(other) + Path.DirectorySeparatorChar, cmp));

        if (Path.GetPathRoot(full) is { } root && Path.TrimEndingDirectorySeparator(root) == full) return true;
        if (Same(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile))) return true;
        if (Same(paths.DataDir) || Same(Path.GetDirectoryName(paths.DataDir))) return true;

        if (OperatingSystem.IsWindows())
            return Under(Environment.GetFolderPath(Environment.SpecialFolder.Windows))
                   || Under(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles))
                   || Under(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86));
        return new[] { "/etc", "/usr", "/bin", "/sbin", "/lib", "/lib64", "/boot", "/dev", "/proc", "/sys", "/var", "/root", "/opt" }.Any(Under);
    }

    private static string Slug(string name)
    {
        var s = Regex.Replace(name.ToLowerInvariant(), "[^a-z0-9]+", "-").Trim('-');
        if (s.Length > 40) s = s[..40].Trim('-');
        return s.Length == 0 ? "project" : s;
    }

    private List<Project> Load() =>
        File.Exists(FilePath) ? JsonSerializer.Deserialize<List<Project>>(File.ReadAllText(FilePath), ShiftJson.Options) ?? new() : new();

    private void Save(List<Project> all)
    {
        var tmp = FilePath + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(all, ShiftJson.Options));
        File.Move(tmp, FilePath, overwrite: true);
    }
}
