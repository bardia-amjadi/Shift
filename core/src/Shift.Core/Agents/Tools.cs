using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Shift.Core.Providers;

namespace Shift.Core.Agents;

public sealed record ToolResult(string Content, bool IsError = false, FileChange? Change = null);

public sealed class ToolContext(Workspace workspace, Action<IReadOnlyList<PlanItem>> setPlan, TimeProvider clock)
{
    public Knowledge.KnowledgeService? Knowledge { get; init; }
    public Knowledge.WebSearchService? Search { get; init; }
    public string ProjectId { get; init; } = "";
    public UrlTrust Trust { get; init; } = new();
    public Workspace Workspace { get; } = workspace;
    public void SetPlan(IReadOnlyList<PlanItem> items) => setPlan(items);
    public DateTimeOffset Now => clock.GetUtcNow();
}

public interface ITool
{
    string Name { get; }
    ToolDefinition Definition { get; }
    /// <summary>Validates arguments and says what the call will do and whether the user must approve it. Must not have side effects.</summary>
    ToolInspection Inspect(ToolContext ctx, JsonElement args);
    Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct);
}

public static class DefaultTools
{
    public static IReadOnlyList<ITool> Create() =>
    [
        new ListDirectoryTool(), new ReadFileTool(), new WriteFileTool(), new EditFileTool(),
        new DeletePathTool(), new SearchFilesTool(), new RunCommandTool(), new UpdatePlanTool(),
        new SearchKnowledgeTool(), new WebSearchTool(), new WebFetchTool(), new AddToKnowledgeTool(), new RememberTool(), new RecallTool(),
    ];

    /// <summary>Research tasks cannot run commands, delete or edit files; they may write a report file.</summary>
    public static readonly IReadOnlySet<string> ResearchTools = new HashSet<string>
    {
        "list_directory", "read_file", "write_file", "update_plan",
        "search_knowledge", "web_search", "web_fetch", "add_to_knowledge", "remember", "recall",
    };
}

public abstract class ToolBase(string name, string description, string schemaJson) : ITool
{
    public string Name { get; } = name;
    public ToolDefinition Definition { get; } = new(name, description, ParseSchema(schemaJson));

    private static JsonElement ParseSchema(string json)
    {
        using var doc = JsonDocument.Parse(json);
        return doc.RootElement.Clone();
    }

    public abstract ToolInspection Inspect(ToolContext ctx, JsonElement args);
    public abstract Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct);

    protected static string Req(JsonElement a, string name)
    {
        if (a.ValueKind == JsonValueKind.Object && a.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String)
            return v.GetString() ?? "";
        throw new ToolInputException($"Missing required string argument '{name}'.");
    }

    protected static string? Opt(JsonElement a, string name) =>
        a.ValueKind == JsonValueKind.Object && a.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    protected static int? OptInt(JsonElement a, string name) =>
        a.ValueKind == JsonValueKind.Object && a.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var i) ? i : null;

    protected static bool LooksBinary(byte[] bytes)
    {
        var n = Math.Min(bytes.Length, 8192);
        for (var i = 0; i < n; i++) if (bytes[i] == 0) return true;
        return false;
    }

    protected static readonly UTF8Encoding Utf8 = new(false);
}

