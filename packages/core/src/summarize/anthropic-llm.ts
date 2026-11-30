import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { guardRequest, LlmApiError, type LlmClient, type LlmRequest, type LlmResponse } from './llm.js';
import type { Effort } from './settings.js';

/** The slice of the SDK this client uses; tests stand it in for the network. */
export interface MessagesApi {
  create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>;
}

export class MissingApiKeyError extends Error {}

/** An SDK error in plain words; anything else is passed on as it was. The key is never part of the message. */
function apiError(err: unknown): unknown {
  if (!(err instanceof Anthropic.APIError)) return err;
  if (err.status === 401) return new LlmApiError('Anthropic refused the API key in ANTHROPIC_API_KEY. It may have been revoked, deleted or mistyped: make a new key, put it in place and restart.');
  if (err.status === undefined) return new LlmApiError(`Could not reach the Anthropic API: ${err.message}`);
  const said = (err.error as { error?: { message?: string } } | undefined)?.error?.message ?? err.message;
  return new LlmApiError(`The Anthropic API returned an error (${err.status}): ${said}`);
}

/** The real model. Only redacted, condensed text reaches it (guardRequest), using the developer's own key. */
export class AnthropicLlmClient implements LlmClient {
  readonly #messages: MessagesApi;

  constructor(
    readonly model: string,
    readonly effort: Effort,
    messages: MessagesApi,
  ) {
    this.#messages = messages;
  }

  /** Reads ANTHROPIC_API_KEY from the environment; the key is never stored where it can be printed. */
  static fromEnv(env: Record<string, string | undefined>, model: string, effort: Effort): AnthropicLlmClient {
    const apiKey = env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new MissingApiKeyError('ANTHROPIC_API_KEY is not set. Export your Anthropic API key in your shell (export ANTHROPIC_API_KEY=...) and run again.');
    }
    return new AnthropicLlmClient(model, effort, new Anthropic({ apiKey }).messages);
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    guardRequest(request);
    // Haiku 5.5 and newer reject temperature/top_p/top_k and assistant prefill; JSON comes from structured outputs.
    const response = await this.#messages
      .create({
        model: this.model,
        max_tokens: request.maxTokens,
        system: request.system,
        messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
        output_config: { effort: this.effort, format: zodOutputFormat(request.schema) },
      })
      .catch((err: unknown) => {
        throw apiError(err);
      });
    const text = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    return {
      text,
      usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens },
      stopReason: response.stop_reason,
    };
  }
}
