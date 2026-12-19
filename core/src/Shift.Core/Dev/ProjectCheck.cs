using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Shift.Core.Events;

namespace Shift.Core.Dev;

public sealed record CheckStep(string Name, string Command, string Status, int? ExitCode, long DurationMs, string Output);
public sealed record CheckReport(string ProjectType, bool Sandboxed, string Where, bool? Passed, string Summary, DateTimeOffset StartedAt, IReadOnlyList<CheckStep> Steps);

public sealed record PlannedStep(string Name, string Command, TimeSpan Timeout, bool NeedsInstall = false);

/// <summary>
/// Finds out what kind of project a folder holds and what "healthy" means for it: dependencies install, it builds, its tests pass.
/// Installs only run in the Docker sandbox; on the host the check never installs packages.
/// </summary>
public static class ProjectCheckPlan
{
    private static readonly TimeSpan Install = TimeSpan.FromMinutes(15), Work = TimeSpan.FromMinutes(10);

    public static (string Type, List<PlannedStep> Steps)? Detect(string root)
    {
        bool Has(string n) => File.Exists(Path.Combine(root, n));
        bool Any(string pattern)
        {
            try { return Directory.EnumerateFiles(root, pattern, new EnumerationOptions { MaxRecursionDepth = 2, RecurseSubdirectories = true, IgnoreInaccessible = true }).Any(f => !f.Contains("node_modules")); }
            catch (IOException) { return false; }
        }

        if (Has("package.json"))
        {
            var steps = new List<PlannedStep>();
            JsonElement scripts = default;
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(root, "package.json")));
                if (doc.RootElement.TryGetProperty("scripts", out var sc) && sc.ValueKind == JsonValueKind.Object) scripts = sc.Clone();
            }
            catch (JsonException) { return ("node", [new PlannedStep("package.json is valid", "node -e \"JSON.parse(require('fs').readFileSync('package.json','utf8'))\"", Work)]); }
            bool Script(string n) => scripts.ValueKind == JsonValueKind.Object && scripts.TryGetProperty(n, out var v) && v.ValueKind == JsonValueKind.String
                && !(n == "test" && (v.GetString() ?? "").Contains("no test specified", StringComparison.OrdinalIgnoreCase));
            steps.Add(new PlannedStep("Install dependencies", Has("package-lock.json") ? "npm ci --no-audit --no-fund" : "npm install --no-audit --no-fund", Install, NeedsInstall: true));
            if (Script("lint")) steps.Add(new PlannedStep("Lint", "npm run lint", Work));
            if (Script("typecheck")) steps.Add(new PlannedStep("Type check", "npm run typecheck", Work));
            if (Script("build")) steps.Add(new PlannedStep("Build", "npm run build", Work));
            if (Script("test")) steps.Add(new PlannedStep("Tests", "npm test", Work));
            return ("node", steps);
        }
        if (Has("pyproject.toml") || Has("requirements.txt") || Has("setup.py"))
        {
            var steps = new List<PlannedStep>
            {
                new("Syntax check", "python3 -m compileall -q -x '(\\.venv|node_modules)' .", Work),
            };
            var req = Has("requirements.txt") ? "-r requirements.txt" : "-e .";
            steps.Insert(0, new PlannedStep("Install dependencies", $"python3 -m venv .venv && .venv/bin/pip install -q {req}", Install, NeedsInstall: true));
            if (Any("test_*.py") || Any("*_test.py") || Directory.Exists(Path.Combine(root, "tests")))
                steps.Add(new PlannedStep("Tests", ".venv/bin/pip install -q pytest && .venv/bin/python -m pytest -q", Work, NeedsInstall: true));
            return ("python", steps);
        }
        if (Any("*.sln") || Any("*.csproj"))
        {
            var steps = new List<PlannedStep> { new("Build", "dotnet build --nologo -v q", Work) };
            if (Any("*Test*.csproj")) steps.Add(new PlannedStep("Tests", "dotnet test --nologo -v q", Work));
            return ("dotnet", steps);
        }
        if (Has("Cargo.toml")) return ("rust", [new("Build", "cargo build", Work), new("Tests", "cargo test", Work)]);
        if (Has("go.mod")) return ("go", [new("Build", "go build ./...", Work), new("Vet", "go vet ./...", Work), new("Tests", "go test ./...", Work)]);
        return null;
    }
}

/// <summary>Runs the planned steps and keeps the latest report in the project (<c>.shift/checks/latest.json</c>).</summary>
public sealed class ProjectChecker(SandboxService sandbox, IEventBus bus, TimeProvider clock)
{
    private const int KeepOutput = 3000;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    private readonly object _gate = new();
    private readonly HashSet<string> _running = [];

    public static string ReportPath(string root) => Path.Combine(root, ".shift", "checks", "latest.json");

    public CheckReport? Latest(string root)
    {
        try { var f = ReportPath(root); return File.Exists(f) ? JsonSerializer.Deserialize<CheckReport>(File.ReadAllText(f), Json) : null; }
        catch (Exception e) when (e is IOException or JsonException) { return null; }
    }