public sealed class ListDirectoryTool() : ToolBase("list_directory",
    "List the files and folders in a directory of the project.",
    """{"type":"object","properties":{"path":{"type":"string","description":"Directory relative to the project root. Default: ."}}}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args) =>
        new($"List {ctx.Workspace.Display(ctx.Workspace.Resolve(Opt(args, "path")))}");

    public override Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var dir = ctx.Workspace.Resolve(Opt(args, "path"));
        if (!Directory.Exists(dir)) return Task.FromResult(new ToolResult("Directory does not exist.", true));

        var lines = new List<string>();
        foreach (var entry in new DirectoryInfo(dir).EnumerateFileSystemInfos().OrderBy(e => e is FileInfo).ThenBy(e => e.Name, StringComparer.OrdinalIgnoreCase))
        {
            if (lines.Count >= 500) { lines.Add("… (more entries not shown)"); break; }
            lines.Add(entry is FileInfo f ? $"file  {f.Name}  ({f.Length} bytes)" : $"dir   {entry.Name}/");
        }
        return Task.FromResult(new ToolResult(lines.Count == 0 ? "(empty directory)" : string.Join('\n', lines)));
    }
}

public sealed class ReadFileTool() : ToolBase("read_file",
    "Read a text file from the project. Large files are truncated.",
    """{"type":"object","properties":{"path":{"type":"string","description":"File relative to the project root."}},"required":["path"]}""")
{
    private const int MaxChars = 100_000;

    public override ToolInspection Inspect(ToolContext ctx, JsonElement args) =>
        new($"Read {ctx.Workspace.Display(ctx.Workspace.Resolve(Req(args, "path")))}");

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var path = ctx.Workspace.Resolve(Req(args, "path"));
        if (!File.Exists(path)) return new ToolResult("File does not exist.", true);
        var bytes = await File.ReadAllBytesAsync(path, ct);
        if (LooksBinary(bytes)) return new ToolResult("This looks like a binary file; it cannot be read as text.", true);
        var text = Utf8.GetString(bytes);
        return new ToolResult(text.Length > MaxChars ? text[..MaxChars] + $"\n… [truncated, file has {text.Length} characters]" : text);
    }
}

public sealed class WriteFileTool() : ToolBase("write_file",
    "Create or overwrite a text file in the project (parent folders are created). Prefer edit_file for small changes to existing files.",
    """{"type":"object","properties":{"path":{"type":"string"},"content":{"type":"string","description":"Complete new file content."}},"required":["path","content"]}""")
{
    private const int MaxBytes = 2_000_000;

    public override ToolInspection Inspect(ToolContext ctx, JsonElement args)
    {
        var full = ctx.Workspace.ResolveForWrite(Req(args, "path"));
        if (Directory.Exists(full)) throw new ToolInputException("That path is a directory.");
        return new($"Write {ctx.Workspace.Display(full)} ({Utf8.GetByteCount(Req(args, "content"))} bytes)");
    }

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var full = ctx.Workspace.ResolveForWrite(Req(args, "path"));
        var content = Req(args, "content");
        if (Utf8.GetByteCount(content) > MaxBytes) return new ToolResult("Content is larger than 2 MB.", true);
        var existed = File.Exists(full);
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        await File.WriteAllTextAsync(full, content, Utf8, ct);
        var rel = ctx.Workspace.Display(full);
        return new ToolResult($"{(existed ? "Overwrote" : "Created")} {rel} ({Utf8.GetByteCount(content)} bytes).",
            Change: new FileChange(rel, existed ? "modified" : "created", ctx.Now));
    }
}

public sealed class EditFileTool() : ToolBase("edit_file",
    "Replace one exact piece of text in an existing file. old_text must match exactly once; include surrounding lines to make it unique.",
    """{"type":"object","properties":{"path":{"type":"string"},"old_text":{"type":"string"},"new_text":{"type":"string"}},"required":["path","old_text","new_text"]}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args) =>
        new($"Edit {ctx.Workspace.Display(ctx.Workspace.ResolveForWrite(Req(args, "path")))}");

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var full = ctx.Workspace.ResolveForWrite(Req(args, "path"));
        if (!File.Exists(full)) return new ToolResult("File does not exist.", true);
        var oldText = Req(args, "old_text");
        var newText = Req(args, "new_text");
        if (oldText.Length == 0) return new ToolResult("old_text must not be empty.", true);

        var content = await File.ReadAllTextAsync(full, ct);
        // Models usually emit \n; keep CRLF files consistent.
        if (content.Contains("\r\n") && !oldText.Contains("\r\n"))
        {
            oldText = oldText.Replace("\n", "\r\n");
            newText = newText.Replace("\n", "\r\n");
        }

        var first = content.IndexOf(oldText, StringComparison.Ordinal);
        if (first < 0) return new ToolResult("old_text was not found. Read the file again and copy the text exactly.", true);
        if (content.IndexOf(oldText, first + oldText.Length, StringComparison.Ordinal) >= 0)
            return new ToolResult("old_text matches more than once. Include more surrounding lines.", true);

        await File.WriteAllTextAsync(full, content.Remove(first, oldText.Length).Insert(first, newText), Utf8, ct);
        var rel = ctx.Workspace.Display(full);
        return new ToolResult($"Edited {rel}.", Change: new FileChange(rel, "modified", ctx.Now));
    }
}

