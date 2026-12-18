namespace Shift.Core.Knowledge;

public enum SourceKind { File, Url, Text, Folder, Repo }

/// <summary>A coarse, domain-based hint. It never verifies content; the note says so.</summary>
public sealed record Reliability(string Level, string Note);

public sealed record KnowledgeCollection(
    string Id, string Name, string? Description, DateTimeOffset CreatedAt,
    string? EmbeddingProviderId = null, string? EmbeddingModel = null);

public sealed record CollectionView(KnowledgeCollection Collection, int SourceCount, int ChunkCount, int EmbeddedChunks);

public sealed record KnowledgeSource(
    string Id, string CollectionId, SourceKind Kind, string Title, string Uri,
    DateTimeOffset AddedAt, DateTimeOffset RetrievedAt, string ContentHash,
    int ChunkCount, long CharCount, Reliability Reliability,
    string? Revision = null, string? EmbeddedWith = null, string? Note = null);

public sealed record KnowledgeChunk(string Id, int Ordinal, string? Location, string? Heading, string Text);

public sealed record SearchHit(
    string ChunkId, string SourceId, string CollectionId, string CollectionName,
    string SourceTitle, string SourceUri, SourceKind Kind, string? Location, string? Heading,
    string Excerpt, double Score, DateTimeOffset RetrievedAt, Reliability Reliability);

/// <summary>Mode is "keyword" or "hybrid" (keyword + embeddings). Warning explains a fallback.</summary>
public sealed record SearchResult(string Mode, IReadOnlyList<SearchHit> Hits, string? Warning = null);

public sealed record MemoryCitation(string? SourceId, string Title, string Uri);

/// <summary>
/// Status: "stated" (the user wrote it), "cited" (an agent wrote it and pointed at real sources),
/// "unverified" (an agent wrote it without a usable source). Only the first two are ever shown as established.
/// </summary>
public sealed record MemoryEntry(
    string Id, string Scope, string? ProjectId, string Text, string Origin, string Status,
    IReadOnlyList<MemoryCitation> Citations, DateTimeOffset CreatedAt);

public sealed record ExtractedPart(string? Location, string Text);

public sealed record ExtractedDocument(string? Title, IReadOnlyList<ExtractedPart> Parts, bool IsCode);

public sealed record RawChunk(string? Location, string? Heading, string Text);

public sealed class KnowledgeException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}
