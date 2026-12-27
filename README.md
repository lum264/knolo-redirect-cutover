# A verified receipt and a broken redirect

A ferry operator is moving its booking pages. An agent has a current release note and a retired plan that points tickets at a different page. Which one did it retrieve? And will the proposed routing rules actually get passengers to the right place?

This offline [Knolo](https://github.com/HiveForensics-AI/knolo-core) example answers those questions separately. The query receipt records the lookup of `sailplan`. A tiny router then runs four acceptance checks against the requirements in the returned excerpt. A valid receipt accompanies both the broken and the corrected routing table.

## Reproduce locally

Use Node.js 20 or later. Installation needs npm registry access or a populated cache. The test only uses local files and a child process over stdio.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

The test builds the two notes in [smoke.mjs](smoke.mjs) with Knolo Box, exports only the skills image, checks both pins, mounts the export using a separate receiver configuration and queries it through MCP. It exports a caller-redacted receipt, verifies it and produces a citation. Temporary files are cleaned up. Use `npm test -- --keep` to retain the new image, policy and receipt in a fresh directory. Receipt IDs and bundle digests can change across runs.

| Requested path | Candidate result | Direct destination required |
| --- | --- | --- |
| `/wharf/tickets` | An earlier prefix sends it to `/tours` | `/passes` |
| `/wharf/cafe` | Visits `/menu` first | `/eat` |
| `/wharf/lift` | Rule missing | `/access` |
| `/wharf/map` | Pass | `/visit` |

Moving just the ticket exception above the prefix fixes only the first result. The test asserts that the other three stay unchanged, then checks the fully corrected map. It also rejects the archived note, a duplicate source and a malformed extra requirement.

## Verify the supplied example independently

The test also replays the archived receipt against a fresh build. To see the original output below, keep a build, then replace DIR with the printed directory name. Use the receipt at the repository root for this check.

```sh
npm test -- --keep
node node_modules/@knolo/cli/bin/knolo.mjs receipt verify cutover.receipt.json --pack DIR/skills.v5
node node_modules/@knolo/cli/bin/knolo.mjs receipt cite cutover.receipt.json --pack DIR/skills.v5
```

The `byteSha256` and `stateRoot` below pin the reproducible `skills.v5` image. Its generated policy allows the reader to query this pack. [The receipt](cutover.receipt.json) retains the synthetic query. Never include a private query in a shared receipt.

### Verification

```json
{
  "ok": true,
  "version": "knolo-receipt-bundle-v1",
  "type": "openclaw-knolo-query-v1",
  "receiptId": "qr_276585f6a9c3456f9d2300ef",
  "byteSha256": "b0e67ca48666e96adb6942e209e6ae6f2f2b5f88b1f6a836adb09c42626c2885",
  "stateRoot": "sha256-6c6d1a8b849e834c6b39eaf68d4bdea71fb0ca22302a3b2050ccd6f9f2d5c287",
  "principal": "box:reader",
  "redactedCaller": true,
  "integrity": "record-and-replay",
  "decision": "allow"
}
```

### Citation

```json
{
  "version": "knolo-verified-answer-v1",
  "bundleSha256": "sha256-eec49cb95bee5421057374985415df117b05b42c9fd61f09e7850c4292e08ac2",
  "pack": {
    "byteSha256": "b0e67ca48666e96adb6942e209e6ae6f2f2b5f88b1f6a836adb09c42626c2885",
    "stateRoot": "sha256-6c6d1a8b849e834c6b39eaf68d4bdea71fb0ca22302a3b2050ccd6f9f2d5c287"
  }
}
```

## Reuse and limits

Keep the approved paths independent of the proposed routing table. Change the notes and test fixtures together, review the exported image, then update the expected pin. This fixture uses case-sensitive paths, first-match rules, literal destinations and a trailing star for a prefix. It makes no HTTP requests and models no vendor-specific behavior. A live deployment still needs independent checks.

Created and tested with OpenAI Codex for the [Knolo challenge](https://github.com/HiveForensics-AI/knolo-core/issues/294), Lane 3. The routes and notes are synthetic. The results come from the real CLI. The original source, notes and generated pack are licensed under [Apache-2.0](LICENSE).