public sealed class DeletePathTool() : ToolBase("delete_path",
    "Delete a file or a folder (recursively) inside the project. The user must approve.",
    """{"type":"object","properties":{"path":{"type":"string"}},"required":["path"]}""")
{
    private static string Target(ToolContext ctx, JsonElement args)
    {
        var full = ctx.Workspace.ResolveForWrite(Req(args, "path"));
        if (full.Equals(ctx.Workspace.Root, OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal))
            throw new ToolInputException("The project root itself cannot be deleted.");
        return full;
    }

    public override ToolInspection Inspect(ToolContext ctx, JsonElement args)
    {
        var full = Target(ctx, args);
        var rel = ctx.Workspace.Display(full);
        return new(Directory.Exists(full) ? $"Delete folder {rel} and everything in it" : $"Delete file {rel}", true, ApprovalRisk.Normal, rel);
    }

    public override Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var full = Target(ctx, args);
        var rel = ctx.Workspace.Display(full);
        if (Directory.Exists(full)) Directory.Delete(full, recursive: true);
        else if (File.Exists(full)) File.Delete(full);
        else return Task.FromResult(new ToolResult("Path does not exist.", true));
        return Task.FromResult(new ToolResult($"Deleted {rel}.", Change: new FileChange(rel, "deleted", ctx.Now)));
    }
}

public sealed class SearchFilesTool() : ToolBase("search_files",
    "Search text files in the project for a literal string. Returns path:line: text.",
    """{"type":"object","properties":{"query":{"type":"string"},"path":{"type":"string","description":"Folder to search. Default: ."},"extension":{"type":"string","description":"Only files with this extension, e.g. .cs"}},"required":["query"]}""")
{
    private static readonly HashSet<string> SkipDirs = new(StringComparer.OrdinalIgnoreCase) { ".git", "node_modules", "bin", "obj", "target", "dist", ".venv", "__pycache__" };

    public override ToolInspection Inspect(ToolContext ctx, JsonElement args)
    {
        Req(args, "query");
        return new($"Search for \"{Req(args, "query")}\" in {ctx.Workspace.Display(ctx.Workspace.Resolve(Opt(args, "path")))}");
    }

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var query = Req(args, "query");
        if (query.Length == 0) return new ToolResult("query must not be empty.", true);
        var root = ctx.Workspace.Resolve(Opt(args, "path"));
        var ext = Opt(args, "extension");
        var hits = new List<string>();

        var pending = new Stack<string>();
        pending.Push(root);
        while (pending.Count > 0 && hits.Count < 100)
        {
            var dir = pending.Pop();
            IEnumerable<string> subdirs, files;
            try { subdirs = Directory.EnumerateDirectories(dir); files = Directory.EnumerateFiles(dir); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { continue; }

            foreach (var d in subdirs.Where(d => !SkipDirs.Contains(Path.GetFileName(d))).Reverse()) pending.Push(d);
            foreach (var file in files)
            {
                ct.ThrowIfCancellationRequested();
                if (ext is not null && !file.EndsWith(ext, StringComparison.OrdinalIgnoreCase)) continue;
                var info = new FileInfo(file);
                if (info.Length > 1_000_000 || info.LinkTarget is not null) continue;
                byte[] bytes;
                try { bytes = await File.ReadAllBytesAsync(file, ct); }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { continue; }
                if (LooksBinary(bytes)) continue;

                var lineNo = 0;
                foreach (var line in Utf8.GetString(bytes).Split('\n'))
                {
                    lineNo++;
                    if (!line.Contains(query, StringComparison.Ordinal)) continue;
                    var text = line.TrimEnd('\r').Trim();
                    hits.Add($"{ctx.Workspace.Display(file)}:{lineNo}: {(text.Length > 200 ? text[..200] + "…" : text)}");
                    if (hits.Count >= 100) break;
                }
                if (hits.Count >= 100) break;
            }
        }
        return new ToolResult(hits.Count == 0 ? "No matches." : string.Join('\n', hits) + (hits.Count >= 100 ? "\n… (first 100 matches)" : ""));
    }
}

