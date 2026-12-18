using Shift.Core.Agents;
using Shift.Core.Providers;

namespace Shift.Core.Host;

public sealed record CreateProjectBody(string? Name, string? Path);
public sealed record StartTaskBody(string? Goal, string? ProviderId, string? Model);
public sealed record TaskMessageBody(string? Text);
public sealed record ApprovalBody(ApprovalDecision Decision);

public static class AgentEndpoints
{
    public static void MapAgentApi(this RouteGroupBuilder v1)
    {
        var guard = ProviderEndpoints.Guard;

        v1.MapGet("/tools", (TaskManager tasks) =>
            Results.Ok(new { tools = tasks.ToolDefinitions.Select(t => new { t.Name, t.Description }) }));

        v1.MapGet("/projects", (ProjectService projects) => Results.Ok(new { projects = projects.List() }));

        v1.MapPost("/projects", (CreateProjectBody body, ProjectService projects) => guard(() =>
            Task.FromResult<IResult>(Results.Ok(projects.Create(body.Name ?? "", body.Path)))));

        v1.MapDelete("/projects/{id}", (string id, ProjectService projects) => guard(() =>
        {
            projects.Delete(id);
            return Task.FromResult<IResult>(Results.NoContent());
        }));

        v1.MapGet("/tasks", (string? projectId, TaskManager tasks) => Results.Ok(new { tasks = tasks.List(projectId) }));

        v1.MapPost("/projects/{id}/tasks", (string id, StartTaskBody body, TaskManager tasks, ProviderService providers, CancellationToken ct) => guard(async () =>
        {
            if (string.IsNullOrWhiteSpace(body.ProviderId)) throw new AgentException("invalid", "providerId is required.");
            await providers.ValidateAsync(body.ProviderId, ct);
            return Results.Ok(tasks.Start(id, body.Goal ?? "", body.ProviderId, body.Model ?? ""));
        }));

        v1.MapGet("/tasks/{id}", (string id, TaskManager tasks) => guard(() => Task.FromResult<IResult>(Results.Ok(tasks.Get(id)))));

        v1.MapGet("/tasks/{id}/image", (string id, string? path, TaskManager tasks) => guard(() =>
        {
            var (bytes, type) = tasks.ReadImage(id, path);
            return Task.FromResult<IResult>(Results.File(bytes, type));
        }));

        v1.MapPost("/tasks/{id}/message", (string id, TaskMessageBody body, TaskManager tasks) => guard(() =>
            Task.FromResult<IResult>(Results.Ok(tasks.Message(id, body.Text ?? "")))));

        v1.MapPost("/tasks/{id}/pause", (string id, TaskManager tasks) => guard(() => Task.FromResult<IResult>(Results.Ok(tasks.Pause(id)))));
        v1.MapPost("/tasks/{id}/resume", (string id, TaskManager tasks) => guard(() => Task.FromResult<IResult>(Results.Ok(tasks.Resume(id)))));
        v1.MapPost("/tasks/{id}/cancel", (string id, TaskManager tasks) => guard(() => Task.FromResult<IResult>(Results.Ok(tasks.Cancel(id)))));

        v1.MapPost("/tasks/{id}/approvals/{approvalId}", (string id, string approvalId, ApprovalBody body, TaskManager tasks) => guard(() =>
            Task.FromResult<IResult>(Results.Ok(tasks.Approve(id, approvalId, body.Decision)))));
    }
}
