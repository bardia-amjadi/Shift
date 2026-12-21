using Shift.Core.Knowledge;
using System.Net.WebSockets;
using System.Text.Json;
using System.Text.Json.Serialization;
using Shift.Core;
using Shift.Core.Agents;
using Shift.Core.Events;
using Shift.Core.Host;
using Shift.Core.Providers;
using Shift.Core.Secrets;
using Shift.Core.Security;

const int DefaultPort = 47821;

var builder = WebApplication.CreateBuilder(args);

// Port: --port <n> or SHIFT_CORE_PORT. Always loopback; the engine is never exposed to the network.
var port = DefaultPort;
for (var i = 0; i < args.Length - 1; i++)
    if (args[i] == "--port" && int.TryParse(args[i + 1], out var p)) port = p;
if (int.TryParse(Environment.GetEnvironmentVariable("SHIFT_CORE_PORT"), out var envPort)) port = envPort;
builder.WebHost.UseUrls($"http://127.0.0.1:{port}");

// The WebSocket handshake carries the session token in the query string, and request logging would record it.
builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);

// Session token: the desktop app generates one per launch and passes it in. Empty = development mode, no auth.
var sessionToken = Environment.GetEnvironmentVariable("SHIFT_CORE_TOKEN");

builder.Services.AddSingleton<IEventBus, EventBus>();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton(EngineInfo.Current);
builder.Services.AddHostedService<HeartbeatService>();

// AI providers
builder.Services.AddSingleton(new ShiftPaths());
builder.Services.AddSingleton<ISecretStore>(sp => FileSecretStore.CreateDefault(sp.GetRequiredService<ShiftPaths>()));
builder.Services.AddSingleton<IProviderStore, JsonProviderStore>();
builder.Services.AddSingleton(new HttpClient(new SocketsHttpHandler
{
    ConnectTimeout = TimeSpan.FromSeconds(15),
    PooledConnectionLifetime = TimeSpan.FromMinutes(5),
}) { Timeout = Timeout.InfiniteTimeSpan }); // streaming responses can be long; cancellation comes from the caller
builder.Services.AddSingleton<IProviderAdapter>(sp => new OpenAiCompatibleAdapter(sp.GetRequiredService<HttpClient>()));
builder.Services.AddSingleton<IProviderAdapter>(sp => new AnthropicAdapter(sp.GetRequiredService<HttpClient>()));
builder.Services.AddSingleton<IProviderAdapter>(sp => new GeminiAdapter(sp.GetRequiredService<HttpClient>()));
builder.Services.AddSingleton<ProviderService>();

// Agents
builder.Services.AddSingleton<IReadOnlyList<ITool>>(DefaultTools.Create());
builder.Services.AddSingleton<ProjectService>();
builder.Services.AddSingleton<OperationLog>();
builder.Services.AddSingleton(sp => new WebFetcher(allowPrivate: Environment.GetEnvironmentVariable("SHIFT_ALLOW_PRIVATE_FETCH") == "1"));
builder.Services.AddSingleton<IEmbedder, ProviderEmbedder>();
builder.Services.AddSingleton<KnowledgeService>();
builder.Services.AddSingleton<WebSearchService>();
builder.Services.AddSingleton<Shift.Core.Dev.SandboxService>();
builder.Services.AddSingleton<TeamService>();
builder.Services.AddSingleton<LocalModelService>();
builder.Services.AddSingleton(sp =>
{
    var http = sp.GetRequiredService<HttpClient>();
    return new OllamaSetup(sp.GetRequiredService<ShiftPaths>(), http, new SystemInstallerRunner(), async ct =>
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct); cts.CancelAfter(TimeSpan.FromSeconds(3));
        using var r = await http.GetAsync(LocalModelService.DefaultOllama + "/api/version", cts.Token);
        return r.IsSuccessStatusCode;
    });
});
builder.Services.AddSingleton(sp => new Shift.Core.Dev.ProcessHost(sp.GetRequiredService<Shift.Core.Events.IEventBus>(), sp.GetRequiredService<TimeProvider>(), sp.GetRequiredService<Shift.Core.Dev.SandboxService>()));
builder.Services.AddSingleton<Shift.Core.Dev.ProjectChecker>();
builder.Services.AddSingleton(sp => new Shift.Core.Dev.GitHubService(sp.GetRequiredService<HttpClient>(), sp.GetRequiredService<Shift.Core.Secrets.ISecretStore>()));
builder.Services.AddSingleton<TaskManager>();
builder.Services.AddSingleton(new SystemProbe(new SystemProbeRunner()));

