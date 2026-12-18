using System.Text.RegularExpressions;

namespace Shift.Core.Agents;

public sealed record ToolInspection(string Summary, bool NeedsApproval = false, ApprovalRisk Risk = ApprovalRisk.Normal, string? Detail = null);

/// <summary>
/// Command inspection. Only a short list of read-only commands run without asking, and only when the line
/// has no shell operators or paths that leave the project. Everything else needs approval; known-dangerous
/// patterns are flagged high risk and are never covered by "approve for this task".
/// </summary>
public static class CommandPolicy
{
    private static readonly Regex ShellMeta = new(@"[;&|<>`$%\r\n]|\$\(", RegexOptions.Compiled);

    private static readonly Regex[] Dangerous =
    [
        Rx(@"\brm\s+(-\w*[rf]\w*|--recursive|--force)"),
        Rx(@"\b(del|erase)\b.*\s/[sqf]\b"),
        Rx(@"\b(rd|rmdir)\b.*\s/s\b"),
        Rx(@"\bformat(\.com)?\s+[a-z]:"),
        Rx(@"\bmkfs\b"), Rx(@"\bdd\s+if="), Rx(@"\bshutdown\b"), Rx(@"\breboot\b"), Rx(@"\bhalt\b"),
        Rx(@"\bsudo\b"), Rx(@"\bsu\s+-"), Rx(@"\bchmod\s+(-\w+\s+)?[0-7]*7[0-7]{0,2}\s+/"), Rx(@"\bchown\b"),
        Rx(@"(curl|wget|iwr|invoke-webrequest)\b.*\|\s*(sh|bash|zsh|iex|invoke-expression|powershell|pwsh)\b"),
        Rx(@"\b(invoke-expression|iex)\b"),
        Rx(@"\breg(\.exe)?\s+(add|delete|import)\b"), Rx(@"\bnet\s+(user|localgroup)\b"), Rx(@"\bschtasks\b"),
        Rx(@"\bsystemctl\b"), Rx(@"\bservice\s+\w+\s+(start|stop|restart)\b"),
        Rx(@"\b(apt|apt-get|yum|dnf|pacman|brew|winget|choco|scoop)\s+(install|remove|uninstall|upgrade)\b"),
        Rx(@"\bnpm\s+(i|install|add)\b.*(\s-g\b|--global)"), Rx(@"\bpip3?\s+install\b.*--(user|break-system-packages)"),
        Rx(@":\(\)\s*\{"), Rx(@">\s*/dev/(sd|nvme|disk)"),
        Rx(@"\bgit\s+(push|reset\s+--hard|clean\s+-\w*f|config\s+--global)"),
        Rx(@"(^|\s)(/etc/|/usr/|/bin/|/sbin/|c:\\windows|c:\\program files)"),
    ];

    private static readonly string[] ReadOnlyPrefixes =
        ["git status", "git diff", "git log", "git show", "ls", "dir", "pwd"];

    private static readonly HashSet<string> VersionTools =
        new(StringComparer.OrdinalIgnoreCase) { "node", "npm", "npx", "dotnet", "python", "python3", "pip", "cargo", "rustc", "git", "go", "java", "tsc" };

    private static Regex Rx(string pattern) => new(pattern, RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static ToolInspection Inspect(string command)
    {
        var cmd = command.Trim();
        if (cmd.Length == 0) throw new ToolInputException("command is empty.");
        if (cmd.Length > 8000) throw new ToolInputException("command is too long.");

        if (Dangerous.Any(r => r.IsMatch(cmd)))
            return new ToolInspection($"Run command (high risk): {Shorten(cmd)}", true, ApprovalRisk.High, cmd);

        return IsAutoAllowed(cmd)
            ? new ToolInspection($"Run command: {Shorten(cmd)}", false, ApprovalRisk.Normal, cmd)
            : new ToolInspection($"Run command: {Shorten(cmd)}", true, ApprovalRisk.Normal, cmd);
    }

    public static bool IsAutoAllowed(string cmd)
    {
        if (ShellMeta.IsMatch(cmd)) return false;
        var tokens = cmd.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        if (tokens.Length == 0) return false;

        // `tool --version`
        if (tokens.Length == 2 && VersionTools.Contains(tokens[0]) && tokens[1] is "--version" or "-v" or "-V" or "version")
            return tokens[1] != "version" || tokens[0] is "go";

        var matchesPrefix = ReadOnlyPrefixes.Any(p =>
        {
            var parts = p.Split(' ');
            return tokens.Length >= parts.Length && parts.Select((x, i) => tokens[i].Equals(x, StringComparison.OrdinalIgnoreCase)).All(b => b);
        });
        if (!matchesPrefix) return false;

        // No arguments that point outside the project.
        return !tokens.Skip(1).Any(t => t.StartsWith('/') || t.StartsWith('\\') || t.StartsWith('~') || t.Contains("..") || t.Contains(':'));
    }

    private static string Shorten(string s) => s.Length <= 200 ? s : s[..200] + "…";
}
