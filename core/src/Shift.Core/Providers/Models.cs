namespace Shift.Core.Providers;

public enum ProviderKind { Anthropic, OpenAI, Gemini, Ollama, OpenRouter, OpenAICompatible }

/// <summary>A configured provider. API keys are never part of this record; they live in the secret store.</summary>
public sealed record ProviderConfig(string Id, ProviderKind Kind, string DisplayName, string BaseUrl, bool Enabled = true);

public sealed record ProviderStatus(string Id, ProviderKind Kind, string DisplayName, string BaseUrl, bool Enabled, bool HasKey, bool IsLocal);

public sealed record ProviderKindInfo(ProviderKind Kind, string Label, string DefaultBaseUrl, bool RequiresApiKey, string Notes);

/// <summary>
/// A model offered by a provider. Capability flags are null when the provider does not report them;
/// Shift never guesses.
/// </summary>
public sealed record ModelInfo(string Id, string DisplayName, int? ContextWindow = null, bool? SupportsVision = null, bool? SupportsTools = null);

public enum ChatRole { System, User, Assistant, Tool }

/// <summary>A tool invocation requested by the model. ProviderMeta carries opaque provider data (e.g. Gemini thought signatures) that must be echoed back.</summary>
public sealed record ToolCall(string Id, string Name, string ArgumentsJson, string? ProviderMeta = null);

/// <summary>
/// One message. Assistant messages may carry ToolCalls; Tool messages answer one call (ToolCallId, ToolName).
/// </summary>
public sealed record ChatMessage(ChatRole Role, string Content, IReadOnlyList<ToolCall>? ToolCalls = null, string? ToolCallId = null, string? ToolName = null);

/// <summary>A function the model may call. Parameters is a JSON Schema object (keep to the common subset: type, properties, required, items, enum, description).</summary>
public sealed record ToolDefinition(string Name, string Description, System.Text.Json.JsonElement Parameters);

public sealed record ChatRequest(string Model, IReadOnlyList<ChatMessage> Messages, double? Temperature = null, int? MaxTokens = null, IReadOnlyList<ToolDefinition>? Tools = null);

public sealed record TokenUsage(int? InputTokens, int? OutputTokens);

/// <summary>One streamed piece of a reply. The last chunk has Done = true and carries usage and any complete tool calls.</summary>
public sealed record ChatChunk(string? TextDelta, bool Done, string? FinishReason = null, TokenUsage? Usage = null, IReadOnlyList<ToolCall>? ToolCalls = null)
{
    public static ChatChunk Delta(string text) => new(text, false);
    public static ChatChunk Final(string? finishReason, TokenUsage? usage, IReadOnlyList<ToolCall>? toolCalls = null) => new(null, true, finishReason, usage, toolCalls);
}

public static class ProviderCatalog
{
    public static IReadOnlyList<ProviderKindInfo> Kinds { get; } =
    [
        new(ProviderKind.Anthropic, "Anthropic Claude", "https://api.anthropic.com", true, "Messages API."),
        new(ProviderKind.OpenAI, "OpenAI", "https://api.openai.com/v1", true, "Chat Completions API."),
        new(ProviderKind.Gemini, "Google Gemini", "https://generativelanguage.googleapis.com/v1beta", true, "Gemini API (API key from Google AI Studio)."),
        new(ProviderKind.Ollama, "Ollama (local)", "http://127.0.0.1:11434/v1", false, "Runs models on this computer; works offline. Pull models with `ollama pull`."),
        new(ProviderKind.OpenRouter, "OpenRouter", "https://openrouter.ai/api/v1", true, "Many hosted models behind one key."),
        new(ProviderKind.OpenAICompatible, "OpenAI-compatible endpoint", "", false, "Any server that implements /chat/completions (vLLM, LM Studio, llama.cpp server, LiteLLM, …)."),
    ];

    public static ProviderKindInfo Get(ProviderKind kind) => Kinds.First(k => k.Kind == kind);
}

/// <summary>Raised for any provider failure. <see cref="Code"/> is stable and safe to show to clients.</summary>
public sealed class ProviderException(string code, string message, bool retryable = false, TimeSpan? retryAfter = null, Exception? inner = null)
    : Exception(message, inner)
{
    public string Code { get; } = code;
    public bool Retryable { get; } = retryable;
    public TimeSpan? RetryAfter { get; } = retryAfter;
}
