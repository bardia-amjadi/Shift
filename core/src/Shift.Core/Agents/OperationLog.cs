using System.Text.Json;
using System.Text.RegularExpressions;

namespace Shift.Core.Agents;

/// <summary>Append-only record of what the agent did on the user's machine (operations.log, JSON lines).</summary>
public sealed partial class OperationLog(ShiftPaths paths, TimeProvider clock)
{
    private const long MaxBytes = 5_000_000;
    private readonly object _lock = new();

    [GeneratedRegex(@"(sk-[A-Za-z0-9_\-]{12,}|AIza[0-9A-Za-z_\-]{20,}|gh[pousr]_[A-Za-z0-9]{20,})")]
    private static partial Regex KeyLike();

    [GeneratedRegex(@"(?i)((api[_-]?key|token|secret|password|passwd|authorization)\s*[=:]\s*)\S+")]
    private static partial Regex Assignment();

    public static string Redact(string text) => Assignment().Replace(KeyLike().Replace(text, "***"), "$1***");

    public void Write(string taskId, string tool, string summary, string decision, bool ok)
    {
        var line = JsonSerializer.Serialize(new
        {
            time = clock.GetUtcNow(),
            taskId,
            tool,
            summary = Redact(summary.Length > 500 ? summary[..500] : summary),
            decision,
            ok,
        });

        lock (_lock)
        {
            try
            {
                var path = paths.File("operations.log");
                if (File.Exists(path) && new FileInfo(path).Length > MaxBytes) File.Move(path, path + ".1", overwrite: true);
                File.AppendAllText(path, line + Environment.NewLine);
            }
            catch (IOException) { /* logging must never break a task */ }
        }
    }
}
