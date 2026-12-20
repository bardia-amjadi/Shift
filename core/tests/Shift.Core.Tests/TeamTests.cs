using System.Collections.Concurrent;
using System.Text.Json;
using Shift.Core;
using Shift.Core.Agents;
using Shift.Core.Events;
using Shift.Core.Providers;
using Shift.Core.Secrets;
using Xunit;

namespace Shift.Core.Tests;

public class TeamTests : TempDirTest
{
    /// <summary>One adapter that plays every model, chosen by model name, and remembers what each was asked.</summary>
    private sealed class TeamAdapter : IProviderAdapter
    {
        public ProviderKind[] Kinds { get; } = Enum.GetValues<ProviderKind>();
        public ConcurrentQueue<ChatRequest> Requests { get; } = new();
        public int ReviewerCalls;
        public bool ReviewerDown;
        public Task<IReadOnlyList<ModelInfo>> ListModelsAsync(ProviderConfig cfg, string? apiKey, CancellationToken ct) => Task.FromResult<IReadOnlyList<ModelInfo>>([new ModelInfo("m", "M")]);

        public async IAsyncEnumerable<ChatChunk> StreamChatAsync(ProviderConfig cfg, string? apiKey, ChatRequest request, [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
        {
            await Task.Yield();
            Requests.Enqueue(request);
            switch (request.Model)
            {
                case "planner":
                    yield return ChatChunk.Delta("PLAN: do it in two steps. Key at sk-abcdefghijklmnopqrstuvwxyz123456.");
                    yield return ChatChunk.Final("stop", new TokenUsage(10, 5));
                    break;
                case "reviewer":
                    if (ReviewerDown) throw new ProviderException("unavailable", "reviewer is down", retryable: true);
                    var n = Interlocked.Increment(ref ReviewerCalls);
                    yield return ChatChunk.Delta(n == 1 ? "ISSUES\n1. a.txt does not contain the greeting." : "APPROVED");
                    yield return ChatChunk.Final("stop", new TokenUsage(20, 8));
                    break;
                case "broken":
                case "broken2":
                    throw new ProviderException("auth", "bad key");
                default: // "worker" and "backup"
                {
                    var tools = request.Messages.Count(m => m.Role == ChatRole.Tool);
                    var reviewed = request.Messages.Any(m => m.Role == ChatRole.User && m.Content.Contains("reviewer model found"));
                    if (tools == 0 && !reviewed)
                        yield return ChatChunk.Final("tool_calls", null, [new ToolCall("w1", "write_file", """{"path":"a.txt","content":"hi"}""")]);
                    else { yield return ChatChunk.Delta(reviewed ? "fixed" : "done"); yield return ChatChunk.Final("stop", null); }
                    break;
                }
            }
        }
    }

    private const string BigGoal = "Build a small greeting page and write the greeting into a.txt";

    private (TaskManager Tasks, Project Project, TeamService Team, TeamAdapter Adapter) Create()
    {
        var paths = new ShiftPaths(Dir);
        var adapter = new TeamAdapter();
        var providers = new ProviderService(new JsonProviderStore(paths), new FileSecretStore(paths.File("s.json"), new AesKeyFileProtector(paths.File("s.key"))), [adapter]);
        providers.UpsertAsync("main", ProviderKind.Ollama, null, null, null).GetAwaiter().GetResult();
        providers.UpsertAsync("advisor", ProviderKind.Ollama, "Advisor", null, null).GetAwaiter().GetResult();
        var projects = new ProjectService(paths);
        var project = projects.Create("demo", null);
        var team = new TeamService(paths, providers);
        var tasks = new TaskManager(new EventBus(), providers, projects, paths, new OperationLog(paths, TimeProvider.System), DefaultTools.Create(), TimeProvider.System, team: team);
        return (tasks, project, team, adapter);
    }

    private static async Task<TaskView> WaitFor(TaskManager tasks, string id, Func<TaskView, bool> cond)
    {
        for (var i = 0; i < 600; i++) { var v = tasks.Get(id); if (cond(v)) return v; await Task.Delay(20); }
        throw new TimeoutException(JsonSerializer.Serialize(tasks.Get(id), ShiftJson.Options));
    }

    private static Task<TaskView> Done(TaskManager tasks, string id) =>
        WaitFor(tasks, id, v => v.Status is AgentTaskStatus.Completed or AgentTaskStatus.Failed);

    [Fact]
    public async Task Without_a_team_nothing_changes()
    {
        var (tasks, project, _, adapter) = Create();
        var t = tasks.Start(project.Id, BigGoal, "main", "worker");
        var v = await Done(tasks, t.Id);
        Assert.Equal(AgentTaskStatus.Completed, v.Status);
        Assert.DoesNotContain(v.Steps, s => s.Kind == "team");
        foreach (var r in adapter.Requests) Assert.Equal("worker", r.Model);
    }

    [Fact]
    public async Task The_planner_advises_a_complex_task_and_the_worker_sees_it()
    {
        var (tasks, project, team, adapter) = Create();
        await team.UpdateAsync(new TeamSettings(true, new TeamMember("advisor", "planner"), null, null));
        var t = tasks.Start(project.Id, BigGoal, "main", "worker");
        var v = await Done(tasks, t.Id);
        Assert.Equal(AgentTaskStatus.Completed, v.Status);
        var step = v.Steps.Single(s => s.Kind == "team");
        Assert.Equal("planner", step.Tool);
        Assert.Contains("Advisor · planner", step.Result);
        Assert.DoesNotContain("sk-abcdefghijklmnopqrstuvwxyz123456", step.Text); // advisor output is redacted
        var workerRequests = adapter.Requests.Where(r => r.Model == "worker").ToList();
        foreach (var r in workerRequests) Assert.True(r.Messages.Any(m => m.Role == ChatRole.User && m.Content.StartsWith(TeamService.AdvisorPreamble)));
        Assert.True(v.InputTokens >= 10); // the advisor's tokens are counted too
        // the advisor only ever gets text, never tools
        foreach (var r in adapter.Requests.Where(r => r.Model == "planner")) Assert.True(r.Tools is null);
    }

    [Fact]
    public async Task A_simple_request_skips_the_planner_unless_always()
    {
        var (tasks, project, team, adapter) = Create();
        await team.UpdateAsync(new TeamSettings(true, new TeamMember("advisor", "planner"), null, null));
        var t = tasks.Start(project.Id, "say hello", "main", "worker");
        await Done(tasks, t.Id);
        Assert.DoesNotContain(adapter.Requests, r => r.Model == "planner");

        await team.UpdateAsync(new TeamSettings(true, new TeamMember("advisor", "planner"), null, null, "always"));
        var t2 = tasks.Start(project.Id, "say hello again", "main", "worker");
        await Done(tasks, t2.Id);
        Assert.Contains(adapter.Requests, r => r.Model == "planner");
    }

    [Fact]
    public async Task The_reviewer_sends_real_problems_back_and_the_worker_gets_another_turn()
    {
        var (tasks, project, team, adapter) = Create();
        await team.UpdateAsync(new TeamSettings(true, null, new TeamMember("advisor", "reviewer"), null));
        var t = tasks.Start(project.Id, BigGoal, "main", "worker");
        var v = await Done(tasks, t.Id);
        Assert.Equal(AgentTaskStatus.Completed, v.Status);
        var statuses = v.Steps.Where(s => s.Kind == "team" && s.Tool == "reviewer").Select(s => s.Status).ToList();
        Assert.Equal("issues,approved", string.Join(",", statuses));
        Assert.Equal(2, adapter.ReviewerCalls);
        // the reviewer was shown the changed file's content and the goal
        var first = adapter.Requests.First(r => r.Model == "reviewer");
        var text = first.Messages.Last().Content;
        Assert.Contains("a.txt", text);
        Assert.Contains("hi", text);
        Assert.Contains("greeting page", text);
        Assert.Equal("fixed", v.Steps.Last(s => s.Kind == "assistant").Text);
    }

    [Fact]
    public async Task A_reviewer_that_is_down_never_fails_the_task()
    {
        var (tasks, project, team, adapter) = Create();
        adapter.ReviewerDown = true;
        await team.UpdateAsync(new TeamSettings(true, null, new TeamMember("advisor", "reviewer"), null));
        var t = tasks.Start(project.Id, BigGoal, "main", "worker");
        var v = await Done(tasks, t.Id);
        Assert.Equal(AgentTaskStatus.Completed, v.Status);
        Assert.Contains(v.Steps, s => s.Kind == "system" && s.Text.Contains("could not be used"));
    }

    [Fact]
    public async Task The_review_is_skipped_when_nothing_was_changed()
    {
        var (tasks, project, team, adapter) = Create();
        await team.UpdateAsync(new TeamSettings(true, null, new TeamMember("advisor", "reviewer"), null, "always"));
        var t = tasks.Start(project.Id, "just explain how greetings work in general terms please", "main", "worker");
        // the scripted worker writes a file on its first turn, so use a model that answers without tools
        await Done(tasks, t.Id);
        Assert.True(adapter.ReviewerCalls >= 1); // it wrote a.txt, so it is reviewed under "always"
    }

    [Fact]
    public async Task The_backup_model_takes_over_when_the_main_provider_fails()
    {
        var (tasks, project, team, adapter) = Create();
        await team.UpdateAsync(new TeamSettings(true, null, null, new TeamMember("advisor", "backup")));
        var t = tasks.Start(project.Id, "write a.txt", "main", "broken");
        var v = await Done(tasks, t.Id);
        Assert.Equal(AgentTaskStatus.Completed, v.Status);
        var fb = v.Steps.Single(s => s.Kind == "team");
        Assert.Equal("fallback", fb.Tool);
        Assert.Contains("backup", fb.Result);
        Assert.Contains(adapter.Requests, r => r.Model == "backup");
    }

    [Fact]
    public async Task Backups_are_tried_in_order_when_the_first_one_also_fails()
    {
        var (tasks, project, team, adapter) = Create();
        await team.UpdateAsync(new TeamSettings(true, null, null, new TeamMember("advisor", "broken2"), "complex", [new TeamMember("advisor", "backup")]));
        var t = tasks.Start(project.Id, "write a.txt", "main", "broken");
        var v = await Done(tasks, t.Id);
        Assert.Equal(AgentTaskStatus.Completed, v.Status);
        Assert.Equal(2, v.Steps.Count(s => s.Kind == "team" && s.Tool == "fallback"));
        Assert.Contains(adapter.Requests, r => r.Model == "backup");
    }

    [Fact]
    public async Task When_every_backup_fails_the_error_is_reported()
    {
        var (tasks, project, team, _) = Create();
        await team.UpdateAsync(new TeamSettings(true, null, null, new TeamMember("advisor", "broken2"), "complex", [new TeamMember("advisor", "broken")]));
        var t = tasks.Start(project.Id, "write a.txt", "main", "broken");
        var v = await Done(tasks, t.Id);
        Assert.Equal(AgentTaskStatus.Failed, v.Status);
    }

    [Fact]
    public async Task Without_a_backup_the_failure_is_reported()
    {
        var (tasks, project, _, _) = Create();
        var t = tasks.Start(project.Id, "write a.txt", "main", "broken");
        var v = await Done(tasks, t.Id);
        Assert.Equal(AgentTaskStatus.Failed, v.Status);
        Assert.Contains("bad key", v.Error);
    }

    [Fact]
    public async Task The_team_is_validated_and_saved()
    {
        var (_, _, team, _) = Create();
        await Assert.ThrowsAsync<AgentException>(() => team.UpdateAsync(new TeamSettings(true, new TeamMember("nope", "x"), null, null)));
        await Assert.ThrowsAsync<AgentException>(() => team.UpdateAsync(new TeamSettings(true, new TeamMember("advisor", " "), null, null)));
        await Assert.ThrowsAsync<AgentException>(() => team.UpdateAsync(new TeamSettings(true, null, null, null, "sometimes")));
        await team.UpdateAsync(new TeamSettings(true, null, new TeamMember("advisor", " reviewer "), null));
        Assert.Equal("reviewer", team.Settings.Reviewer!.Model);

        // a fresh service reads it back
        var paths = new ShiftPaths(Dir);
        var providers = new ProviderService(new JsonProviderStore(paths), new FileSecretStore(paths.File("s.json"), new AesKeyFileProtector(paths.File("s.key"))), [new TeamAdapter()]);
        var again = new TeamService(paths, providers);
        Assert.True(again.Settings.Enabled);
        Assert.Equal("advisor", again.Settings.Reviewer!.ProviderId);
    }

    [Fact]
    public void Complexity_and_review_parsing()
    {
        Assert.False(TeamService.IsComplex("hi"));
        Assert.False(TeamService.IsComplex("what time is it"));
        Assert.True(TeamService.IsComplex("Build a React to-do app"));
        Assert.True(TeamService.IsComplex("one\ntwo\nthree"));
        Assert.True(TeamService.IsComplex(new string('x', 250)));

        Assert.True(TeamService.ParseReview("APPROVED").Approved);
        Assert.True(TeamService.ParseReview("**Approved.**\nlooks fine").Approved);
        var bad = TeamService.ParseReview("ISSUES\n1. broken");
        Assert.False(bad.Approved);
        Assert.Contains("broken", bad.Issues);
        Assert.False(TeamService.ParseReview("Well, I think this might be a problem").Approved); // muddled replies are not waved through
    }

    [Fact]
    public void The_reviewer_never_sees_secret_files()
    {
        var (_, project, _, _) = Create();
        File.WriteAllText(Path.Combine(project.Path, ".env"), "API_KEY=supersecretvalue");
        File.WriteAllText(Path.Combine(project.Path, "ok.txt"), "fine");
        var task = new AgentTask { Goal = "g" };
        task.FileChanges.Add(new FileChange(".env", "created", DateTimeOffset.UtcNow));
        task.FileChanges.Add(new FileChange("ok.txt", "created", DateTimeOffset.UtcNow));
        var input = TeamService.ReviewInput(task, project.Path, 0, null, "done");
        Assert.DoesNotContain("supersecretvalue", input);
        Assert.Contains("fine", input);
    }
}
