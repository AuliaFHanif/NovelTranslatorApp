const OpenAI = require("openai");
const { normalizeBaseUrl } = require("../utils/normalizeBaseUrl");

class LLMClient {
  constructor() {
    this.client = new OpenAI({
      baseURL: normalizeBaseUrl(process.env.OLLAMA_URL || process.env.LM_STUDIO_URL),
      apiKey: process.env.OLLAMA_API_KEY || process.env.LM_STUDIO_API_KEY || "ollama",
      timeout: parseInt(process.env.LLM_TIMEOUT) || 900000, // 15 min default
    });
  }

  /**
   * Standard non-streaming chat completion
   *
   * options.disableThinking — ask the server to skip the model's reasoning phase
   * for this call only (llama.cpp/vLLM: `chat_template_kwargs.enable_thinking=false`).
   * Use it for mechanical, structured work (scene splitting, glossary extraction)
   * where reasoning only adds latency and can consume the entire token budget,
   * returning EMPTY content with finish_reason=length — which surfaces to callers
   * as "Invalid JSON response from LLM".
   * Keep thinking ON where it improves output quality (tone/narrative analysis,
   * translation).
   */
  async chatCompletion(payload, options = {}) {
    try {
      const body = { ...payload, stream: false };
      if (options.disableThinking) {
        body.chat_template_kwargs = {
          ...(body.chat_template_kwargs || {}),
          enable_thinking: false,
        };
      }
      const response = await this.client.chat.completions.create(body);
      return response.choices[0].message.content;
    } catch (error) {
      this._handleError(error);
    }
  }

  /**
   * Streaming chat completion
   */
  async streamChatCompletion(payload, options = {}) {
    try {
      return await this.client.chat.completions.create(
        {
          ...payload,
          stream: true,
        },
        options, // e.g. { signal } to abort on client disconnect
      );
    } catch (error) {
      this._handleError(error);
    }
  }

  _handleError(error) {
    if (error.code === "ECONNREFUSED") {
      throw new Error("Ollama / LM Studio service unavailable. Please check if it is running on the configured port.");
    }
    if (error.code === "ECONNABORTED" || error.name === "TimeoutError") {
      throw new Error("Ollama / LM Studio request timed out.");
    }
    throw error;
  }
}

module.exports = new LLMClient();
