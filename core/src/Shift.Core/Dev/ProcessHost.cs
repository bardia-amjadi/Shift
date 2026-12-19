using System.Diagnostics;
using System.Text;
using Shift.Core.Events;

namespace Shift.Core.Dev;

public sealed record ProcessInfo(string Id, string ProjectId, string Command, string Source, string Status, int? ExitCode,
    DateTimeOffset StartedAt, DateTimeOffset? EndedAt, long OutputChars);

public sealed record ProcessOutput(string Text, long Next, bool Truncated);

/// <summary>Child processes must not inherit credentials, including the engine session token.</summary>
public static class ProcessEnv
{
    private static readonly string[] Markers = ["TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "API_KEY", "APIKEY", "PRIVATE_KEY"];
    public static void Scrub(ProcessStartInfo psi)
    {
        foreach (var name in psi.Environment.Keys.ToList())
            if (name.StartsWith("SHIFT_", StringComparison.OrdinalIgnoreCase) || Markers.Any(m => name.Contains(m, StringComparison.OrdinalIgnoreCase)))
                psi.Environment.Remove(name);
    }
}

/// <summary>
/// Long-running commands (dev servers, watchers, builds) started by the user's terminal or by the assistant.
/// Always inside a project folder, with a scrubbed environment, a bounded output buffer and a cap on how many run at once.
/// Everything is stopped when the engine shuts down.
/// </summary>
public sealed class ProcessHost(IEventBus bus, TimeProvider clock, SandboxService? sandbox = null) : IDisposable
{
    public const int MaxRunningPerProject = 6, MaxTracked = 40, BufferChars = 200_000, MaxCommandLength = 8000, MaxInputLength = 4000;

    private sealed class Entry(string id, string projectId, string command, string source, DateTimeOffset started)
    {
        public readonly string Id = id, ProjectId = projectId, Command = command, Source = source;
        public readonly DateTimeOffset Started = started;
        public readonly object Gate = new();
        public readonly StringBuilder Buf = new();
        public long Dropped;
        public string Status = "running";
        public int? ExitCode;
        public DateTimeOffset? Ended;
        public bool StopRequested;
        public Process? Proc;
        public string? Container;
        public string Where = "on this computer";
    }

    private readonly object _lock = new();
    private readonly List<Entry> _entries = new();
    private bool _disposed;

    public ProcessInfo Start(string projectId, string workDir, string command, string source, IReadOnlyList<int>? ports = null)
    {
        if (string.IsNullOrWhiteSpace(command)) throw new Agents.AgentException("invalid", "command is empty.");
        if (command.Length > MaxCommandLength) throw new Agents.AgentException("invalid", "command is too long.");
        if (!Directory.Exists(workDir)) throw new Agents.AgentException("not_found", "The project folder is missing.");

        Entry entry;
        lock (_lock)
        {
            if (_disposed) throw new Agents.AgentException("unavailable", "The engine is shutting down.");
            if (_entries.Count(e => e.ProjectId == projectId && e.Status == "running") >= MaxRunningPerProject)
                throw new Agents.AgentException("conflict", $"At most {MaxRunningPerProject} processes can run at once in a project. Stop one first.");
            entry = new Entry("pr_" + Guid.NewGuid().ToString("N")[..10], projectId, command.Trim(), source, clock.GetUtcNow());
            _entries.Add(entry);
            while (_entries.Count > MaxTracked)
            {
                var old = _entries.FirstOrDefault(e => e.Status != "running");
                if (old is null) break;
                _entries.Remove(old);
            }
        }

        SandboxService.Launch launch;
        try { launch = sandbox is not null ? sandbox.Shell(workDir, entry.Command, ports) : SandboxService.HostShell(workDir, entry.Command); }
        catch (Agents.AgentException ex)
        {
            Append(entry, ex.Message);
            Finish(entry, null, "failed");
            return Info(entry);
        }
        var psi = launch.Psi;
        entry.Container = launch.Container; entry.Where = launch.Description;
        if (launch.Container is not null) Append(entry, $"[running {launch.Description}]");

        var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
        proc.OutputDataReceived += (_, e) => Append(entry, e.Data);
        proc.ErrorDataReceived += (_, e) => Append(entry, e.Data);
        try { proc.Start(); }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            Append(entry, "Could not start the shell: " + e.Message);
            Finish(entry, null, "failed");
            return Info(entry);
        }
        entry.Proc = proc;
        proc.BeginOutputReadLine();
        proc.BeginErrorReadLine();
        _ = Task.Run(() =>
        {
            try { proc.WaitForExit(); } catch (InvalidOperationException) { }
            int? code = null;
            try { code = proc.ExitCode; } catch (InvalidOperationException) { }
            Finish(entry, code, entry.StopRequested ? "stopped" : "exited");
        });
        Publish(entry);
        return Info(entry);
    }

