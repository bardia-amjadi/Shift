using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Shift.Core.Dev;
using Shift.Core.Knowledge;

namespace Shift.Core.Agents;

internal static class DevToolText
{
    public static ToolResult NoHost(string what) => new($"{what} is not available in this session.", true);

    public static string Describe(ProcessInfo p) =>
        $"{p.Id} · {p.Status}{(p.ExitCode is { } c ? $" (exit code {c})" : "")} · {p.Command}";
}

public sealed class StartProcessTool() : ToolBase("start_process",
    "Start a long-running command in the background (a dev server, a watcher, a slow build) and return its id and first output. Use run_command for anything that finishes by itself. Check on it with process_output and stop it with stop_process. Needs the user's approval.",
    """{"type":"object","properties":{"command":{"type":"string"},"ports":{"type":"array","items":{"type":"integer"},"description":"Ports a server listens on. Needed when the Docker sandbox is on so you can open it at http://localhost:PORT. The server must listen on 0.0.0.0 (for example npm run dev -- --host)."}},"required":["command"]}""")
{
    internal static List<int>? Ports(JsonElement args)
    {
        if (!args.TryGetProperty("ports", out var p) || p.ValueKind != JsonValueKind.Array) return null;
        var list = p.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.Number && x.TryGetInt32(out _)).Select(x => x.GetInt32()).ToList();
        if (list.Count > 5 || list.Any(x => x is < 1024 or > 65535)) throw new ToolInputException("ports must be at most 5 numbers between 1024 and 65535.");
        return list;
    }

    public override ToolInspection Inspect(ToolContext ctx, JsonElement args)
    {
        Ports(args);
        var policy = CommandPolicy.Inspect(Req(args, "command"));
        return new ToolInspection($"Start in the background: {policy.Detail}", true, policy.Risk, policy.Detail);
    }

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        if (ctx.Processes is null) return DevToolText.NoHost("Background processes");
        var info = ctx.Processes.Start(ctx.ProjectId, ctx.Workspace.Root, Req(args, "command"), "assistant", Ports(args));
        try { await Task.Delay(1500, ct); } catch (OperationCanceledException) { throw; }
        var o = ctx.Processes.ReadOutput(info.Id);
        info = ctx.Processes.Get(info.Id);
        var text = o.Text.Length > 8000 ? "…" + o.Text[^8000..] : o.Text;
        return new ToolResult($"Started {DevToolText.Describe(info)}\nOutput so far:\n{(text.Length == 0 ? "(none yet)" : text.TrimEnd())}\nnext offset: {o.Next}", info.Status == "failed");
    }
}

public sealed class ProcessOutputTool() : ToolBase("process_output",
    "Read what a background process has printed since an offset (from an earlier call; 0 for everything still kept), and whether it is still running.",
    """{"type":"object","properties":{"id":{"type":"string"},"since":{"type":"integer"}},"required":["id"]}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args) { Req(args, "id"); return new("Read output of a background process"); }

    public override Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        if (ctx.Processes is null) return Task.FromResult(DevToolText.NoHost("Background processes"));
        var id = Req(args, "id");
        try
        {
            if (ctx.Processes.ProjectOf(id) != ctx.ProjectId) throw new AgentException("not_found", "No such process.");
            var o = ctx.Processes.ReadOutput(id, OptInt(args, "since") ?? 0);
            var info = ctx.Processes.Get(id);
            var text = o.Text.Length > 16000 ? "… [earlier output omitted] …\n" + o.Text[^16000..] : o.Text;
            return Task.FromResult(new ToolResult($"{DevToolText.Describe(info)}\n{(o.Truncated ? "(older output was dropped)\n" : "")}{(text.Length == 0 ? "(no new output)" : text.TrimEnd())}\nnext offset: {o.Next}"));
        }
        catch (AgentException e) { return Task.FromResult(new ToolResult(e.Message, true)); }
    }
}

public sealed class StopProcessTool() : ToolBase("stop_process",
    "Stop a background process you or the user started.",
    """{"type":"object","properties":{"id":{"type":"string"}},"required":["id"]}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args) { Req(args, "id"); return new("Stop a background process"); }

    public override Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        if (ctx.Processes is null) return Task.FromResult(DevToolText.NoHost("Background processes"));
        var id = Req(args, "id");
        try
        {
            if (ctx.Processes.ProjectOf(id) != ctx.ProjectId) throw new AgentException("not_found", "No such process.");
            return Task.FromResult(new ToolResult("Stopping. " + DevToolText.Describe(ctx.Processes.Stop(id))));
        }
        catch (AgentException e) { return Task.FromResult(new ToolResult(e.Message, true)); }
    }
}

