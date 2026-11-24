import { describe, it, expect, afterEach } from "vitest";
import { env } from "@/config/env";

const NAME = "LIZARD_TEST_ENV_NUMBER";

afterEach(() => {
  delete process.env[NAME];
});

describe("env.int", () => {
  it("returns the fallback when unset and the value when in range", () => {
    expect(env.int(NAME, 15_000, { min: 1_000, max: 30_000 })).toBe(15_000);
    process.env[NAME] = "20000";
    expect(env.int(NAME, 15_000, { min: 1_000, max: 30_000 })).toBe(20_000);
  });

  it("throws when the value is outside its bounds", () => {
    process.env[NAME] = "60000";
    expect(() => env.int(NAME, 15_000, { min: 1_000, max: 30_000 })).toThrow(`${NAME} must be between 1000 and 30000 (got 60000)`);
    process.env[NAME] = "-1";
    expect(() => env.int(NAME, 10)).toThrow(`${NAME} must be at least 0 (got -1)`);
  });

  it("throws when the value is not a whole number", () => {
    process.env[NAME] = "12abc";
    expect(() => env.int(NAME, 10)).toThrow(`${NAME} must be a whole number (got "12abc")`);
    process.env[NAME] = "1.5";
    expect(() => env.int(NAME, 10)).toThrow(`${NAME} must be a whole number (got "1.5")`);
  });
});

describe("env.number", () => {
  it("throws when the value is outside its bounds or not a number", () => {
    process.env[NAME] = "1.5";
    expect(() => env.number(NAME, 0.3, { min: 0, max: 1 })).toThrow(`${NAME} must be between 0 and 1 (got 1.5)`);
    process.env[NAME] = "warm";
    expect(() => env.number(NAME, 0.3, { min: 0, max: 1 })).toThrow(`${NAME} must be a number (got "warm")`);
    process.env[NAME] = "0.7";
    expect(env.number(NAME, 0.3, { min: 0, max: 1 })).toBe(0.7);
  });
});
