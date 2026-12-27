// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const root = fileURLToPath(new URL("./node_modules/@knolo/", import.meta.url));
const box = join(root, "box/bin/knolo-box.mjs");
const cli = join(root, "cli/bin/knolo.mjs");
const mcp = join(root, "mcp/bin/knolo-mcp.mjs");
const notes = {
  sailplan: [
    "Harbor migration release gate. Look up sailplan for the harbor routes approved for cutover.",
    "Each listed path needs one direct hop to the destination on its right. Match the entire path, including case. Use the first matching rule.",
    "EXPECT /wharf/tickets => /passes",
    "EXPECT /wharf/cafe => /eat",
    "EXPECT /wharf/lift => /access",
    "EXPECT /wharf/map => /visit",
    "A prefix catchall can hide the ticket exception. Keep exceptions above it. Reject chains even when they end at the right page.",
  ],
  archive: [
    "Retired dock migration. These routes applied to last season only. Do not use this note for current acceptance.",
    "Archive target for /wharf/tickets was /visitor-centre.",
    "When investigating old links, keep dated requirements separate from new observations.",
  ],
};
const pin = {
  byteSha256:
    "b0e67ca48666e96adb6942e209e6ae6f2f2b5f88b1f6a836adb09c42626c2885",
  stateRoot:
    "sha256-6c6d1a8b849e834c6b39eaf68d4bdea71fb0ca22302a3b2050ccd6f9f2d5c287",
};

// The miniature router has two match types: exact and trailing * prefix.
// A rule's destination is a literal path. Nothing is fetched or evaluated.
function gate(excerpt, rules) {
  assert.equal(
    excerpt.split("\n").filter((line) => /^EXPECT\b/.test(line)).length,
    4,
    "missing or malformed requirements",
  );
  const expected = [
    ...excerpt.matchAll(/^EXPECT (\/[a-z/]+) => (\/[a-z/]+)$/gm),
  ];
  assert.equal(expected.length, 4, "missing or malformed requirements");
  assert.equal(
    new Set(expected.map(([, src]) => src)).size,
    4,
    "duplicate source",
  );
  function lookup(path) {
    return rules.find(([key]) =>
      key.endsWith("*") ? path.startsWith(key.slice(0, -1)) : key === path,
    )?.[1];
  }
  return expected.map(([, src, dest]) => {
    const first = lookup(src);
    const status = !first
      ? "missing"
      : lookup(first)
        ? "extra hop"
        : first !== dest
          ? "wrong target"
          : "pass";
    return [src, status];
  });
}
function exercise(excerpt) {
  const candidate = [
    ["/wharf/cafe", "/menu"],
    ["/menu", "/eat"],
    ["/wharf/map", "/visit"],
    ["/wharf/t*", "/tours"],
    ["/wharf/tickets", "/passes"],
  ];
  const verdict = gate(excerpt, candidate);
  const reordered = [...candidate];
  const ticketRule = reordered.pop();
  reordered.unshift(ticketRule);
  const isolated = gate(excerpt, reordered);
  assert.deepEqual(isolated[0], ["/wharf/tickets", "pass"]);
  assert.deepEqual(isolated.slice(1), verdict.slice(1));
  assert.deepEqual(verdict, [
    ["/wharf/tickets", "wrong target"],
    ["/wharf/cafe", "extra hop"],
    ["/wharf/lift", "missing"],
    ["/wharf/map", "pass"],
  ]);
  const corrected = [
    ["/wharf/tickets", "/passes"],
    ["/wharf/t*", "/tours"],
    ["/wharf/cafe", "/eat"],
    ["/wharf/lift", "/access"],
    ["/wharf/map", "/visit"],
  ];
  assert.ok(gate(excerpt, corrected).every(([, result]) => result === "pass"));
  assert.throws(
    () => gate(notes.archive.join("\n"), corrected),
    /missing or malformed/,
  );
  assert.throws(
    () => gate(excerpt.replace("/wharf/map", "/wharf/lift"), corrected),
    /duplicate source/,
  );
  assert.throws(
    () => gate(excerpt + "\nEXPECT incomplete", corrected),
    /missing or malformed/,
  );
  console.log("Candidate", Object.fromEntries(verdict));
  console.log("Corrected map passed all four requirements.");
}

