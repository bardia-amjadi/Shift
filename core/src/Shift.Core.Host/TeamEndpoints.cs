using Shift.Core.Agents;

namespace Shift.Core.Host;

public sealed record TeamMemberBody(string? ProviderId, string? Model);
public sealed record TeamBody(bool? Enabled, TeamMemberBody? Planner, TeamMemberBody? Reviewer, TeamMemberBody? Fallback, string? When);

public static class TeamEndpoints
{
    public static void MapTeamApi(this RouteGroupBuilder v1)
    {
        var guard = ProviderEndpoints.Guard;

        v1.MapGet("/models/team", (TeamService team) => Results.Ok(team.Settings));

        v1.MapPut("/models/team", (TeamBody body, TeamService team) => guard(async () =>
        {
            static TeamMember? Member(TeamMemberBody? b) =>
                b is { ProviderId: { Length: > 0 } p, Model: { Length: > 0 } m } ? new TeamMember(p, m) : null;
            var cur = team.Settings;
            var next = new TeamSettings(body.Enabled ?? cur.Enabled, Member(body.Planner), Member(body.Reviewer), Member(body.Fallback), body.When ?? cur.When);
            return Results.Ok(await team.UpdateAsync(next));
        }));
    }
}
