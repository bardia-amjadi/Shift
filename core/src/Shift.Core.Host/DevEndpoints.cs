using Shift.Core.Agents;
using Shift.Core.Dev;

namespace Shift.Core.Host;

public sealed record StartProcessBody(string? Command);
public sealed record ProcessInputBody(string? Text);
public sealed record GitHubTokenBody(string? Token);
public sealed record SandboxBody(bool? Enabled, bool? Network, string? Image, bool? ClearImage);

public static class DevEndpoints
{
    public static void MapDevApi(this RouteGroupBuilder v1)
    {
        var guard = ProviderEndpoints.Guard;

        // Terminal: the user starts commands in a project folder themselves, so no approval step.
        v1.MapPost("/projects/{id}/processes", (string id, StartProcessBody body, ProjectService projects, ProcessHost host) => guard(() =>
        {
            var project = projects.Get(id) ?? throw new AgentException("not_found", "Project not found.");
            return Task.FromResult<IResult>(Results.Ok(host.Start(project.Id, project.Path, body.Command ?? "", "user")));
        }));

        v1.MapGet("/projects/{id}/processes", (string id, ProcessHost host) => Results.Ok(new { processes = host.List(id) }));

        v1.MapGet("/processes/{pid}/output", (string pid, long? since, ProcessHost host) => guard(() =>
            Task.FromResult<IResult>(Results.Ok(new { info = host.Get(pid), output = host.ReadOutput(pid, since ?? 0) }))));

        v1.MapPost("/processes/{pid}/input", (string pid, ProcessInputBody body, ProcessHost host) => guard(() =>
        {
            host.WriteInput(pid, body.Text ?? "");
            return Task.FromResult<IResult>(Results.NoContent());
        }));

        v1.MapDelete("/processes/{pid}", (string pid, ProcessHost host) => guard(() =>
            Task.FromResult<IResult>(Results.Ok(host.Stop(pid)))));

        // Presentations and reports: saved into <project>/exports. The body is the HTML text.
        v1.MapPost("/tasks/{id}/exports", (string id, string? name, string? format, HttpContext http, TaskManager tasks, TimeProvider clock) => guard(async () =>
        {
            var path = tasks.ProjectPathOf(id);
            using var reader = new StreamReader(http.Request.Body, System.Text.Encoding.UTF8);
            var buf = new char[DocumentExporter.MaxBytes + 1];
            var n = await reader.ReadBlockAsync(buf, 0, buf.Length);
            if (n > DocumentExporter.MaxBytes) throw new AgentException("too_large", "The document is larger than 8 MB.");
            return Results.Ok(await DocumentExporter.SaveAsync(path, name, format ?? "html", new string(buf, 0, n), clock.GetUtcNow(), http.RequestAborted));
        }));

        // Docker sandbox
        v1.MapGet("/integrations/sandbox", (SandboxService sb) => guard(() => Task.FromResult<IResult>(Results.Ok(sb.Status()))));
        v1.MapPut("/integrations/sandbox", (SandboxBody body, SandboxService sb) => guard(() =>
        {
            sb.Update(body.Enabled, body.Network, body.Image, body.ClearImage == true);
            return Task.FromResult<IResult>(Results.Ok(sb.Status()));
        }));

        // Project check: the user can run it from the app; the assistant has the same thing as the check_project tool.
        v1.MapPost("/projects/{id}/check", (string id, ProjectService projects, ProjectChecker checker, CancellationToken ct) => guard(async () =>
        {
            var project = projects.Get(id) ?? throw new AgentException("not_found", "Project not found.");
            return Results.Ok(await checker.RunAsync(project.Id, project.Path, ct));
        }));
        v1.MapGet("/projects/{id}/check", (string id, ProjectService projects, ProjectChecker checker) => guard(() =>
        {
            var project = projects.Get(id) ?? throw new AgentException("not_found", "Project not found.");
            return Task.FromResult<IResult>(Results.Ok(new { report = checker.Latest(project.Path), canCheck = checker.HasPlan(project.Path) }));
        }));

        // Files the assistant handed over.
        v1.MapGet("/tasks/{id}/file/info", (string id, string path, TaskManager tasks) => guard(() =>
            Task.FromResult<IResult>(Results.Ok(ProjectFiles.Info(new Workspace(tasks.ProjectPathOf(id)), path) with { Path = path }))));
        v1.MapGet("/tasks/{id}/file", (string id, string path, TaskManager tasks) => guard(() =>
        {
            var ws = new Workspace(tasks.ProjectPathOf(id));
            var info = ProjectFiles.Info(ws, path);
            var full = ProjectFiles.Resolve(ws, path);
            return Task.FromResult<IResult>(Results.File(full, "application/octet-stream", info.Name, enableRangeProcessing: false));
        }));

        v1.MapGet("/projects/{id}/git", (string id, ProjectService projects, CancellationToken ct) => guard(async () =>
        {
            var project = projects.Get(id) ?? throw new AgentException("not_found", "Project not found.");
            return Results.Ok(await GitRunner.StatusAsync(project.Path, ct));
        }));

        v1.MapGet("/integrations/github", (GitHubService gh, CancellationToken ct) => guard(async () =>
            Results.Ok(await gh.StatusAsync(ct))));

        v1.MapPut("/integrations/github/token", (GitHubTokenBody body, GitHubService gh, CancellationToken ct) => guard(async () =>
        {
            await gh.SetTokenAsync(body.Token ?? "", ct);
            return Results.Ok(await gh.StatusAsync(ct));
        }));

        v1.MapDelete("/integrations/github/token", (GitHubService gh, CancellationToken ct) => guard(async () =>
        {
            await gh.ClearTokenAsync(ct);
            return Results.NoContent();
        }));
    }
}