public sealed class ListProcessesTool() : ToolBase("list_processes",
    "List the background processes in this project with their status.",
    """{"type":"object","properties":{}}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args) => new("List background processes");

    public override Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        if (ctx.Processes is null) return Task.FromResult(DevToolText.NoHost("Background processes"));
        var list = ctx.Processes.List(ctx.ProjectId);
        return Task.FromResult(new ToolResult(list.Count == 0 ? "No background processes." : string.Join("\n", list.Select(DevToolText.Describe))));
    }
}

// ------------------------------------------------------------------------------------------------ screenshots

public static class PageShot
{
    public enum Kind { Loopback, External, Blocked }

    public static (Kind Kind, Uri? Uri, string? Error) Classify(string url)
    {
        if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
            return (Kind.Blocked, null, "Only http and https addresses can be captured.");
        if (!string.IsNullOrEmpty(uri.UserInfo)) return (Kind.Blocked, null, "Addresses with a user name or password are not allowed.");
        var host = uri.IdnHost;
        if (host.Equals("localhost", StringComparison.OrdinalIgnoreCase) || host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase)) return (Kind.Loopback, uri, null);
        if (IPAddress.TryParse(host.Trim('[', ']'), out var ip))
        {
            if (IPAddress.IsLoopback(ip)) return (Kind.Loopback, uri, null);
            return (Kind.Blocked, null, "Only localhost and public web addresses can be captured.");
        }
        if (host.EndsWith(".local", StringComparison.OrdinalIgnoreCase) || host.EndsWith(".internal", StringComparison.OrdinalIgnoreCase) || !host.Contains('.'))
            return (Kind.Blocked, null, "Only localhost and public web addresses can be captured.");
        return (Kind.External, uri, null);
    }

    /// <summary>Finds a Chromium-based browser (Chrome, Chromium, Edge, Brave). SHIFT_BROWSER overrides.</summary>
    public static string? FindBrowser()
    {
        var env = Environment.GetEnvironmentVariable("SHIFT_BROWSER");
        if (!string.IsNullOrWhiteSpace(env) && File.Exists(env)) return env;

        var candidates = new List<string>();
        if (OperatingSystem.IsWindows())
        {
            foreach (var root in new[] { Environment.GetEnvironmentVariable("ProgramFiles(x86)"), Environment.GetEnvironmentVariable("ProgramFiles"), Environment.GetEnvironmentVariable("LocalAppData") })
            {
                if (string.IsNullOrEmpty(root)) continue;
                candidates.Add(Path.Combine(root, "Microsoft", "Edge", "Application", "msedge.exe"));
                candidates.Add(Path.Combine(root, "Google", "Chrome", "Application", "chrome.exe"));
                candidates.Add(Path.Combine(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"));
            }
        }
        else if (OperatingSystem.IsMacOS())
        {
            candidates.AddRange(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium"]);
        }
        else
        {
            var path = (Environment.GetEnvironmentVariable("PATH") ?? "").Split(':', StringSplitOptions.RemoveEmptyEntries);
            foreach (var name in new[] { "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "microsoft-edge-stable", "brave-browser" })
                foreach (var dir in path) candidates.Add(Path.Combine(dir, name));
        }
        return candidates.FirstOrDefault(File.Exists);
    }

    public static string SafeName(string? name, Uri uri)
    {
        var raw = string.IsNullOrWhiteSpace(name) ? uri.Host : name;
        var cleaned = Regex.Replace(raw, @"[^A-Za-z0-9._-]+", "-").Trim('-', '.');
        return cleaned.Length == 0 ? "page" : cleaned[..Math.Min(cleaned.Length, 40)];
    }

    public static async Task<(bool Ok, string Message)> CaptureAsync(string browser, string url, string outFile, int width, int height, TimeSpan timeout, CancellationToken ct)
    {
        var profile = Path.Combine(Path.GetTempPath(), "shift-shot-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(profile);
        try
        {
            var psi = new ProcessStartInfo(browser)
            {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
            };
            foreach (var a in new[]
            {
                "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
                "--disable-sync", "--mute-audio", $"--user-data-dir={profile}", $"--window-size={width},{height}", "--virtual-time-budget=6000",
                $"--screenshot={outFile}",
            }) psi.ArgumentList.Add(a);
            if (Environment.IsPrivilegedProcess) psi.ArgumentList.Add("--no-sandbox");
            psi.ArgumentList.Add(url);
            ProcessEnv.Scrub(psi);

            using var p = new Process { StartInfo = psi };
            var err = new StringBuilder();
            p.ErrorDataReceived += (_, e) => { if (e.Data is not null && err.Length < 2000) err.AppendLine(e.Data); };
            p.OutputDataReceived += (_, _) => { };
            try { p.Start(); }
            catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException) { return (false, "Could not start the browser: " + e.Message); }
            p.BeginErrorReadLine(); p.BeginOutputReadLine();

            using var tcts = new CancellationTokenSource(timeout);
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct, tcts.Token);
            try { await p.WaitForExitAsync(linked.Token); }
            catch (OperationCanceledException)
            {
                try { p.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
                if (ct.IsCancellationRequested) throw;
                return (false, $"The page did not finish loading within {(int)timeout.TotalSeconds}s.");
            }
            if (!File.Exists(outFile) || new FileInfo(outFile).Length < 100) return (false, "The browser did not produce an image. " + err.ToString().Trim());
            return (true, "ok");
        }
        finally { try { Directory.Delete(profile, true); } catch (IOException) { } catch (UnauthorizedAccessException) { } }
    }
}

public sealed class ScreenshotPageTool() : ToolBase("screenshot_page",
    "Open a web page in a headless browser and save a screenshot into the project (under .shift/screenshots), then show it to the user with ![description](path). Use it to check how a page or app you built looks (for example http://localhost:3000 after start_process), or to show a public page. Localhost needs no approval; other sites need the user's approval unless the user wrote the address.",
    """{"type":"object","properties":{"url":{"type":"string"},"name":{"type":"string","description":"Short file name without extension."},"width":{"type":"integer","description":"Default 1280, 320 to 2560."},"height":{"type":"integer","description":"Default 800, 200 to 4000."}},"required":["url"]}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args)
    {
        var url = Req(args, "url");
        var (kind, _, error) = PageShot.Classify(url);
        if (kind == PageShot.Kind.Blocked) throw new ToolInputException(error!);
        return kind == PageShot.Kind.Loopback || ctx.Trust.IsTrusted(url)
            ? new ToolInspection($"Take a screenshot of {url}")
            : new ToolInspection($"Take a screenshot of {url}", NeedsApproval: true, Detail: "This opens the address in a browser on your computer, which sends a request to that site.");
    }

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var url = Req(args, "url");
        var (kind, uri, error) = PageShot.Classify(url);
        if (kind == PageShot.Kind.Blocked) return new ToolResult(error!, true);
        var browser = PageShot.FindBrowser();
        if (browser is null) return new ToolResult("No Chromium-based browser (Edge, Chrome, Chromium) was found on this computer, so screenshots are not available. Set SHIFT_BROWSER to a browser executable to use a different one.", true);

        var width = Math.Clamp(OptInt(args, "width") ?? 1280, 320, 2560);
        var height = Math.Clamp(OptInt(args, "height") ?? 800, 200, 4000);
        var dir = ctx.Workspace.Resolve(".shift/screenshots");
        Directory.CreateDirectory(dir);
        var file = $"{PageShot.SafeName(Opt(args, "name"), uri!)}-{ctx.Now:yyyyMMdd-HHmmss}.png";
        var full = Path.Combine(dir, file);
        var (ok, message) = await PageShot.CaptureAsync(browser, uri!.AbsoluteUri, full, width, height, TimeSpan.FromSeconds(45), ct);
        if (!ok) return new ToolResult(message, true);
        var rel = ".shift/screenshots/" + file;
        return new ToolResult($"Saved {rel} ({width}×{height}). Show it to the user with ![{uri.Host}]({rel})", Change: new FileChange(rel, "created", ctx.Now));
    }
}

