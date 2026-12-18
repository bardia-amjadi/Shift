using Shift.Core.Providers;

namespace Shift.Core.Agents;

public enum AgentTaskStatus { Running, Paused, WaitingApproval, Completed, Failed, Cancelled, Interrupted }

public enum ApprovalRisk { Normal, High }

public enum ApprovalDecision { Deny, Approve, ApproveForTask }

public sealed record Project(string Id, string Name, string Path, DateTimeOffset CreatedAt);

/// <param name="Kind">user | assistant | tool | system</param>
/// <param name="Status">ok | error | denied | pending (tool steps); empty otherwise</param>
public sealed record TaskStep(int Id, string Kind, string Text, string? Tool, string Status, string? Result, DateTimeOffset Time);

/// <param name="Status">pending | in_progress | done</param>
public sealed record PlanItem(string Text, string Status);

public sealed record FileChange(string Path, string Action, DateTimeOffset Time);

public sealed record ApprovalRequest(string Id, string Tool, string Summary, ApprovalRisk Risk, string? Detail);

/// <summary>Mutable server-side state of a task. All access goes through TaskManager, which locks <see cref="Sync"/>.</summary>
public sealed class AgentTask
{
    public string Id { get; set; } = "";
    public string ProjectId { get; set; } = "";
    public string Goal { get; set; } = "";
    public string ProviderId { get; set; } = "";
    public string Model { get; set; } = "";
    public AgentTaskStatus Status { get; set; } = AgentTaskStatus.Running;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public List<TaskStep> Steps { get; set; } = new();
    public List<PlanItem> Plan { get; set; } = new();
    public List<FileChange> FileChanges { get; set; } = new();
    public ApprovalRequest? PendingApproval { get; set; }
    public string? Error { get; set; }
    public long InputTokens { get; set; }
    public long OutputTokens { get; set; }
    public bool AutoApproveCommands { get; set; }
    public string Kind { get; set; } = "engineering";
    public List<ChatMessage> Messages { get; set; } = new();

    [System.Text.Json.Serialization.JsonIgnore]
    public object Sync { get; } = new();
}

/// <summary>Immutable snapshot returned by the API (no transcript).</summary>
public sealed record TaskView(
    string Id, string ProjectId, string Goal, string ProviderId, string Model,
    AgentTaskStatus Status, bool PauseRequested, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt,
    IReadOnlyList<TaskStep> Steps, IReadOnlyList<PlanItem> Plan, IReadOnlyList<FileChange> FileChanges,
    ApprovalRequest? PendingApproval, string? Error, long InputTokens, long OutputTokens, bool AutoApproveCommands,
    string Kind = "engineering");

/// <summary>Raised for agent/project/task problems. Code: invalid | not_found | conflict.</summary>
public sealed class AgentException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}