function run(home, bin, ...args) {
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  return execFileSync(process.execPath, [bin, ...args], {
    env,
    cwd: home,
    encoding: "utf8",
    timeout: 30000,
  });
}
function build(home, out) {
  const config = join(home, "box.config.json");
  for (const [name, lines] of Object.entries(notes)) {
    const dir = join(home, "skills", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), lines.join("\n") + "\n");
  }
  mkdirSync(join(home, "managed"));
  run(
    home,
    box,
    "init",
    "--config",
    config,
    "--skills",
    join(home, "skills"),
    "--managed-skills",
    join(home, "managed"),
    "--agent",
    "publisher",
  );
  run(home, box, "build", "--config", config);
  run(
    home,
    box,
    "export",
    "--config",
    config,
    "--out",
    out,
    "--license",
    "Apache-2.0",
  );
  copyFileSync(join(home, ".knolo/box/policy.json"), join(out, "policy.json"));
  return JSON.parse(readFileSync(join(home, ".knolo/box/pins.json"), "utf8"))
    .scopes.skills;
}
async function replay(home) {
  const { sha256, stateRoot } = build(
    join(home, "publisher"),
    join(home, "export"),
  );
  assert.deepEqual(
    { byteSha256: sha256, stateRoot },
    pin,
    "review the rebuilt image before updating the pin",
  );
  const pack = join(home, "export", "skills.v5");
  const policy = join(home, "export", "policy.json");
  const config = join(home, "receiver.json");
  const receipt = join(home, "cutover.receipt.json");
  mkdirSync(join(home, "audit"));
  const knolo = (...args) => run(home, cli, ...args);
  knolo("verify", pack);
  // Replay the shipped receipt against a fresh build before starting MCP.
  const reference = fileURLToPath(new URL("./cutover.receipt.json", import.meta.url));
  const checkReference = (action) =>
    JSON.parse(knolo("receipt", action, reference, "--pack", pack));
  const original = checkReference("verify");
  assert.equal(original.ok, true);
  assert.equal(original.integrity, "record-and-replay");
  assert.equal(original.redactedCaller, true);
  assert.equal(original.decision, "allow");
  const cite = checkReference("cite");
  assert.deepEqual(cite.pack, pin);
  console.log("Archived query replayed", original.receiptId);

  knolo(
    "mount",
    "add",
    "sha256:" + sha256,
    "--path",
    pack,
    "--policy",
    policy,
    "--config",
    config,
    "--id",
    "skills",
    "--agent",
    "reviewer",
    "--audit-dir",
    join(home, "audit"),
  );
  const client = new Client({ name: "redirect-cutover", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcp, "--config", config],
    cwd: home,
    env: { HOME: home, USERPROFILE: home },
  });
  try {
    await client.connect(transport);
    const response = await client.callTool({
      name: "knolo_search",
      arguments: { query: "sailplan", limit: 1 },
    });
    assert.ok(!response.isError);
    const { hits, receipts } = response.structuredContent;
    assert.equal(hits.length, 1);
    const hit = hits[0];
    assert.match(hit.excerpt, /^source: skills\/sailplan\/SKILL\.md\n/);
    assert.equal(hit.stateRoot, pin.stateRoot);
    assert.ok(hit.excerpt.endsWith(notes.sailplan.join("\n")));
    const { receiptId } = receipts[0];
    assert.equal(hit.receiptId, receiptId);
    knolo(
      "receipt",
      "export",
      receiptId,
      "--config",
      config,
      "--out",
      receipt,
      "--redact",
    );
    const check = (action) =>
      JSON.parse(knolo("receipt", action, receipt, "--pack", pack));
    const verified = check("verify");
    assert.equal(verified.ok, true);
    assert.equal(verified.receiptId, receiptId);
    assert.equal(verified.decision, "allow");
    assert.equal(verified.integrity, "record-and-replay");
    assert.equal(verified.redactedCaller, true);
    const citation = check("cite");
    assert.equal(citation.version, "knolo-verified-answer-v1");
    assert.deepEqual(citation.pack, pin);
    console.log(JSON.stringify({ verified, citation }, null, 2));
    exercise(hit.excerpt);
    if (process.argv.includes("--keep")) {
      const out = mkdtempSync(join(process.cwd(), "cutover-"));
      for (const path of [pack, policy, receipt])
        copyFileSync(path, join(out, basename(path)));
      console.log("Review files:", basename(out));
    }
  } finally {
    await client.close();
  }
}
const home = mkdtempSync(join(tmpdir(), "redirect-cutover-"));
try {
  await replay(home);
} finally {
  rmSync(home, { force: true, recursive: true });
}