// ------------------------------------------------------------------------------------------------ git and GitHub

public sealed partial class GitCommitTool() : ToolBase("git_commit",
    "Stage all changes in the project and commit them with a message. Needs the user's approval. Files that look like secrets (.env, keys, credentials) are never staged; they are listed so you can tell the user.",
    """{"type":"object","properties":{"message":{"type":"string","description":"Commit message: a short summary line, optionally a blank line and details."}},"required":["message"]}""")
{
    [GeneratedRegex(@"^[A-Za-z0-9._\-/]{1,200}$")] private static partial Regex Safe();

    public override ToolInspection Inspect(ToolContext ctx, JsonElement args)
    {
        var msg = Req(args, "message").Trim();
        if (msg.Length == 0) throw new ToolInputException("message is empty.");
        if (msg.Length > 4000) throw new ToolInputException("message is too long.");
        return new ToolInspection($"Commit all changes: {msg.Split('\n')[0]}", NeedsApproval: true, Detail: msg);
    }

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var msg = Req(args, "message").Trim();
        var root = ctx.Workspace.Root;
        var status = await GitRunner.StatusAsync(root, ct);
        if (!status.Available) return new ToolResult("git is not installed or not on the PATH.", true);
        if (!status.IsRepo) return new ToolResult("This project folder is not a git repository. Run `git init` first (run_command).", true);
        if (status.Changed.Count == 0) return new ToolResult("Nothing to commit: the working tree is clean.");

        var skipped = status.Changed.Where(c => FolderReader.LooksSecret(Path.GetFileName(c.Path))).Select(c => c.Path).ToList();
        var toAdd = status.Changed.Where(c => !skipped.Contains(c.Path)).Select(c => c.Path).ToList();
        if (toAdd.Count == 0) return new ToolResult("Every changed file looks like a secret, so nothing was staged: " + string.Join(", ", skipped), true);

        var add = new List<string> { "add", "--" };
        add.AddRange(toAdd);
        var (e1, o1) = await GitRunner.RunAsync(root, add, TimeSpan.FromSeconds(60), ct);
        if (e1 != 0) return new ToolResult("git add failed:\n" + o1, true);

        var commit = new List<string>();
        var (_, email) = await GitRunner.RunAsync(root, ["config", "user.email"], TimeSpan.FromSeconds(10), ct);
        if (string.IsNullOrWhiteSpace(email)) commit.AddRange(["-c", "user.name=Shift", "-c", "user.email=shift@localhost"]);
        commit.AddRange(["commit", "-m", msg]);
        var (e2, o2) = await GitRunner.RunAsync(root, commit, TimeSpan.FromSeconds(60), ct);
        var note = skipped.Count > 0 ? $"\nNot staged because they look like secrets: {string.Join(", ", skipped)}" : "";
        return new ToolResult((e2 == 0 ? "Committed.\n" : "git commit failed:\n") + o2 + note, e2 != 0);
    }
}

