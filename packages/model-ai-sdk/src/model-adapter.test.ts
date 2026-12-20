import type { ModelRequest } from "@clearideas/agent-runtime-core/ports";
import type { LanguageModel } from "ai";
import { describe, expect, it, vi } from "vitest";

import {
  type AiSdkCallOptions,
  AiSdkModelAdapter,
  type AiSdkStreamPart,
  createProviderRegistryModelResolver,
  parseModelKey,
} from "./model-adapter.js";

const fakeModel = { specificationVersion: "v3" } as unknown as LanguageModel;

function request(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return {
    model: "openai/gpt-test",
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: "Hello" }],
      },
    ],
    ...overrides,
  };
}

describe("AiSdkModelAdapter", () => {
  it("keeps remote tool artifacts as tagged URLs", async () => {
    let received: AiSdkCallOptions | undefined;
    const adapter = new AiSdkModelAdapter({
      resolveModel: () => fakeModel,
      generateText: async (options) => {
        received = options;
        return { text: "done", toolCalls: [] };
      },
    });
    await adapter.generate(
      request({
        messages: [
          {
            role: "tool",
            content: [
              {
                type: "tool-result",
                result: {
                  callId: "call-1",
                  name: "image",
                  artifacts: [
                    {
                      id: "remote",
                      name: "image.png",
                      mediaType: "image/png",
                      uri: "https://example.test/image.png",
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );
    expect(received?.messages).toEqual([
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call-1",
            toolName: "image",
            output: {
              type: "content",
              value: [
                {
                  type: "file",
                  mediaType: "image/png",
                  filename: "image.png",
                  data: {
                    type: "url",
                    url: new URL("https://example.test/image.png"),
                  },
                },
              ],
            },
          },
        ],
      },
    ]);
  });

  it.each(["setup", "stream"])(
    "propagates %s failures without SDK stderr logging",
    async (phase) => {
      const failure = new Error("provider unavailable");
      const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
      const model = {
        specificationVersion: "v3",
        provider: "test",
        modelId: "failure",
        supportedUrls: {},
        doStream: async () => {
          if (phase === "setup") throw failure;
          return {
            stream: new ReadableStream({
              start(controller) {
                controller.enqueue({ type: "error", error: failure });
                controller.close();
              },
            }),
          };
        },
      } as unknown as LanguageModel;
      try {
        const adapter = new AiSdkModelAdapter({ resolveModel: () => model });
        await expect(
          (async () => {
            for await (const _event of adapter.stream(request())) {
              /* consume */
            }
          })(),
        ).rejects.toBe(failure);
        expect(stderr).not.toHaveBeenCalled();
      } finally {
        stderr.mockRestore();
      }
    },
  );

  it("resolves provider/model keys through an open provider registry", () => {
    expect(parseModelKey("openai/gpt-test")).toEqual({
      provider: "openai",
      modelId: "gpt-test",
    });
    expect(parseModelKey("gpt-test", "local")).toEqual({
      provider: "local",
      modelId: "gpt-test",
    });
    const resolver = createProviderRegistryModelResolver({
      openai: (modelId) =>
        ({ ...fakeModel, modelId }) as unknown as LanguageModel,
    });
    expect(resolver("openai/gpt-test")).toMatchObject({ modelId: "gpt-test" });
    expect(() => resolver("anthropic/claude-test")).toThrow(
      "No AI SDK provider factory",
    );
  });

  it("maps neutral messages, tools, structured output, usage, and metadata", async () => {
    let received: AiSdkCallOptions | undefined;
    const generateText = vi.fn(async (options: AiSdkCallOptions) => {
      received = options;
      return {
        text: "",
        reasoningText: "checked the facts",
        toolCalls: [
          {
            toolCallId: "call_1",
            toolName: "lookup",
            input: { term: "Example Corp" },
          },
        ],
        finishReason: "tool-calls",
        totalUsage: {
          inputTokens: 10,
          inputTokenDetails: { cacheReadTokens: 4, cacheWriteTokens: 2 },
          outputTokens: 7,
          outputTokenDetails: { reasoningTokens: 3 },
          totalTokens: 17,
        },
        providerMetadata: { openai: { responseId: "response_1" } },
        output: { answer: 42 },
      };
    });
    const adapter = new AiSdkModelAdapter({
      resolveModel: (model) => {
        expect(model).toBe("openai/gpt-test");
        return fakeModel;
      },
      generateText,
      now: () => new Date("2026-07-22T12:00:00.000Z"),
      generateTranscriptId: () => "message_1",
    });

    const modelRequest = request({
      messages: [
        { role: "system", content: [{ type: "text", text: "Be concise." }] },
        {
          role: "user",
          content: [
            { type: "text", text: "Use this" },
            { type: "json", value: { id: 1 } },
          ],
        },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              call: {
                id: "prior_call",
                name: "lookup",
                input: { term: "prior" },
              },
            },
          ],
        },
        {
          role: "tool",
          content: [
            {
              type: "tool-result",
              result: {
                callId: "prior_call",
                name: "lookup",
                output: { found: true },
              },
            },
          ],
        },
      ],
      tools: [
        {
          name: "lookup",
          description: "Look something up.",
          inputSchema: {
            type: "object",
            properties: { term: { type: "string" } },
            required: ["term"],
          },
        },
      ],
      outputSchema: {
        type: "object",
        properties: { answer: { type: "number" } },
        required: ["answer"],
      },
      providerOptions: { openai: { reasoningEffort: "low" } },
    });
    Object.assign(modelRequest, { maxOutputTokens: 256 });
    const result = await adapter.generate(modelRequest);

    expect(generateText).toHaveBeenCalledOnce();
    expect(received?.model).toBe(fakeModel);
    expect(received?.system).toBe("Be concise.");
    expect(received?.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Use this" },
          { type: "text", text: '{"id":1}' },
        ],
      },
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "prior_call",
            toolName: "lookup",
            input: { term: "prior" },
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "prior_call",
            toolName: "lookup",
            output: { type: "json", value: { found: true } },
          },
        ],
      },
    ]);
    expect(received?.tools).toHaveProperty("lookup");
    expect(received?.output).toBeDefined();
    expect(received?.providerOptions).toEqual({
      openai: { reasoningEffort: "low" },
    });
    expect(received?.maxOutputTokens).toBe(256);
    // A tool-call turn is not the final answer: its structured output is not
    // read (the real AI SDK throws when it is), and the turn's text is kept.
    expect(result).toEqual({
      output: "",
      transcript: [
        {
          id: "message_1",
          type: "message",
          role: "assistant",
          content: [
            { type: "reasoning", text: "checked the facts" },
            {
              type: "tool-call",
              call: {
                id: "call_1",
                name: "lookup",
                input: { term: "Example Corp" },
              },
            },
          ],
          createdAt: "2026-07-22T12:00:00.000Z",
          model: "openai/gpt-test",
          usage: {
            inputTokens: 10,
            outputTokens: 7,
            reasoningTokens: 3,
            cachedInputTokens: 4,
            cacheWriteTokens: 2,
            totalTokens: 17,
          },
        },
      ],
      toolCalls: [
        {
          id: "call_1",
          name: "lookup",
          input: { term: "Example Corp" },
        },
      ],
      finishReason: "tool-calls",
      providerMetadata: { openai: { responseId: "response_1" } },
    });
  });

  it("forwards rich history media and provider options and captures replayable response messages", async () => {
    let received: AiSdkCallOptions | undefined;
    const adapter = new AiSdkModelAdapter({
      resolveModel: () => fakeModel,
      generateText: async (options) => {
        received = options;
        return {
          text: "",
          toolCalls: [
            {
              toolCallId: "new-call",
              toolName: "lookup",
              input: { id: 2 },
            },
          ],
          responseMessages: [
            {
              role: "assistant",
              content: [
                {
                  type: "reasoning",
                  text: "checking",
                  providerOptions: {
                    openai: { reasoningId: "reasoning-1" },
                  },
                },
                {
                  type: "tool-call",
                  toolCallId: "new-call",
                  toolName: "lookup",
                  input: { id: 2 },
                  providerExecuted: true,
                  providerOptions: { openai: { itemId: "item-1" } },
                },
              ],
              providerOptions: { openai: { messageId: "message-1" } },
            },
          ],
        };
      },
      now: () => new Date("2026-07-22T12:00:00.000Z"),
      generateTranscriptId: () => "response-message",
    });

    const result = await adapter.generate(
      request({
        messages: [
          {
            role: "system",
            content: [{ type: "text", text: "Use the history." }],
            providerOptions: { anthropic: { cacheControl: "ephemeral" } },
          },
          {
            role: "user",
            content: [
              {
                type: "image",
                data: "AQID",
                mediaType: "image/png",
                metadata: { alt: "diagram" },
                providerOptions: { openai: { imageDetail: "high" } },
              },
            ],
            metadata: { source: "import" },
          },
          {
            role: "assistant",
            content: [
              {
                type: "tool-call",
                call: {
                  id: "old-call",
                  name: "lookup",
                  input: { id: 1 },
                  providerExecuted: true,
                  metadata: { imported: true },
                },
                providerOptions: { openai: { itemId: "old-item" } },
              },
            ],
          },
          {
            role: "tool",
            content: [
              {
                type: "tool-result",
                result: {
                  callId: "old-call",
                  name: "lookup",
                  output: { found: true },
                  metadata: { latencyMs: 12 },
                  artifacts: [
                    {
                      id: "artifact-1",
                      name: "result.png",
                      mediaType: "image/png",
                      uri: "data:image/png;base64,AQID",
                    },
                  ],
                },
                providerOptions: { openai: { itemId: "result-item" } },
              },
            ],
          },
        ],
      }),
    );

    expect(received?.system).toEqual([
      {
        role: "system",
        content: "Use the history.",
        providerOptions: {
          anthropic: { cacheControl: "ephemeral" },
        },
      },
    ]);
    expect(received?.messages).toEqual([
      {
        role: "user",
        content: [
          {
            type: "image",
            image: "AQID",
            mediaType: "image/png",
            providerOptions: { openai: { imageDetail: "high" } },
          },
        ],
      },
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: "old-call",
            toolName: "lookup",
            input: { id: 1 },
            providerExecuted: true,
            providerOptions: { openai: { itemId: "old-item" } },
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "old-call",
            toolName: "lookup",
            output: {
              type: "content",
              value: [
                { type: "text", text: '{"found":true}' },
                {
                  type: "file",
                  data: { type: "data", data: "AQID" },
                  mediaType: "image/png",
                  filename: "result.png",
                },
              ],
            },
            providerOptions: { openai: { itemId: "result-item" } },
          },
        ],
      },
    ]);
    expect(result.transcript).toEqual([
      {
        id: "response-message",
        type: "message",
        role: "assistant",
        content: [
          {
            type: "reasoning",
            text: "checking",
            providerOptions: {
              openai: { reasoningId: "reasoning-1" },
            },
          },
          {
            type: "tool-call",
            call: {
              id: "new-call",
              name: "lookup",
              input: { id: 2 },
              providerExecuted: true,
            },
            providerOptions: { openai: { itemId: "item-1" } },
          },
        ],
        createdAt: "2026-07-22T12:00:00.000Z",
        model: "openai/gpt-test",
        providerOptions: { openai: { messageId: "message-1" } },
      },
    ]);
  });

  it("omits Anthropic message-start metadata from generated replay content without losing usage", async () => {
    const adapter = new AiSdkModelAdapter({
      resolveModel: () => fakeModel,
      generateText: async () => ({
        text: "",
        toolCalls: [],
        totalUsage: { inputTokens: 7, outputTokens: 1, totalTokens: 8 },
        responseMessages: [
          {
            role: "assistant",
            content: [
              {
                type: "custom",
                kind: "anthropic.message_start",
                providerOptions: { anthropic: { id: "msg_1" } },
              },
            ],
          },
        ],
      }),
    });

    const result = await adapter.generate(request());
    expect(result.output).toBe("");
    expect(result.transcript).toEqual([
      expect.objectContaining({
        role: "assistant",
        content: [],
        usage: { inputTokens: 7, outputTokens: 1, totalTokens: 8 },
      }),
    ]);
  });

  it("completes a stream whose replay history includes Anthropic message-start metadata", async () => {
    async function* parts(): AsyncIterable<AiSdkStreamPart> {
      yield { type: "custom", kind: "anthropic.message_start" };
      yield { type: "text-delta", text: "Hello" };
      yield {
        type: "finish",
        finishReason: "stop",
        totalUsage: { inputTokens: 7, outputTokens: 1, totalTokens: 8 },
      };
    }
    const adapter = new AiSdkModelAdapter({
      resolveModel: () => fakeModel,
      streamText: () => ({
        fullStream: parts(),
        responseMessages: Promise.resolve([
          {
            role: "assistant" as const,
            content: [
              {
                type: "custom" as const,
                kind: "anthropic.message_start" as const,
                providerOptions: { anthropic: { id: "msg_1" } },
              },
              {
                type: "text" as const,
                text: "Hello",
                providerOptions: { anthropic: { cacheControl: "ephemeral" } },
              },
            ],
          },
        ]),
      }),
    });

    const events = [];
    for await (const event of adapter.stream(request())) events.push(event);
    expect(events).toEqual([
      { type: "text-delta", delta: "Hello" },
      {
        type: "completed",
        result: expect.objectContaining({
          output: "Hello",
          transcript: [
            expect.objectContaining({
              content: [
                {
                  type: "text",
                  text: "Hello",
                  providerOptions: { anthropic: { cacheControl: "ephemeral" } },
                },
              ],
              usage: { inputTokens: 7, outputTokens: 1, totalTokens: 8 },
            }),
          ],
        }),
      },
    ]);
  });

  it.each([
    { type: "custom", kind: "anthropic.fallback" },
    { type: "custom", kind: "anthropic.container_upload" },
    { type: "custom", kind: "unknown.metadata" },
    { type: "unknown-part" },
  ])(
    "still rejects replay content with unsupported semantics: %j",
    async (part) => {
      const adapter = new AiSdkModelAdapter({
        resolveModel: () => fakeModel,
        generateText: async () => ({
          text: "Hello",
          toolCalls: [],
          responseMessages: [{ role: "assistant", content: [part as never] }],
        }),
      });
      await expect(adapter.generate(request())).rejects.toThrow(
        `AI SDK returned unsupported replay content: ${part.type}`,
      );
    },
  );

  it("emits transient deltas and one completed neutral result in stream order", async () => {
    async function* parts(): AsyncIterable<AiSdkStreamPart> {
      yield { type: "text-start", id: "text_1" };
      yield { type: "reasoning-delta", text: "Think " };
      yield { type: "text-delta", text: "Hello" };
      yield {
        type: "tool-call",
        toolCallId: "call_1",
        toolName: "lookup",
        input: { id: 7 },
      };
      yield { type: "text-delta", text: " world" };
      yield {
        type: "finish-step",
        finishReason: "stop",
        providerMetadata: { test: { requestId: "req_1" } },
      };
      yield {
        type: "finish",
        finishReason: "stop",
        totalUsage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 },
      };
    }

    const adapter = new AiSdkModelAdapter({
      resolveModel: () => fakeModel,
      streamText: () => ({ fullStream: parts() }),
      now: () => new Date("2026-07-22T13:00:00.000Z"),
      generateTranscriptId: () => "message_stream",
    });

    const events = [];
    for await (const event of adapter.stream(request())) events.push(event);

    expect(events).toEqual([
      { type: "reasoning-delta", delta: "Think " },
      { type: "text-delta", delta: "Hello" },
      {
        type: "tool-call",
        call: { id: "call_1", name: "lookup", input: { id: 7 } },
      },
      { type: "text-delta", delta: " world" },
      {
        type: "completed",
        result: {
          output: "Hello world",
          transcript: [
            {
              id: "message_stream",
              type: "message",
              role: "assistant",
              content: [
                { type: "reasoning", text: "Think " },
                { type: "text", text: "Hello world" },
                {
                  type: "tool-call",
                  call: { id: "call_1", name: "lookup", input: { id: 7 } },
                },
              ],
              createdAt: "2026-07-22T13:00:00.000Z",
              model: "openai/gpt-test",
              usage: { inputTokens: 5, outputTokens: 2, totalTokens: 7 },
            },
          ],
          toolCalls: [{ id: "call_1", name: "lookup", input: { id: 7 } }],
          finishReason: "stop",
          providerMetadata: { test: { requestId: "req_1" } },
        },
      },
    ]);
  });

  it("awaits structured stream output before completing", async () => {
    async function* parts(): AsyncIterable<AiSdkStreamPart> {
      yield { type: "text-delta", text: '{"answer":42}' };
      yield { type: "finish", finishReason: "stop" };
    }
    const adapter = new AiSdkModelAdapter({
      resolveModel: () => fakeModel,
      streamText: () => ({
        fullStream: parts(),
        output: Promise.resolve({ answer: 42 }),
      }),
      generateTranscriptId: () => "message_structured",
    });

    const events = [];
    for await (const event of adapter.stream(
      request({
        outputSchema: { type: "object" },
      }),
    ))
      events.push(event);

    expect(events.at(-1)).toMatchObject({
      type: "completed",
      result: { output: { answer: 42 } },
    });
  });

  it("surfaces SDK stream errors and aborts without a completed event", async () => {
    async function* errorParts(): AsyncIterable<AiSdkStreamPart> {
      yield { type: "text-delta", text: "partial" };
      yield { type: "error", error: "provider unavailable" };
    }
    const adapter = new AiSdkModelAdapter({
      resolveModel: () => fakeModel,
      streamText: () => ({ fullStream: errorParts() }),
    });

    const consume = async () => {
      for await (const _event of adapter.stream(request())) {
        // Consume until the adapter surfaces the provider error.
      }
    };
    await expect(consume()).rejects.toThrow("provider unavailable");

    async function* abortedParts(): AsyncIterable<AiSdkStreamPart> {
      yield { type: "abort", reason: "caller cancelled" };
    }
    const aborted = new AiSdkModelAdapter({
      resolveModel: () => fakeModel,
      streamText: () => ({ fullStream: abortedParts() }),
    });
    const consumeAbort = async () => {
      for await (const _event of aborted.stream(request())) {
        // Consume until abort.
      }
    };
    await expect(consumeAbort()).rejects.toThrow(
      "Model stream aborted: caller cancelled",
    );
  });
});
it("drops raw warning messages and unknown feature names", async () => {
  const adapter = new AiSdkModelAdapter({
    resolveModel: () => fakeModel,
    generateText: async (options) => {
      options.onWarning?.({
        warnings: [
          { type: "unsupported", feature: "temperature" },
          { type: "other", feature: "secret-value" },
        ],
      });
      return { text: "ok", toolCalls: [] };
    },
  });
  expect((await adapter.generate(request())).warnings).toEqual([
    { code: "UNSUPPORTED_SETTING", feature: "temperature" },
    { code: "PROVIDER_WARNING" },
  ]);
});
