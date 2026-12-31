// Copied from T3 Code 0.1.18, the tests of what is copied here (MIT, see NOTICE).
import { describe, expect, it } from "vitest";
import { detectPastedSecret, detectPastedSecrets } from "./pastedSecret";

describe("detectPastedSecret", () => {
  const hex = (length: number) => "0123456789abcdef".repeat(8).slice(0, length);
  const base62 = (length: number) => "aB3dEF5gH7jK9mN1pQ2rS4tU6vW8xY0zA".repeat(8).slice(0, length);
  const aiza = `AIza${base62(35)}`;

  it("names a known key shape", () => {
    const key = `sk-or-v1-${hex(64)}`;
    expect(detectPastedSecret(`${key}\n`)).toEqual({
      value: key,
      name: "OPENROUTER_API_KEY",
    });
    expect(detectPastedSecret(`ghp_${base62(36)}`)?.name).toBe("GITHUB_TOKEN");
    expect(detectPastedSecret(`sk-ant-api03-${base62(93)}AA`)?.name).toBe("ANTHROPIC_API_KEY");
    expect(detectPastedSecret(`sk-proj-${base62(74)}T3BlbkFJ${base62(74)}`)?.name).toBe(
      "OPENAI_API_KEY",
    );
    expect(detectPastedSecret(`hf_${"aBCdefGH".repeat(5).slice(0, 34)}`)?.name).toBe("HF_TOKEN");
    expect(detectPastedSecret(aiza)?.name).toBe("GOOGLE_API_KEY");
  });

  it("keeps the name of a single NAME=value line", () => {
    const key = `gsk_${base62(52)}`;
    expect(detectPastedSecret(`MY_GROQ="${key}"`)).toMatchObject({ value: key, name: "MY_GROQ" });
    expect(detectPastedSecret(`GOOGLE_API_KEY=${aiza}`)?.name).toBe("GOOGLE_API_KEY");
  });

  it("keeps duplicate keys in order and removes only detected lines from a mixed paste", () => {
    const key = `ghp_${base62(36)}`;
    const assignment = `export GITHUB_TOKEN = "${key}" # primary`;
    const second = `ghp_9${base62(35)}`;
    const publicLine = `VITE_KEY=${aiza}`;
    expect(
      detectPastedSecrets(`# config\r\n${assignment}\r\n${publicLine}\r\n${second}\r\nPORT=3000`),
    ).toEqual({
      secrets: [
        { name: "GITHUB_TOKEN", value: key, text: assignment },
        { name: "GITHUB_TOKEN", value: second, text: second },
      ],
      text: `# config\r\n${publicLine}\r\nPORT=3000`,
    });
  });

  it("leaves a NAME=value line alone when a build tool publishes that name", () => {
    for (const name of [
      "NEXT_PUBLIC_FIREBASE_API_KEY",
      "VITE_GOOGLE_MAPS_KEY",
      "EXPO_PUBLIC_KEY",
    ]) {
      expect(detectPastedSecret(`${name}=${aiza}`), name).toBeNull();
    }
  });

  it("leaves prose, hashes, ids, links, code and unknown shapes alone", () => {
    for (const text of [
      "a7f3c9e1b2d4f6a8c0e2b4d6f8a0c2e4b6d8f0a2",
      "3f2b8c1e-9d4a-4b7e-8f6c-2a1d0e9b7c5f",
      "https://openrouter.ai/keys",
      "Here is my key: sk-or-v1-" + hex(64),
      `sk-or-v1-${hex(64)} sk-or-v1-${hex(64)}`,
      "const key = process.env.OPENROUTER_API_KEY;",
      "sk-proj-this-is-the-name-of-a-very-long-project-slug",
      "sk-proj-My-Project-2024-backend-service-deployment-config",
      `sk-ant-api03-${"My-Readable-Project-Name-2024-".repeat(4).slice(0, 93)}AA`,
      "sk_test_RunIntegrationSuiteV2Final",
      "hf_DownloadPretrainedWeightsV2Local12",
      `ghp_${"a".repeat(36)}`,
      `API_KEY=${hex(40)}`,
      base62(48),
    ]) {
      expect(detectPastedSecret(text), text).toBeNull();
    }
  });
});
