using Shift.Core.Knowledge;
using Shift.Core.Providers;

namespace Shift.Core.Host;

public sealed record PullBody(string? Model);
public sealed record LightweightBody(bool? SearchFirst);

public static class LocalModelEndpoints
{
    public static void MapLocalModelApi(this RouteGroupBuilder v1)
    {
        var guard = ProviderEndpoints.Guard;

        // Status of Ollama, installed models, running downloads, and whether web search (which small models rely on) is set up.
        v1.MapGet("/local-models", (LocalModelService local, WebSearchService search) => guard(async () =>
        {
            var status = await local.StatusAsync();
            var s = await search.GetStatusAsync();
            return Results.Ok(new { status, searchConfigured = s.Configured });
        }));

        // What this computer can run (memory and an NVIDIA card if there is one), so the Offline plan can recommend models that fit.
        v1.MapGet("/system", (SystemProbe probe, CancellationToken ct) => guard(async () => Results.Ok(await probe.ProbeAsync(ct))));

        v1.MapPost("/local-models/pulls", (PullBody body, LocalModelService local) => guard(async () =>
            Results.Accepted(value: await local.StartPullAsync(body.Model ?? ""))));

        v1.MapDelete("/local-models/pulls/{*model}", (string model, LocalModelService local) =>
            local.CancelPull(model) ? Results.NoContent() : Results.NotFound());

        v1.MapPut("/local-models/settings", (LightweightBody body, LocalModelService local) =>
            Results.Ok(body.SearchFirst is { } on ? local.SetSearchFirst(on) : local.Settings));
    
        // Ollama itself: is it installed/running, install it (Windows), or start it. Only runs when the person asks.
        v1.MapGet("/local-models/ollama", (OllamaSetup setup) => guard(async () => Results.Ok(await setup.InfoAsync())));
        v1.MapPost("/local-models/ollama/install", (OllamaSetup setup) => guard(() => Task.FromResult(Results.Accepted(value: setup.StartInstall()))));
        v1.MapDelete("/local-models/ollama/install", (OllamaSetup setup) => setup.Cancel() ? Results.NoContent() : Results.NotFound());
        v1.MapPost("/local-models/ollama/start", (OllamaSetup setup) => guard(async () =>
            await setup.StartInstalledAsync() ? Results.Ok(await setup.InfoAsync()) : Results.Problem("Ollama did not start in time.", statusCode: 504)));
    }
}
