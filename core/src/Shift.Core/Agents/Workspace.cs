namespace Shift.Core.Agents;

/// <summary>Bad arguments from the model. The message is returned to the model so it can correct itself.</summary>
public sealed class ToolInputException(string message) : Exception(message);

/// <summary>
/// A project folder the agent may touch. Every path is resolved against the root; anything that escapes it
/// (.., absolute paths elsewhere, symbolic links / junctions) is refused.
/// </summary>
public sealed class Workspace
{
    private static StringComparison Cmp => OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;

    public string Root { get; }

    public Workspace(string root) => Root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));

    public bool IsInside(string fullPath) =>
        fullPath.Equals(Root, Cmp) || fullPath.StartsWith(Root + Path.DirectorySeparatorChar, Cmp);

    public string Resolve(string? relative)
    {
        if (string.IsNullOrWhiteSpace(relative)) relative = ".";
        if (relative.Contains('\0')) throw new ToolInputException("Invalid path.");

        var full = Path.GetFullPath(Path.IsPathRooted(relative) ? relative : Path.Combine(Root, relative));
        if (!IsInside(full))
            throw new ToolInputException($"'{relative}' is outside the project folder. Use paths relative to the project root.");

        // Refuse to traverse links: they could point outside the project.
        var rel = Path.GetRelativePath(Root, full);
        if (rel != ".")
        {
            var current = Root;
            foreach (var part in rel.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar))
            {
                current = Path.Combine(current, part);
                FileSystemInfo? info = Directory.Exists(current) ? new DirectoryInfo(current)
                                     : File.Exists(current) ? new FileInfo(current) : null;
                if (info is not null && (info.LinkTarget is not null || (info.Attributes & FileAttributes.ReparsePoint) != 0))
                    throw new ToolInputException($"'{relative}' passes through a symbolic link, which Shift does not follow.");
            }
        }
        return full;
    }

    /// <summary>Like <see cref="Resolve"/> but refuses repository internals, which are managed through Git tools only.</summary>
    public string ResolveForWrite(string? relative)
    {
        var full = Resolve(relative);
        var rel = Path.GetRelativePath(Root, full);
        if (rel.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar).Any(p => p.Equals(".git", StringComparison.OrdinalIgnoreCase)))
            throw new ToolInputException("Writing inside .git is not allowed.");
        return full;
    }

    public string Display(string fullPath)
    {
        var rel = Path.GetRelativePath(Root, fullPath).Replace('\\', '/');
        return rel == "." ? "." : rel;
    }
}