public sealed class RunCommandTool() : ToolBase("run_command",
    "Run a shell command in the project folder and return its output. Read-only commands (git status, ls, --version) run immediately; anything else needs the user's approval. Use it to install dependencies, build, test and run the project, and always check the result.",
    """{"type":"object","properties":{"command":{"type":"string"},"timeout_seconds":{"type":"integer","description":"Default 120, maximum 900."}},"required":["command"]}""")
{
    private const int MaxOutput = 64_000;

    public override ToolInspection Inspect(ToolContext ctx, JsonElement args) => CommandPolicy.Inspect(Req(args, "command"));

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var command = Req(args, "command");
        var timeout = TimeSpan.FromSeconds(Math.Clamp(OptInt(args, "timeout_seconds") ?? 120, 1, 900));

        var psi = new ProcessStartInfo
        {
            FileName = OperatingSystem.IsWindows() ? "cmd.exe" : "/bin/sh",
            WorkingDirectory = ctx.Workspace.Root,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
            UseShellExecute = false,
            CreateNoWindow = true,
            StandardOutputEncoding = Utf8,
            StandardErrorEncoding = Utf8,
        };
        if (OperatingSystem.IsWindows()) psi.Arguments = "/d /s /c \"" + command + "\"";
        else { psi.ArgumentList.Add("-c"); psi.ArgumentList.Add(command); }
        ScrubEnvironment(psi);

        var output = new StringBuilder();
        var gate = new object();
        void Append(string? line)
        {
            if (line is null) return;
            lock (gate) { if (output.Length < MaxOutput * 2) output.AppendLine(line); }
        }

        using var proc = new Process { StartInfo = psi };
        proc.OutputDataReceived += (_, e) => Append(e.Data);
        proc.ErrorDataReceived += (_, e) => Append(e.Data);
        try { proc.Start(); }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        {
            return new ToolResult("Could not start the shell: " + e.Message, true);
        }
        proc.StandardInput.Close();
        proc.BeginOutputReadLine();
        proc.BeginErrorReadLine();

        using var timeoutCts = new CancellationTokenSource(timeout);
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, timeoutCts.Token);
        try
        {
            await proc.WaitForExitAsync(linked.Token);
            proc.WaitForExit(); // flush remaining async output
        }
        catch (OperationCanceledException)
        {
            try { proc.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
            if (ct.IsCancellationRequested) throw;
            return new ToolResult($"Timed out after {(int)timeout.TotalSeconds}s and was stopped.\n{Format(output)}", true);
        }

        return new ToolResult($"exit code {proc.ExitCode}\n{Format(output)}", proc.ExitCode != 0);
    }

    private static string Format(StringBuilder sb)
    {
        var s = sb.ToString().TrimEnd();
        if (s.Length == 0) return "(no output)";
        if (s.Length <= MaxOutput) return s;
        var half = MaxOutput / 2;
        return s[..half] + "\n… [output truncated] …\n" + s[^half..];
    }

    /// <summary>Child processes must not inherit credentials, including the engine session token.</summary>
    private static void ScrubEnvironment(ProcessStartInfo psi)
    {
        string[] markers = ["TOKEN", "SECRET", "PASSWORD", "PASSWD", "CREDENTIAL", "API_KEY", "APIKEY", "PRIVATE_KEY"];
        foreach (var name in psi.Environment.Keys.ToList())
            if (name.StartsWith("SHIFT_", StringComparison.OrdinalIgnoreCase) ||
                markers.Any(m => name.Contains(m, StringComparison.OrdinalIgnoreCase)))
                psi.Environment.Remove(name);
    }
}

public sealed class UpdatePlanTool() : ToolBase("update_plan",
    "Record or update your step-by-step plan so the user can follow progress. Call it at the start of any multi-step task and again whenever a step starts or finishes. Send the complete list each time.",
    """{"type":"object","properties":{"items":{"type":"array","items":{"type":"object","properties":{"text":{"type":"string"},"status":{"type":"string","enum":["pending","in_progress","done"]}},"required":["text","status"]}}},"required":["items"]}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args)
    {
        Parse(args);
        return new("Update plan");
    }

    public override Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var items = Parse(args);
        ctx.SetPlan(items);
        return Task.FromResult(new ToolResult($"Plan updated ({items.Count(i => i.Status == "done")}/{items.Count} done)."));
    }

    private static List<PlanItem> Parse(JsonElement args)
    {
        if (args.ValueKind != JsonValueKind.Object || !args.TryGetProperty("items", out var arr) || arr.ValueKind != JsonValueKind.Array)
            throw new ToolInputException("Missing required array argument 'items'.");
        var list = new List<PlanItem>();
        foreach (var e in arr.EnumerateArray().Take(50))
        {
            var text = e.ValueKind == JsonValueKind.Object && e.TryGetProperty("text", out var t) && t.ValueKind == JsonValueKind.String ? t.GetString() : null;
            var status = e.ValueKind == JsonValueKind.Object && e.TryGetProperty("status", out var s) && s.ValueKind == JsonValueKind.String ? s.GetString() : null;
            if (string.IsNullOrWhiteSpace(text)) throw new ToolInputException("Every plan item needs 'text'.");
            list.Add(new PlanItem(text.Trim(), status is "in_progress" or "done" ? status : "pending"));
        }
        return list;
    }
}
