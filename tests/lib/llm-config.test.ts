import { describe, it, expect, afterEach, vi } from "vitest";
import { parseLLMUrl } from "@/config/ai";

const KEY = "sk-s3cr3t";

afterEach(() => {
  delete process.env.LIZARD_LLM_URL;
});

function parse(raw: string) {
  return parseLLMUrl(new URL(raw));
}

describe("parseLLMUrl official hosts", () => {
  it("detects the provider from the host and strips credentials and options from the endpoint", () => {
    expect(parse(`https://:${KEY}@api.anthropic.com/v1?model=claude-sonnet-5`)).toEqual({
      provider: "anthropic",
      api: undefined,
      model: "claude-sonnet-5",
      apiKey: KEY,
      baseURL: "https://api.anthropic.com/v1",
    });
  });

  it("detects openai, google and deepseek", () => {
    expect(parse(`https://:${KEY}@api.openai.com/v1?model=gpt-5`)).toMatchObject({ provider: "openai", api: "responses" });
    expect(parse(`https://:${KEY}@generativelanguage.googleapis.com/v1beta?model=gemini-2.5-pro`)).toMatchObject({ provider: "google" });
    expect(parse(`https://:${KEY}@api.deepseek.com?model=deepseek-chat`)).toMatchObject({ provider: "deepseek" });
  });

  it("accepts api=chat for openai", () => {
    expect(parse(`https://:${KEY}@api.openai.com/v1?api=chat&model=gpt-5`)).toMatchObject({ provider: "openai", api: "chat" });
  });

  it("lets an explicit provider override the detected one", () => {
    expect(parse(`https://:${KEY}@api.deepseek.com/anthropic?provider=anthropic&model=deepseek-chat`)).toMatchObject({
      provider: "anthropic",
      baseURL: "https://api.deepseek.com/anthropic",
    });
  });

  it("never fills in a model or a path", () => {
    expect(() => parse(`https://:${KEY}@api.anthropic.com/v1`)).toThrow(/needs \?model=/);
    expect(parse(`https://:${KEY}@api.openai.com?model=gpt-5`).baseURL).toBe("https://api.openai.com/");
  });
});

describe("parseLLMUrl other hosts", () => {
  it("uses the endpoint as written and keeps model names unencoded", () => {
    expect(parse(`http://:${KEY}@localhost:11434/v1?provider=openai&api=chat&model=llama3.1:8b`)).toEqual({
      provider: "openai",
      api: "chat",
      model: "llama3.1:8b",
      apiKey: KEY,
      baseURL: "http://localhost:11434/v1",
    });
    expect(parse(`https://:${KEY}@ai.corp.net/v1/?provider=openai&model=x#frag`).baseURL).toBe("https://ai.corp.net/v1/");
    expect(parse(`https://:${KEY}@ai.corp.net/v1?provider=anthropic&model=anthropic/claude-sonnet-5`)).toMatchObject({
      provider: "anthropic",
      model: "anthropic/claude-sonnet-5",
    });
  });

  it("requires a provider and never detects one from a lookalike host", () => {
    expect(() => parse(`https://:${KEY}@openai.corp.net/v1?model=x`)).toThrow(/can't tell which provider openai\.corp\.net is/);
    expect(() => parse(`https://:${KEY}@api.openai.com.evil.io/v1?model=x`)).toThrow(/can't tell/);
  });

  it("requires a model", () => {
    expect(() => parse(`https://:${KEY}@ai.corp.net/v1?provider=openai`)).toThrow(/needs \?model=/);
  });
});

describe("parseLLMUrl validation", () => {
  it("rejects an unknown provider or api", () => {
    expect(() => parse(`https://:${KEY}@ai.corp.net/v1?provider=mistral&model=x`)).toThrow(/provider= must be one of/);
    expect(() => parse(`https://:${KEY}@api.openai.com/v1?api=messages&model=x`)).toThrow(/api= must be one of responses, chat/);
  });

  it("only accepts api for provider openai", () => {
    expect(() => parse(`https://:${KEY}@api.anthropic.com/v1?api=chat&model=x`)).toThrow(/only applies to provider openai/);
    expect(() => parse(`https://:${KEY}@api.deepseek.com?api=chat&model=x`)).toThrow(/only applies to provider openai/);
  });

  it("rejects unknown options and values that aren't written exactly as documented", () => {
    expect(() => parse(`https://:${KEY}@api.openai.com/v1?modle=gpt-5`)).toThrow(/unknown option\(s\) modle/);
    expect(() => parse(`https://:${KEY}@ai.corp.net/v1?provider=OpenAI&model=x`)).toThrow(/provider= must be one of/);
    expect(() => parse(`https://:${KEY}@api.openai.com/v1?api=Chat&model=x`)).toThrow(/api= must be one of/);
  });

  it("decodes the key and allows none", () => {
    expect(parse("https://:s3cr%40t@api.anthropic.com/v1?model=m").apiKey).toBe("s3cr@t");
    expect(parse("http://localhost:11434/v1?provider=openai&api=chat&model=llama3.1:8b")).toMatchObject({
      apiKey: "",
      baseURL: "http://localhost:11434/v1",
    });
  });

  it("never echoes the key in errors", () => {
    for (const raw of [
      `https://:${KEY}@ai.corp.net?model=m`,
      `https://:${KEY}@api.openai.com`,
      `https://:${KEY}@api.openai.com?api=soap&model=m`,
    ]) {
      expect(() => parse(raw)).toThrow();
      expect(() => parse(raw)).not.toThrow(new RegExp(KEY));
    }
  });
});

describe("llmSettings", () => {
  it("is null while LIZARD_LLM_URL is unset", async () => {
    vi.resetModules();
    const { llmSettings } = await import("@/config/ai");
    expect(llmSettings).toBeNull();
  });

  it("resolves LIZARD_LLM_URL when the module loads", async () => {
    process.env.LIZARD_LLM_URL = `https://:${KEY}@api.deepseek.com?model=deepseek-chat`;
    vi.resetModules();
    const { llmSettings } = await import("@/config/ai");
    expect(llmSettings).toMatchObject({ provider: "deepseek", apiKey: KEY });
  });

  it("fails to load on an invalid LIZARD_LLM_URL", async () => {
    process.env.LIZARD_LLM_URL = "https://ai.corp.net/v1?model=x";
    vi.resetModules();
    await expect(import("@/config/ai")).rejects.toThrow(/can't tell which provider/);
  });
});