public sealed partial class GitPushTool() : ToolBase("git_push",
    "Push the current branch to a remote (default origin). For github.com remotes it uses the token saved in Settings → GitHub. Needs the user's approval. Never forces.",
    """{"type":"object","properties":{"remote":{"type":"string","description":"Default origin."},"branch":{"type":"string","description":"Default: the current branch."}}}""")
{
    [GeneratedRegex(@"^[A-Za-z0-9._\-/]{1,200}$")] private static partial Regex Safe();

    private static (string Remote, string? Branch) Parse(JsonElement args)
    {
        var remote = Opt(args, "remote") ?? "origin";
        var branch = Opt(args, "branch");
        if (!Safe().IsMatch(remote) || remote.StartsWith('-')) throw new ToolInputException("Invalid remote name.");
        if (branch is not null && (!Safe().IsMatch(branch) || branch.StartsWith('-') || branch.Contains(".."))) throw new ToolInputException("Invalid branch name.");
        return (remote, branch);
    }

    public override ToolInspection Inspect(ToolContext ctx, JsonElement args)
    {
        var (remote, branch) = Parse(args);
        return new ToolInspection($"Push {branch ?? "the current branch"} to {remote}", NeedsApproval: true,
            Detail: "This sends your commits to the remote repository.");
    }

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        var (remote, branch) = Parse(args);
        var root = ctx.Workspace.Root;
        if (branch is null)
        {
            var (eb, ob) = await GitRunner.RunAsync(root, ["rev-parse", "--abbrev-ref", "HEAD"], TimeSpan.FromSeconds(10), ct);
            branch = ob.Trim();
            if (eb != 0 || branch.Length == 0 || branch == "HEAD") return new ToolResult("There is no current branch to push (no commits yet, or a detached HEAD).", true);
        }
        var (eu, url) = await GitRunner.RunAsync(root, ["remote", "get-url", remote], TimeSpan.FromSeconds(10), ct);
        if (eu != 0) return new ToolResult($"There is no remote named '{remote}'. Add one with: git remote add {remote} <url>", true);
        url = url.Trim();

        var args2 = new List<string>();
        var redact = new List<string>();
        if (url.StartsWith("https://github.com/", StringComparison.OrdinalIgnoreCase) && ctx.GitHub is not null && await ctx.GitHub.TokenAsync(ct) is { } token)
        {
            var b64 = Convert.ToBase64String(Encoding.UTF8.GetBytes("x-access-token:" + token));
            args2.AddRange(["-c", "credential.helper=", "-c", $"http.https://github.com/.extraheader=AUTHORIZATION: basic {b64}"]);
            redact.AddRange([token, b64]);
        }
        args2.AddRange(["push", "--set-upstream", remote, branch]);
        var (e, o) = await GitRunner.RunAsync(root, args2, TimeSpan.FromMinutes(5), ct, redact);
        return new ToolResult((e == 0 ? $"Pushed {branch} to {remote}.\n" : "git push failed:\n") + o, e != 0);
    }
}

