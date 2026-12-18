using Shift.Core.Providers;

namespace Shift.Core.Knowledge;

public interface IEmbedder
{
    Task<bool> SupportsAsync(string providerId, CancellationToken ct);
    Task<float[][]> EmbedAsync(string providerId, string model, IReadOnlyList<string> inputs, CancellationToken ct);
}

public sealed class ProviderEmbedder(ProviderService providers) : IEmbedder
{
    public async Task<bool> SupportsAsync(string providerId, CancellationToken ct)
    {
        try { return await providers.SupportsEmbeddingsAsync(providerId, ct); }
        catch (ProviderException ex) { throw new KnowledgeException("invalid", ex.Message); }
    }

    public async Task<float[][]> EmbedAsync(string providerId, string model, IReadOnlyList<string> inputs, CancellationToken ct)
    {
        try { return await providers.EmbedAsync(providerId, model, inputs, ct); }
        catch (ProviderException ex) { throw new KnowledgeException("embedding_failed", ex.Message); }
    }
}