builder.Services.ConfigureHttpJsonOptions(o =>
    o.SerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)));
builder.Services.AddCors(o => o.AddDefaultPolicy(policy => policy
    .SetIsOriginAllowed(OriginPolicy.IsAllowed)
    .AllowAnyHeader()
    .AllowAnyMethod()));

var app = builder.Build();
var json = ShiftJson.Options;
var started = DateTimeOffset.UtcNow;

app.UseCors();

// Reject foreign browser origins (including WebSocket handshakes, which CORS does not cover),
// then require the session token on everything.
app.Use(async (ctx, next) =>
{
    if (!OriginPolicy.IsAllowed(ctx.Request.Headers.Origin.ToString()))
    {
        ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
        return;
    }
    if (ctx.Request.Method != HttpMethods.Options &&
        !TokenAuth.IsAuthorized(sessionToken, ctx.Request.Headers.Authorization.ToString(), ctx.Request.Query["token"].ToString()))
    {
        ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
        return;
    }
    await next();
});

app.UseWebSockets();

var v1 = app.MapGroup($"/{ApiVersion.Current}");

v1.MapGet("/health", () => Results.Ok(new
{
    status = "ok",
    startedAt = started,
    uptimeSeconds = Math.Round((DateTimeOffset.UtcNow - started).TotalSeconds),
}));

v1.MapGet("/version", (EngineInfo info) => Results.Ok(info));

v1.MapProviderApi();
v1.MapAgentApi(); v1.MapKnowledgeApi(); v1.MapDevApi(); v1.MapTeamApi(); v1.MapLocalModelApi();

// Live event stream. Each message is one JSON-encoded EngineEvent.
v1.Map("/events", async Task<IResult> (HttpContext ctx, IEventBus bus, EngineInfo info) =>
{
    if (!ctx.WebSockets.IsWebSocketRequest)
        return Results.BadRequest(new { error = "WebSocket upgrade required." });

    using var socket = await ctx.WebSockets.AcceptWebSocketAsync();
    using var subscription = bus.Subscribe();
    var ct = ctx.RequestAborted;

    async Task SendAsync(EngineEvent e)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(e, json);
        await socket.SendAsync(bytes, WebSocketMessageType.Text, true, ct);
    }

    // Drain incoming frames so we notice when the client closes.
    var receiver = Task.Run(async () =>
    {
        var buffer = new byte[1024];
        try
        {
            while (socket.State == WebSocketState.Open)
            {
                var result = await socket.ReceiveAsync(buffer, ct);
                if (result.MessageType == WebSocketMessageType.Close) break;
            }
        }
        catch (Exception) { /* connection dropped */ }
    }, ct);

    try
    {
        await SendAsync(EngineEvent.Now("engine.hello", new { info.Version, info.ApiVersion }));
        var pump = Task.Run(async () =>
        {
            await foreach (var e in subscription.Reader.ReadAllAsync(ct)) await SendAsync(e);
        }, ct);
        await Task.WhenAny(receiver, pump);
    }
    catch (Exception) when (ct.IsCancellationRequested || socket.State != WebSocketState.Open)
    {
        // Client went away.
    }

    if (socket.State == WebSocketState.Open)
    {
        try { await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None); }
        catch (Exception) { }
    }
    return Results.Empty;
});

app.Logger.LogInformation("Shift Core Engine {Version} listening on http://127.0.0.1:{Port} (auth {Auth})",
    EngineInfo.Current.Version, port, string.IsNullOrEmpty(sessionToken) ? "OFF (development)" : "on");
app.Run();