    private static void Append(Entry e, string? line)
    {
        if (line is null) return;
        lock (e.Gate)
        {
            e.Buf.Append(line).Append('\n');
            if (e.Buf.Length > BufferChars)
            {
                var drop = e.Buf.Length - BufferChars * 3 / 4;
                e.Buf.Remove(0, drop);
                e.Dropped += drop;
            }
        }
    }

    private void Finish(Entry e, int? code, string status)
    {
        lock (e.Gate) { if (e.Status != "running") return; e.Status = status; e.ExitCode = code; e.Ended = clock.GetUtcNow(); }
        try { e.Proc?.Dispose(); } catch (InvalidOperationException) { }
        Publish(e);
    }

    private void Publish(Entry e) => bus.Publish(EngineEvent.Now("process.changed", new { id = e.Id, projectId = e.ProjectId, status = e.Status }));

    private static ProcessInfo Info(Entry e)
    {
        lock (e.Gate) return new ProcessInfo(e.Id, e.ProjectId, e.Command, e.Source, e.Status, e.ExitCode, e.Started, e.Ended, e.Dropped + e.Buf.Length);
    }

    private Entry Find(string id)
    {
        lock (_lock) return _entries.FirstOrDefault(e => e.Id == id) ?? throw new Agents.AgentException("not_found", "No such process.");
    }

    public IReadOnlyList<ProcessInfo> List(string projectId)
    {
        lock (_lock) return _entries.Where(e => e.ProjectId == projectId).Select(Info).OrderByDescending(p => p.StartedAt).ToList();
    }

    public ProcessInfo Get(string id) => Info(Find(id));
    public string ProjectOf(string id) => Find(id).ProjectId;

    public ProcessOutput ReadOutput(string id, long since = 0)
    {
        var e = Find(id);
        lock (e.Gate)
        {
            var total = e.Dropped + e.Buf.Length;
            since = Math.Clamp(since, 0, total);
            var truncated = since < e.Dropped;
            var from = Math.Max(since, e.Dropped);
            return new ProcessOutput(e.Buf.ToString((int)(from - e.Dropped), (int)(total - from)), total, truncated);
        }
    }

    /// <summary>Sends one line to the process's standard input (not a full terminal: no cursor or full-screen programs).</summary>
    public void WriteInput(string id, string text)
    {
        if (text.Length > MaxInputLength) throw new Agents.AgentException("invalid", "That input is too long.");
        var e = Find(id);
        lock (e.Gate)
        {
            if (e.Status != "running" || e.Proc is null) throw new Agents.AgentException("conflict", "That process is not running.");
            try { e.Proc.StandardInput.WriteLine(text); e.Proc.StandardInput.Flush(); }
            catch (IOException) { throw new Agents.AgentException("conflict", "That process is not accepting input."); }
            e.Buf.Append("> ").Append(text).Append('\n');
        }
    }

    public ProcessInfo Stop(string id)
    {
        var e = Find(id);
        Process? p;
        lock (e.Gate) { if (e.Status != "running") return Info(e); e.StopRequested = true; p = e.Proc; }
        try { p?.Kill(entireProcessTree: true); } catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception) { }
        sandbox?.Kill(e.Container);
        return Info(e);
    }

    public void StopAll(string projectId)
    {
        List<string> ids;
        lock (_lock) ids = _entries.Where(e => e.ProjectId == projectId && e.Status == "running").Select(e => e.Id).ToList();
        foreach (var id in ids) Stop(id);
    }

    public void Dispose()
    {
        List<string> ids;
        lock (_lock) { _disposed = true; ids = _entries.Where(e => e.Status == "running").Select(e => e.Id).ToList(); }
        foreach (var id in ids) Stop(id);
    }
}
