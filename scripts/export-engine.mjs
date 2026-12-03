#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const privateTests = new Set(["test/logic.private.test.mjs", "test/trial.test.mjs", "test/boxui.test.mjs"]);
const withheld = (file) =>
  /^data\/(?:days|sus|packs|trials)\//.test(file) ||
  (/^[^/]+\.md$/i.test(file) && file !== "README.md") ||
  privateTests.has(file) || file === "LICENSE" ||
  /(?:^|\/)(?:\.env(?:\..*)?|\.dev\.vars.*|\.npmrc|\.netrc|\.git-credentials|\.aws|\.codex|\.agents)(?:\/|$)/i.test(file) ||
  /\.(?:pem|key|p12|pfx)$/i.test(file);

const content = "\n\n## Content\n\nThe daily content is private. Run locally with `ZD_FIXTURE=1 npm run dev`, which uses `test/fixture-day*.json`.\n";
const licenseNotice = "\nLicense: MIT (code only; the daily content is not included).\n";
const license = `MIT License

Copyright (c) 2026 Jack Schliewe

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
const email = /[\w.!#$%&'*+/=?^`{|}~-]+@([\w-]+(?:\.[\w-]+)*\.(?:[a-z]{2,}|xn--[a-z0-9-]+))(?![\w-]|\.[\w-])/gi;
const paymentToken = /(?:whsec_|sk_live_|rk_live_)[A-Za-z0-9]{16,}/g;
const tailnet = /(?<![\d.])100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])/g;

function jsonFiles(dir, pattern, required = false) {
  try {
    return readdirSync(join(root, dir)).filter((name) => pattern.test(name));
  } catch (err) {
    if (err.code === "ENOENT" && !required) return [];
    throw err;
  }
}

function readJson(dir, name) {
  const path = join(root, dir, name);
  if (!isRegularFile(path)) throw new Error(`refused ${dir}/${name} (expected a regular file)`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`could not read scan input ${dir}/${name}`);
  }
}

function isRegularFile(path) {
  return lstatSync(path).isFile() && realpathSync(path) === path;
}

const allowedTestEmails = ["pw@github.com", "user@github.com", "alerts@realbank-login.com"];

function emailMatches(value) {
  return [...value.replace(/\bhttps?:\/\//gi, " ").matchAll(email)];
}

function configVars(bytes) {
  if (!bytes) return {};
  const json = bytes.toString("utf8")
    .replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (part) => part.startsWith('"') ? part : "")
    .replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, (part) => part === "," ? "" : part);
  try {
    return JSON.parse(json).vars ?? {};
  } catch {
    throw new Error("could not parse wrangler.jsonc vars for the public email allowlist");
  }
}

function allowedEmails(copies) {
  const sources = [...copies].filter(([file]) => file.startsWith("public/"))
    .map(([, bytes]) => bytes.toString("utf8"));
  sources.push(JSON.stringify(configVars(copies.get("wrangler.jsonc"))));
  return new Set([
    ...allowedTestEmails,
    ...sources.flatMap((source) => emailMatches(source).map(([address]) => address.toLowerCase())),
  ]);
}

function privateAnswers() {
  const today = new Date().toISOString().slice(0, 10);
  const days = "data/days";
  const dayFiles = jsonFiles(days, /^\d{4}-\d{2}-\d{2}\.json$/, true);
  if (!dayFiles.length) throw new Error("data/days has no files to use for the export scan");
  const dayBlurbs = dayFiles.map((name) => [
    name,
    readJson(days, name).prompts.flatMap((prompt) => prompt.answers.map((answer) => answer.blurb)).filter(Boolean),
  ]);
  const trials = "data/trials";
  const trial = jsonFiles(trials, /^[1-9]\d{0,3}\.json$/)
    .flatMap((name) => readJson(trials, name).objectives.flatMap((objective) => [
      ...(objective.answer ?? []),
      ...(objective.parts ?? []).flatMap((parts) => objective.choices
        ? parts.map((part) => objective.choices[part])
        : [...parts, parts.join(" ")]),
    ]));
  return {
    realBlurbs: new Set(dayBlurbs.flatMap(([, blurbs]) => blurbs)),
    futureBlurbs: [...new Set(dayBlurbs.filter(([name]) => name.slice(0, 10) > today)
      .flatMap(([, blurbs]) => blurbs.filter((blurb) => [...blurb].length >= 30)))],
    trial: [...new Set(trial.filter(Boolean))],
  };
}

