import { expect, it } from "vitest";
import { connectionWords } from "./connectionWords";

// The texts are what Node 24 and undici 8 give, with what Pi puts before them.
it.each([
  ["Connection error.: connect ECONNREFUSED 127.0.0.1:8899", "Nothing answers at 127.0.0.1:8899."],
  ["connect ECONNREFUSED ::1:11434", "Nothing answers at ::1:11434."],
  ["fetch failed: connect ETIMEDOUT 10.0.0.7:8080", "10.0.0.7:8080 could not be reached."],
  ["connect EHOSTUNREACH 10.0.0.7:8080 - Local (10.0.0.2:53422)", "10.0.0.7:8080 could not be reached."],
  ["Connect Timeout Error (attempted address: tower.local:8080, timeout: 10000ms)", "tower.local:8080 could not be reached."],
  ["Connect Timeout Error (attempted addresses: 10.0.0.7:8080, 10.0.0.8:8080, timeout: 10000ms)", "10.0.0.7:8080 could not be reached."],
  ["Connection error.: getaddrinfo ENOTFOUND tower.local", "The name tower.local was not found."],
  ["getaddrinfo EAI_AGAIN api.example.com", "The name api.example.com was not found."],
])("%s", (text, words) => {
  expect(connectionWords(text)).toBe(words);
});

it("leaves every other text alone", () => {
  expect(connectionWords("529 overloaded")).toBeUndefined();
  expect(connectionWords("The word ECONNREFUSED on its own")).toBeUndefined();
  expect(connectionWords("The test failed: expected connect ECONNREFUSED")).toBeUndefined();
  expect(connectionWords("")).toBeUndefined();
});