public sealed class GitHubCreateRepoTool() : ToolBase("github_create_repo",
    "Create a new repository on the user's GitHub account (private by default). Needs the user's approval and a token in Settings → GitHub. Afterwards add it as a remote and use git_push.",
    """{"type":"object","properties":{"name":{"type":"string"},"description":{"type":"string"},"private":{"type":"boolean","description":"Default true."}},"required":["name"]}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args)
    {
        var name = Req(args, "name");
        var priv = !(args.TryGetProperty("private", out var p) && p.ValueKind == JsonValueKind.False);
        return new ToolInspection($"Create the {(priv ? "private" : "PUBLIC")} GitHub repository {name}", NeedsApproval: true, Risk: priv ? ApprovalRisk.Normal : ApprovalRisk.High,
            Detail: priv ? null : "A public repository can be read by anyone.");
    }

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        if (ctx.GitHub is null) return DevToolText.NoHost("GitHub");
        var priv = !(args.TryGetProperty("private", out var p) && p.ValueKind == JsonValueKind.False);
        try
        {
            var repo = await ctx.GitHub.CreateRepoAsync(Req(args, "name"), Opt(args, "description"), priv, ct);
            return new ToolResult($"Created {repo.FullName} ({(repo.Private ? "private" : "public")}).\nURL: {repo.HtmlUrl}\nClone URL: {repo.CloneUrl}\nNext: git remote add origin {repo.CloneUrl}, then git_push.");
        }
        catch (AgentException e) { return new ToolResult(e.Message, true); }
    }
}

public sealed class GitHubCreatePullRequestTool() : ToolBase("github_create_pull_request",
    "Open a pull request on GitHub from a branch that has been pushed. Needs the user's approval and a token in Settings → GitHub.",
    """{"type":"object","properties":{"owner":{"type":"string"},"repo":{"type":"string"},"title":{"type":"string"},"body":{"type":"string"},"head":{"type":"string","description":"The branch with your changes."},"base":{"type":"string","description":"Default main."}},"required":["owner","repo","title","head"]}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args)
    {
        var (o, r, t, h) = (Req(args, "owner"), Req(args, "repo"), Req(args, "title"), Req(args, "head"));
        return new ToolInspection($"Open a pull request on {o}/{r}: {t}", NeedsApproval: true, Detail: $"{h} → {Opt(args, "base") ?? "main"}\n\n{Opt(args, "body")}");
    }

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        if (ctx.GitHub is null) return DevToolText.NoHost("GitHub");
        try
        {
            var pr = await ctx.GitHub.CreatePullRequestAsync(Req(args, "owner"), Req(args, "repo"), Req(args, "title"), Opt(args, "body"), Req(args, "head"), Opt(args, "base") ?? "main", ct);
            return new ToolResult($"Opened pull request #{pr.Number} ({pr.State}): {pr.HtmlUrl}");
        }
        catch (AgentException e) { return new ToolResult(e.Message, true); }
    }
}

// ------------------------------------------------------------------------------------------------ project check and delivery

