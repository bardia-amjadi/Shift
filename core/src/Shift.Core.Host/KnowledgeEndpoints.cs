using System.Text;
using Shift.Core;
using Shift.Core.Agents;
using Shift.Core.Knowledge;

namespace Shift.Core.Host;

public sealed record CollectionBody(string? Name, string? Description, string? EmbeddingProviderId, string? EmbeddingModel, bool? ClearEmbedding);
public sealed record AddSourceBody(string? Kind, string? Url, string? Path, string? Title, string? Text);
public sealed record MemoryBody(string? Text, string? Scope, string? ProjectId);
public sealed record SearchConfigBody(string? Backend, string? SearxngUrl, string? ApiKey);
public sealed record ConversationBody(string? Text, string? ProviderId, string? Model);
public sealed record StartResearchBody(string? Question, string? ProviderId, string? Model, string? Collection);

public static class KnowledgeEndpoints
{
    private static string TitleOf(string goal)
    {
        var line = goal.Split('\n').Select(l => l.Trim()).FirstOrDefault(l => l.Length > 0 && !l.StartsWith("[Attached", StringComparison.Ordinal)) ?? goal.Trim();
        return line.Length <= 60 ? line : line[..57].TrimEnd() + "…";
    }

    public static void MapKnowledgeApi(this RouteGroupBuilder v1)
    {
        var guard = ProviderEndpoints.Guard;

        v1.MapGet("/knowledge/collections", (KnowledgeService k) => Results.Ok(new { collections = k.ListCollections() }));

        v1.MapPost("/knowledge/collections", (CollectionBody b, KnowledgeService k, CancellationToken ct) => guard(async () =>
            Results.Ok(await k.CreateCollectionAsync(b.Name ?? "", b.Description, b.EmbeddingProviderId, b.EmbeddingModel, ct))));

        v1.MapPatch("/knowledge/collections/{id}", (string id, CollectionBody b, KnowledgeService k, CancellationToken ct) => guard(async () =>
            Results.Ok(await k.UpdateCollectionAsync(id, b.Name, b.Description, b.EmbeddingProviderId, b.EmbeddingModel, b.ClearEmbedding ?? false, ct))));

        v1.MapDelete("/knowledge/collections/{id}", (string id, KnowledgeService k, CancellationToken ct) => guard(async () =>
        {
            await k.DeleteCollectionAsync(id, ct);
            return Results.NoContent();
        }));

        v1.MapPost("/knowledge/collections/{id}/embed", (string id, KnowledgeService k, CancellationToken ct) => guard(async () =>
            Results.Ok(new { updatedSources = await k.EmbedCollectionAsync(id, ct) })));

        v1.MapGet("/knowledge/collections/{id}/sources", (string id, KnowledgeService k) => guard(() =>
            Task.FromResult<IResult>(Results.Ok(new { sources = k.ListSources(id) }))));

        v1.MapPost("/knowledge/collections/{id}/sources", (string id, AddSourceBody b, KnowledgeService k, CancellationToken ct) => guard(async () =>
        {
            KnowledgeSource source = (b.Kind ?? "").ToLowerInvariant() switch
            {
                "url" => await k.AddUrlAsync(id, b.Url ?? "", ct),
                "path" => await k.AddPathAsync(id, b.Path ?? "", ct),
                "repo" => await k.AddRepoAsync(id, b.Url ?? "", ct),
                "text" => await k.AddTextAsync(id, b.Title ?? "", b.Text ?? "", ct),
                _ => throw new KnowledgeException("invalid", "Kind must be url, path, repo or text."),
            };
            return Results.Ok(source);
        }));

        // Raw file bytes in the body; the file name in the query string.
        v1.MapPost("/knowledge/collections/{id}/sources/file", (string id, string name, HttpRequest req, KnowledgeService k, CancellationToken ct) => guard(async () =>
        {
            using var ms = new MemoryStream();
            var buffer = new byte[81920];
            int n;
            while ((n = await req.Body.ReadAsync(buffer, ct)) > 0)
            {
                ms.Write(buffer, 0, n);
                if (ms.Length > DocumentExtractor.MaxBytes) throw new KnowledgeException("too_large", "The file is larger than 25 MB.");
            }
            return Results.Ok(await k.AddFileAsync(id, name, ms.ToArray(), ct));
        }));

        v1.MapPost("/knowledge/sources/{id}/refresh", (string id, KnowledgeService k, CancellationToken ct) => guard(async () =>
            Results.Ok(await k.RefreshAsync(id, ct))));

        v1.MapDelete("/knowledge/sources/{id}", (string id, KnowledgeService k, CancellationToken ct) => guard(async () =>
        {
            await k.DeleteSourceAsync(id, ct);
            return Results.NoContent();
        }));

        v1.MapGet("/knowledge/search", (string q, string? collectionId, int? limit, KnowledgeService k, CancellationToken ct) => guard(async () =>
            Results.Ok(await k.SearchAsync(q, string.IsNullOrEmpty(collectionId) ? null : [collectionId], limit ?? 8, ct))));

        // ---- memory ----
        v1.MapGet("/memory", (string? scope, string? projectId, KnowledgeService k) =>
            Results.Ok(new { notes = k.ListMemory(scope, projectId) }));

        v1.MapPost("/memory", (MemoryBody b, KnowledgeService k) => guard(() =>
            Task.FromResult<IResult>(Results.Ok(k.AddMemory(b.Text ?? "", b.Scope ?? "user", b.ProjectId, "user")))));

        v1.MapDelete("/memory/{id}", (string id, KnowledgeService k) =>
            k.DeleteMemory(id) ? Results.NoContent() : Results.Json(new { error = new { code = "not_found", message = "No such note.", retryable = false } }, statusCode: 404));

        // ---- research ----
        v1.MapGet("/research/search", (WebSearchService s, CancellationToken ct) => guard(async () => Results.Ok(await s.GetStatusAsync(ct))));

        v1.MapPut("/research/search", (SearchConfigBody b, WebSearchService s, CancellationToken ct) => guard(async () =>
            Results.Ok(await s.SetAsync(b.Backend ?? "none", b.SearxngUrl, b.ApiKey, ct))));

        v1.MapDelete("/research/search/key", (WebSearchService s, CancellationToken ct) => guard(async () =>
        {
            await s.ClearKeyAsync(ct);
            return Results.NoContent();
        }));

        // ---- conversations: the app's single chat. One conversation = one assistant task + a private workspace folder. ----
        v1.MapGet("/conversations", (TaskManager tasks) =>
            Results.Ok(new
            {
                conversations = tasks.List().Where(t => t.Kind == "assistant")
                    .Select(t => new { t.Id, Title = TitleOf(t.Goal), t.Status, t.UpdatedAt, t.CreatedAt }),
            }));

        v1.MapPost("/conversations", (ConversationBody b, ProjectService projects, TaskManager tasks) => guard(() =>
        {
            var text = (b.Text ?? "").Trim();
            if (text.Length == 0) throw new AgentException("invalid", "Write a message first.");
            var project = projects.Create(TitleOf(text), null);
            return Task.FromResult<IResult>(Results.Ok(tasks.Start(project.Id, text, b.ProviderId ?? "", b.Model ?? "", "assistant")));
        }));

        v1.MapDelete("/conversations/{id}", (string id, TaskManager tasks, ProjectService projects) => guard(() =>
        {
            var projectId = tasks.Get(id).ProjectId;
            tasks.Delete(id);
            if (tasks.List(projectId).Count == 0) projects.Delete(projectId);
            return Task.FromResult<IResult>(Results.NoContent());
        }));

        // Attachments from the chat box go to a collection called "Library", created on first use. Same name = replaced.
        v1.MapPost("/library/files", (string name, HttpRequest req, KnowledgeService k, CancellationToken ct) => guard(async () =>
        {
            using var ms = new MemoryStream();
            var buffer = new byte[81920];
            int n;
            while ((n = await req.Body.ReadAsync(buffer, ct)) > 0)
            {
                ms.Write(buffer, 0, n);
                if (ms.Length > DocumentExtractor.MaxBytes) throw new KnowledgeException("too_large", "The file is larger than 25 MB.");
            }
            var library = k.FindCollection("Library") ?? await k.CreateCollectionAsync("Library", "Files you attached in chat", null, null, ct);
            var fileName = Path.GetFileName(name);
            var existing = k.ListSources(library.Id).FirstOrDefault(s => s.Uri == "upload:" + fileName);
            if (existing is not null) await k.DeleteSourceAsync(existing.Id, ct);
            return Results.Ok(await k.AddFileAsync(library.Id, name, ms.ToArray(), ct));
        }));

        v1.MapPost("/research", (StartResearchBody b, ProjectService projects, TaskManager tasks, KnowledgeService k, ShiftPaths paths) => guard(() =>
        {
            var question = (b.Question ?? "").Trim();
            if (question.Length == 0) throw new AgentException("invalid", "Enter a research question.");

            var folder = Path.Combine(paths.DataDir, "workspaces", "research");
            var project = projects.List().FirstOrDefault(p => string.Equals(Path.GetFullPath(p.Path), Path.GetFullPath(folder), StringComparison.OrdinalIgnoreCase))
                          ?? projects.Create("Research", null);

            var goal = question;
            if (!string.IsNullOrWhiteSpace(b.Collection))
            {
                var c = k.FindCollection(b.Collection) ?? throw new AgentException("not_found", $"No collection '{b.Collection}'.");
                goal += $"\n\nSave the sources you rely on in the knowledge collection \"{c.Name}\" (add_to_knowledge).";
            }
            return Task.FromResult<IResult>(Results.Ok(tasks.Start(project.Id, goal, b.ProviderId ?? "", b.Model ?? "", "research")));
        }));
    }
}