    public bool HasPlan(string root) => ProjectCheckPlan.Detect(root) is { Steps.Count: > 0 };

    public async Task<CheckReport> RunAsync(string projectId, string root, CancellationToken ct)
    {
        lock (_gate) { if (!_running.Add(root)) throw new Agents.AgentException("conflict", "A check is already running for this project."); }
        try
        {
            var started = clock.GetUtcNow();
            var plan = ProjectCheckPlan.Detect(root);
            if (plan is null)
            {
                return Save(projectId, root, new CheckReport("unknown", sandbox.Active, sandbox.Active ? "in the Docker sandbox" : "on this computer", null,
                    "Shift could not tell what kind of project this is, so there is nothing to check yet.", started, []));
            }

            var (type, planned) = plan.Value;
            var steps = new List<CheckStep>();
            string where = sandbox.Active ? "in the Docker sandbox" : "on this computer";
            var failed = false;

            if (sandbox.Active)
            {
                try { sandbox.EnsureReady(); }
                catch (Agents.AgentException e)
                {
                    return Save(projectId, root, new CheckReport(type, true, where, false, e.Message, started, [new CheckStep("Sandbox", "docker version", "failed", null, 0, e.Message)]));
                }
            }

            foreach (var step in planned)
            {
                if (failed) { steps.Add(new CheckStep(step.Name, step.Command, "skipped", null, 0, "Skipped because an earlier step failed.")); continue; }
                if (step.NeedsInstall && !sandbox.Active)
                {
                    // On the host Shift never installs packages. Steps that need them are skipped unless they are already present.
                    var present = type == "node" && Directory.Exists(Path.Combine(root, "node_modules")) && step.Name == "Install dependencies";
                    steps.Add(new CheckStep(step.Name, step.Command, "skipped", null, 0,
                        present ? "Dependencies are already installed." : "Packages are only installed in the Docker sandbox. Turn it on in Settings → Sandbox to run this step."));
                    continue;
                }
                var result = await RunStepAsync(root, step, ct);
                steps.Add(result);
                if (result.Status == "failed") failed = true;
            }

            var ran = steps.Count(s => s.Status is "passed" or "failed");
            bool? passed = failed ? false : ran == 0 ? null : true;
            var summary = failed ? $"{steps.First(s => s.Status == "failed").Name} failed."
                : ran == 0 ? "No step could run here. Turn on the Docker sandbox to install dependencies and run the checks."
                : $"All {ran} checks passed.";
            return Save(projectId, root, new CheckReport(type, sandbox.Active, where, passed, summary, started, steps));
        }
        finally { lock (_gate) _running.Remove(root); }
    }

    private async Task<CheckStep> RunStepAsync(string root, PlannedStep step, CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        SandboxService.Launch launch;
        try { launch = sandbox.Shell(root, step.Command); }
        catch (Agents.AgentException e) { return new CheckStep(step.Name, step.Command, "failed", null, 0, e.Message); }
        launch.Psi.RedirectStandardInput = true;
        var output = new StringBuilder();
        var gate = new object();
        void Append(string? l) { if (l is null) return; lock (gate) { if (output.Length < 200_000) output.AppendLine(l); } }

        using var p = new Process { StartInfo = launch.Psi };
        p.OutputDataReceived += (_, e) => Append(e.Data);
        p.ErrorDataReceived += (_, e) => Append(e.Data);
        try { p.Start(); }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
        { return new CheckStep(step.Name, step.Command, "failed", null, 0, "Could not start: " + e.Message); }
        p.StandardInput.Close();
        p.BeginOutputReadLine(); p.BeginErrorReadLine();

        using var timeout = new CancellationTokenSource(step.Timeout);
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, timeout.Token);
        try { await p.WaitForExitAsync(linked.Token); p.WaitForExit(); }
        catch (OperationCanceledException)
        {
            try { p.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
            sandbox.Kill(launch.Container);
            if (ct.IsCancellationRequested) throw;
            return new CheckStep(step.Name, step.Command, "failed", null, sw.ElapsedMilliseconds, $"Timed out after {(int)step.Timeout.TotalMinutes} minutes.\n" + Tail(output));
        }
        return new CheckStep(step.Name, step.Command, p.ExitCode == 0 ? "passed" : "failed", p.ExitCode, sw.ElapsedMilliseconds, Tail(output));
    }

    private static string Tail(StringBuilder sb)
    {
        var text = Agents.OperationLog.Redact(sb.ToString().Trim());
        return text.Length <= KeepOutput ? text : "…\n" + text[^KeepOutput..];
    }

    private CheckReport Save(string projectId, string root, CheckReport report)
    {
        try
        {
            var file = ReportPath(root);
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            File.WriteAllText(file, JsonSerializer.Serialize(report, Json));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        bus.Publish(EngineEvent.Now("check.completed", new { projectId, passed = report.Passed }));
        return report;
    }
}