public sealed class CheckProjectTool() : ToolBase("check_project",
    "Check that the project is healthy: detect its type, install dependencies (in the Docker sandbox only), then lint, build and run the tests, and report each step. For a project that already has code you MUST call this before you change any file, so you know what was broken already, and again after your changes to confirm nothing broke.",
    """{"type":"object","properties":{}}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args) =>
        ctx.Sandbox is { Active: true }
            ? new ToolInspection("Check the project in the Docker sandbox: install, build, test")
            : new ToolInspection("Check the project on this computer: build and test", NeedsApproval: true,
                Detail: "This runs the project's own build and test scripts on your computer. Turn on the Docker sandbox in Settings to run them in a container instead.");

    public override async Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        if (ctx.Checker is null) return DevToolText.NoHost("Project checks");
        CheckReport r;
        try { r = await ctx.Checker.RunAsync(ctx.ProjectId, ctx.Workspace.Root, ct); }
        catch (AgentException e) { return new ToolResult(e.Message, true); }
        var sb = new StringBuilder();
        sb.AppendLine($"Project check ({r.ProjectType}, {r.Where}): {(r.Passed is true ? "PASSED" : r.Passed is false ? "FAILED" : "NOT RUN")}. {r.Summary}");
        foreach (var s in r.Steps)
        {
            sb.AppendLine($"- {s.Name}: {s.Status}{(s.ExitCode is { } c && c != 0 ? $" (exit code {c})" : "")}  [{s.Command}]");
            if (s.Status == "failed" && s.Output.Length > 0) sb.AppendLine(s.Output);
            else if (s.Status == "skipped") sb.AppendLine("  " + s.Output);
        }
        return new ToolResult(sb.ToString().TrimEnd(), r.Passed is false);
    }
}

internal static class DeliveryText
{
    public static string Block(DeliveredFile f, string? description)
    {
        var json = JsonSerializer.Serialize(new { path = f.Path, name = f.Name, description });
        return $"```file\n{json}\n```";
    }
    public static string Size(long b) => b < 1024 * 1024 ? $"{Math.Max(1, b / 1024)} KB" : $"{b / 1024.0 / 1024.0:0.#} MB";
}

public sealed class BundleProjectTool() : ToolBase("bundle_project",
    "Zip the project (or only the listed files and folders) so the user can download it. Dependency folders (node_modules, .venv), build output, git data and secret-looking files are left out. Put the returned file block in your reply so the user gets a download card.",
    """{"type":"object","properties":{"name":{"type":"string","description":"File name without .zip."},"paths":{"type":"array","items":{"type":"string"},"description":"Project-relative files or folders. Default: everything."},"description":{"type":"string"}}}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args) => new("Bundle the project into a zip file");

    public override Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        List<string>? paths = null;
        if (args.TryGetProperty("paths", out var p) && p.ValueKind == JsonValueKind.Array)
            paths = p.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!).Take(50).ToList();
        try
        {
            var f = ProjectFiles.Bundle(ctx.Workspace, Opt(args, "name"), paths, ctx.Now, out var left);
            var note = left.Count > 0 ? "\nLeft out: " + string.Join(", ", left.Take(12)) + (left.Count > 12 ? $" and {left.Count - 12} more" : "") : "";
            return Task.FromResult(new ToolResult($"Created {f.Path}: {f.Files} files, {DeliveryText.Size(f.Bytes)}.{note}\nGive it to the user by including this block in your reply:\n{DeliveryText.Block(f, Opt(args, "description"))}",
                Change: new FileChange(f.Path, "created", ctx.Now)));
        }
        catch (AgentException e) { return Task.FromResult(new ToolResult(e.Message, true)); }
    }
}

public sealed class DeliverFileTool() : ToolBase("deliver_file",
    "Hand one file from the project to the user as a download (a report, an image, a generated document, an installer). Put the returned file block in your reply.",
    """{"type":"object","properties":{"path":{"type":"string"},"description":{"type":"string"}},"required":["path"]}""")
{
    public override ToolInspection Inspect(ToolContext ctx, JsonElement args) => new($"Offer {Req(args, "path")} as a download");

    public override Task<ToolResult> ExecuteAsync(ToolContext ctx, JsonElement args, CancellationToken ct)
    {
        try
        {
            var f = ProjectFiles.Info(ctx.Workspace, Req(args, "path"));
            return Task.FromResult(new ToolResult($"Ready ({DeliveryText.Size(f.Bytes)}). Give it to the user by including this block in your reply:\n{DeliveryText.Block(f, Opt(args, "description"))}"));
        }
        catch (AgentException e) { return Task.FromResult(new ToolResult(e.Message, true)); }
        catch (ToolInputException e) { return Task.FromResult(new ToolResult(e.Message, true)); }
    }
}
