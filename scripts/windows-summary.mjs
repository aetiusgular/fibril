// Reads the logs of the Windows check and lists what broke, the part with the most faults first.
import { existsSync, readFileSync } from "node:fs";

const FAULTS = {
  types: /^(\S+\(\d+,\d+\)): error (TS\d+: .*)$/gm,
  units: /^ FAIL +(.+)$/gm,
  host: /^ FAIL +(.+)$/gm,
  clippy: /^error(?:\[E\d+\])?: (?!could not compile|aborting)(.+)$/gm,
  rust: /^(?:test (\S+) \.\.\. FAILED|error(?:\[E\d+\])?: (?!could not compile|test failed|aborting|\d+ target)(.+))$/gm,
  build: /^error(?:\[E\d+\])?: (?!could not compile|aborting)(.+)$/gm,
};

export function faultsIn(part, log) {
  const plain = log.replace(/\u001b\[[0-9;]*m/g, "").replace(/\r/g, "");
  const found = [...plain.matchAll(FAULTS[part])].map((match) => match.slice(1).filter(Boolean).join(" ").trim());
  return [...new Set(found)];
}

export function summary(parts, read) {
  const rows = parts
    .map(([part, outcome]) => ({ part, outcome, faults: faultsIn(part, read(part)) }))
    .sort((a, b) => b.faults.length - a.faults.length);
  const lines = ["## Fibril on Windows", "", "| Part | Result | Faults |", "|---|---|---|"];
  for (const { part, outcome, faults } of rows) lines.push(`| ${part} | ${outcome || "not run"} | ${faults.length} |`);
  for (const { part, faults } of rows) {
    if (!faults.length) continue;
    lines.push("", `### ${part}`, "", ...faults.slice(0, 100).map((fault) => `- \`${fault.replace(/`/g, "'")}\``));
    if (faults.length > 100) lines.push(`- and ${faults.length - 100} more, in the logs`);
  }
  return lines.join("\n");
}

if (process.env.PARTS) {
  const parts = process.env.PARTS.trim().split(/\s+/).map((entry) => entry.split("="));
  const read = (part) => (existsSync(`windows-logs/${part}.log`) ? readFileSync(`windows-logs/${part}.log`, "utf8") : "");
  console.log(summary(parts, read));
}