function promptAnswerArrays(json, path = "$") {
  if (!json || typeof json !== "object") return [];
  const matches = [];
  if (Array.isArray(json.prompts)) {
    json.prompts.forEach((prompt, index) => {
      if (Array.isArray(prompt?.answers)) matches.push([`${path}.prompts[${index}].answers`, prompt.answers]);
    });
  }
  for (const [key, child] of Object.entries(json)) {
    matches.push(...promptAnswerArrays(child, `${path}[${JSON.stringify(key)}]`));
  }
  return matches;
}

function scanJson(file, value, realBlurbs) {
  if (!file.endsWith(".json")) return [];
  let json;
  try {
    json = JSON.parse(value);
  } catch {
    return [["invalid JSON", ["could not verify content structure"]]];
  }
  const arrays = promptAnswerArrays(json);
  if (!/^test\/fixture-day[^/]*\.json$/.test(file)) {
    return [["daily answer arrays in JSON", arrays.map(([path]) => path)]];
  }
  return [["fixture answer blurbs copied from a real day", arrays.flatMap(([, answers]) =>
    answers.map((answer) => answer?.blurb).filter((blurb) => realBlurbs.has(blurb)))]];
}

function scan(file, bytes, { futureBlurbs, realBlurbs, trial }, publicEmails) {
  const value = bytes.toString("utf8");
  const exactMatches = (strings) => strings.filter((string) => value.includes(string));
  const matches = [
    ...scanJson(file, value, realBlurbs),
    ["future daily answer blurbs", exactMatches(futureBlurbs)],
    ["Exploitle answer strings", exactMatches(trial)],
    ["live payment or webhook tokens", [...value.matchAll(paymentToken)].map(([token]) => token)],
    ["100.x tailnet addresses", [...value.matchAll(tailnet)]
      .filter(([, ...octets]) => octets.every((part) => Number(part) <= 255)).map(([address]) => address)],
    ["emails outside the public allowlist", emailMatches(value)
      .filter(([address, domain]) => !/^(?:example\.(?:com|org)|.+\.example)$/i.test(domain) &&
        !publicEmails.has(address.toLowerCase())).map(([address]) => address)],
  ];
  let clean = true;
  for (const [reason, values] of matches) {
    if (!values.length) continue;
    console.error(`Refused ${file} (${reason}): ${JSON.stringify([...new Set(values)])}`);
    clean = false;
  }
  return clean;
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function exportEngine() {
  if (process.argv.length !== 3) throw new Error("Usage: node scripts/export-engine.mjs <target-dir>");
  const target = resolve(process.argv[2]);
  try {
    if (!lstatSync(target).isDirectory() || readdirSync(target).length) throw new Error("target must be an empty directory");
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }

  const tracked = [...new Set(git(root, "ls-files", "-z").split("\0").filter(Boolean))];
  const files = tracked.filter((file) => !withheld(file));
  const answers = privateAnswers();
  const copies = new Map();
  let clean = true;
  for (const file of files) {
    const source = join(root, file);
    if (!isRegularFile(source)) {
      console.error(`Refused ${file} (expected a regular file)`);
      clean = false;
      continue;
    }
    const bytes = readFileSync(source);
    const output = file === "README.md" ? Buffer.from(bytes.toString("utf8").trimEnd() + content + licenseNotice) : bytes;
    copies.set(file, output);
  }
  const licenseBytes = Buffer.from(license);
  copies.set("LICENSE", licenseBytes);
  const publicEmails = allowedEmails(copies);
  for (const [file, bytes] of copies) {
    if (!scan(file, bytes, answers, publicEmails)) clean = false;
  }
  if (!clean) throw new Error("export scan failed; target was left untouched");

  mkdirSync(target, { recursive: true });
  for (const [file, bytes] of copies) {
    const dest = join(target, file);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes, { flag: "wx", mode: file === "LICENSE" ? 0o644 : lstatSync(join(root, file)).mode & 0o777 });
  }
  git(target, "init", "-b", "main");
  git(target, "add", "--force", "--", ...copies.keys());
  git(target, "-c", "user.name=Zero Daily", "-c", "user.email=engine", "commit", "-m", "Zero Daily engine");
  console.log(`Exported ${copies.size} files to ${target}; held back ${tracked.length - files.length}. Scan passed.`);
}

try {
  exportEngine();
} catch (err) {
  console.error(`export-engine: ${err.message}`);
  process.exitCode = 1;
}
