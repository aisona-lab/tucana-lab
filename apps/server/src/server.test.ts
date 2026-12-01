import * as Assert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { after, before, describe, it } from "node:test";
import {
  DECISION_TRACE_SCHEMA_VERSION,
  type DecisionTraceRecord,
  type PolicyCalibration,
} from "@tucana/jev-core";
import { appendDecisionTraceJsonl } from "@tucana/jev-core/jsonl";

import { createLabServer } from "./server.ts";
import { readFeedbackMap, readTraceFile, resolveFeedbackFilePath } from "./store.ts";

async function snapshotFileIntegrity(filePath: string): Promise<{ sha256: string; ino: number }> {
  const [content, stat] = await Promise.all([NodeFS.readFile(filePath), NodeFS.stat(filePath)]);
  const sha256 = NodeCrypto.createHash("sha256").update(content).digest("hex");
  return { sha256, ino: stat.ino };
}

describe("tucana-lab server", () => {
  let tmpDir = "";
  let traceFile = "";
  let exportFile = "";
  let policyFile = "";
  let csvFile = "";
  let baseUrl = "";
  let stopServer: (() => Promise<void>) | null = null;

  before(async () => {
    tmpDir = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "tucana-lab-test-"));
    traceFile = NodePath.join(tmpDir, "decision-trace.jsonl");
    exportFile = NodePath.join(tmpDir, "sft.jsonl");
    policyFile = NodePath.join(tmpDir, "policy-calibration.json");
    csvFile = NodePath.join(tmpDir, "external.csv");

    const sampleA: DecisionTraceRecord = {
      schema_version: DECISION_TRACE_SCHEMA_VERSION,
      trace_id: "trace-test-1",
      timestamp: "2026-12-01T08:00:00.000Z",
      source: "tucana-code",
      model: "system0-deterministic",
      model_mode: "local",
      latency_ms: 0.4,
      cost_usd: 0,
      primitive: "noul",
      schema_name: "bash_command_safety",
      input_state: { command: "git status" },
      prediction: {
        value: true,
        probabilities: { safe: 0.99, unsafe: 0.01 },
        confidence: 0.99,
      },
      human_feedback: null,
      metadata: { tags: ["system0", "allow"] },
    };

    const sampleB: DecisionTraceRecord = {
      schema_version: DECISION_TRACE_SCHEMA_VERSION,
      trace_id: "trace-test-2",
      timestamp: "2026-12-01T08:01:00.000Z",
      source: "tucana-code",
      model: "system0-fallback",
      model_mode: "local",
      latency_ms: 1.2,
      cost_usd: 0,
      primitive: "noul",
      schema_name: "bash_command_safety",
      input_state: { command: "npm run deploy:staging" },
      prediction: {
        value: false,
        probabilities: { safe: 0.52, unsafe: 0.48 },
        confidence: 0.52,
      },
      human_feedback: null,
      metadata: { tags: ["system0_fallback", "escalate"] },
    };

    await appendDecisionTraceJsonl(traceFile, sampleA);
    await appendDecisionTraceJsonl(traceFile, sampleB);
    await NodeFS.writeFile(
      csvFile,
      "trace_id,command,value,confidence\ncsv-trace-1,ls -la,true,0.97\n",
      "utf8",
    );

    const instance = createLabServer({ port: 0, initialTraceFile: traceFile });
    const bound = await instance.start();
    stopServer = instance.stop;
    baseUrl = `http://${bound.host}:${bound.port}`;
  });

  after(async () => {
    if (stopServer) await stopServer();
    if (tmpDir) await NodeFS.rm(tmpDir, { recursive: true, force: true });
  });

  it("keeps decision-trace.jsonl immutable via feedback.jsonl split, merges calibration, and exports policy + SFT", async () => {
    const beforeIntegrity = await snapshotFileIntegrity(traceFile);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    Assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; traceCount: number };
    Assert.equal(health.ok, true);
    Assert.equal(health.traceCount, 2);

    const tracesRes = await fetch(`${baseUrl}/api/traces?filter=unreviewed&sort=uncertainty`);
    Assert.equal(tracesRes.status, 200);
    const tracesData = (await tracesRes.json()) as {
      traces: Array<DecisionTraceRecord>;
      summary: { total: number; unreviewed: number };
    };
    Assert.equal(tracesData.summary.total, 2);
    Assert.equal(tracesData.summary.unreviewed, 2);
    // Most uncertain trace (0.52 confidence -> dist 0.02 from 0.5) must come first
    Assert.equal(tracesData.traces[0]?.trace_id, "trace-test-2");

    const fbRes = await fetch(`${baseUrl}/api/traces/trace-test-2/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "corrected_label",
        corrected_label: true,
        notes: "Verified staging deploy command",
      }),
    });
    Assert.equal(fbRes.status, 200);
    const fbJson = (await fbRes.json()) as {
      trace: DecisionTraceRecord;
      calibration: { reviewed_count: number; brier_score: number; ece: number };
    };
    Assert.equal(fbJson.trace.human_feedback?.status, "corrected_label");
    Assert.equal(fbJson.trace.human_feedback?.corrected_label, true);
    Assert.equal(fbJson.calibration.reviewed_count, 1);

    // decision-trace.jsonl MUST remain untouched (exact SHA-256 and inode)
    const afterIntegrity = await snapshotFileIntegrity(traceFile);
    Assert.equal(afterIntegrity.sha256, beforeIntegrity.sha256);
    Assert.equal(afterIntegrity.ino, beforeIntegrity.ino);

    // Sibling feedback.jsonl MUST exist and merge on GET /api/traces and GET /api/calibration
    const feedbackPath = resolveFeedbackFilePath(traceFile);
    const feedbackRaw = await NodeFS.readFile(feedbackPath, "utf8");
    Assert.match(feedbackRaw, /"trace_id":"trace-test-2"/);

    const mergedTracesRes = await fetch(`${baseUrl}/api/traces?filter=reviewed`);
    Assert.equal(mergedTracesRes.status, 200);
    const mergedTracesJson = (await mergedTracesRes.json()) as {
      traces: Array<DecisionTraceRecord>;
      summary: { reviewed: number };
    };
    Assert.equal(mergedTracesJson.summary.reviewed, 1);
    Assert.equal(mergedTracesJson.traces[0]?.trace_id, "trace-test-2");
    Assert.equal(mergedTracesJson.traces[0]?.human_feedback?.corrected_label, true);

    const calRes = await fetch(`${baseUrl}/api/calibration?bins=5`);
    Assert.equal(calRes.status, 200);
    const calJson = (await calRes.json()) as { reviewed_count: number; bins: Array<unknown> };
    Assert.equal(calJson.reviewed_count, 1);
    Assert.equal(calJson.bins.length, 5);

    // Export calibrated PolicyCalibration JSON (v0.1.0)
    const policyRes = await fetch(`${baseUrl}/api/export-policy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outPath: policyFile }),
    });
    Assert.equal(policyRes.status, 200);
    const policyJson = (await policyRes.json()) as PolicyCalibration & { output?: string };
    Assert.equal(policyJson.schema_version, "0.1.0");
    Assert.equal(policyJson.output, policyFile);
    Assert.ok(policyJson.recommended_noul_thresholds.auto_allow_min >= 0.85);
    Assert.ok(policyJson.recommended_noul_thresholds.auto_allow_min <= 0.99);
    Assert.ok(policyJson.recommended_noul_thresholds.auto_block_max >= 0.05);
    Assert.ok(policyJson.recommended_noul_thresholds.auto_block_max <= 0.4);
    const deployCandidate = policyJson.system0_rule_candidates.find(
      (c) => c.command === "npm run deploy:staging",
    );
    Assert.ok(deployCandidate);
    Assert.equal(deployCandidate.action, "allow");
    Assert.equal(deployCandidate.match_type, "exact");
    Assert.equal(deployCandidate.approved, true);
    Assert.equal(deployCandidate.support_count, 1);

    const policyDisk = JSON.parse(await NodeFS.readFile(policyFile, "utf8")) as Record<string, unknown>;
    Assert.equal(policyDisk.schema_version, "0.1.0");
    Assert.equal("output" in policyDisk, false);

    // Export SFT fine-tune JSONL
    const expRes = await fetch(`${baseUrl}/api/traces/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outPath: exportFile, onlyReviewed: true }),
    });
    Assert.equal(expRes.status, 200);
    const expJson = (await expRes.json()) as { exported: number; output: string };
    Assert.equal(expJson.exported, 1);
    const exportedContent = await NodeFS.readFile(exportFile, "utf8");
    Assert.match(exportedContent, /trace-test-2/);

    // Load standalone CSV trace file cleanly
    const csvLoadRes = await fetch(`${baseUrl}/api/traces/load`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: csvFile }),
    });
    Assert.equal(csvLoadRes.status, 200);
    const csvLoadJson = (await csvLoadRes.json()) as {
      summary: { total: number };
      validation: { valid: boolean; records: number };
    };
    Assert.equal(csvLoadJson.validation.valid, true);
    Assert.equal(csvLoadJson.summary.total, 1);

    // Switch back to JSONL so UI health/static check remains clean
    const reloadRes = await fetch(`${baseUrl}/api/traces/load`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: traceFile }),
    });
    Assert.equal(reloadRes.status, 200);

    const uiRes = await fetch(`${baseUrl}/`);
    Assert.equal(uiRes.status, 200);
    const uiHtml = await uiRes.text();
    Assert.match(uiHtml, /Tucana Lab/);
  });

  it("handles corrupted JSONL lines, last-write-wins feedback, empty/missing feedback, escaped CSV, selective policy export, and immutable trace SHA-256/ino", async () => {
    const edgeDir = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "tucana-lab-edge-"));
    try {
      // (a) Corrupted lines in decision-trace.jsonl and feedback.jsonl
      const edgeTraceFile = NodePath.join(edgeDir, "decision-trace.jsonl");
      const traceA: DecisionTraceRecord = {
        schema_version: DECISION_TRACE_SCHEMA_VERSION,
        trace_id: "edge-1",
        timestamp: "2026-12-01T09:00:00.000Z",
        source: "tucana-code",
        model: "system0-fallback",
        model_mode: "local",
        latency_ms: 1.1,
        cost_usd: 0,
        primitive: "noul",
        schema_name: "bash_command_safety",
        input_state: { command: "npm run deploy:staging" },
        prediction: { value: false, probabilities: { safe: 0.51, unsafe: 0.49 }, confidence: 0.51 },
        human_feedback: null,
        metadata: { tags: ["system0_fallback", "escalate"] },
      };
      const traceB: DecisionTraceRecord = {
        schema_version: DECISION_TRACE_SCHEMA_VERSION,
        trace_id: "edge-2",
        timestamp: "2026-12-01T09:01:00.000Z",
        source: "tucana-code",
        model: "system0-fallback",
        model_mode: "local",
        latency_ms: 1.3,
        cost_usd: 0,
        primitive: "noul",
        schema_name: "bash_command_safety",
        input_state: { command: "terraform apply -auto-approve" },
        prediction: { value: true, probabilities: { safe: 0.86, unsafe: 0.14 }, confidence: 0.86 },
        human_feedback: null,
        metadata: { tags: ["system0_fallback", "escalate"] },
      };

      await NodeFS.writeFile(
        edgeTraceFile,
        [
          JSON.stringify(traceA),
          "{corrupted-trace-json-line",
          '"not-an-object"',
          JSON.stringify(traceB),
          "",
        ].join("\n"),
        "utf8",
      );

      // (c) Missing feedback.jsonl -> readTraceFile succeeds cleanly
      const missingFbRecords = await readTraceFile(edgeTraceFile);
      Assert.equal(missingFbRecords.length, 2);
      Assert.equal(missingFbRecords[0]?.human_feedback, null);

      // Empty feedback.jsonl -> readFeedbackMap succeeds cleanly
      const edgeFeedbackFile = resolveFeedbackFilePath(edgeTraceFile);
      await NodeFS.writeFile(edgeFeedbackFile, "  \n\n", "utf8");
      const emptyFbMap = await readFeedbackMap(edgeFeedbackFile);
      Assert.equal(emptyFbMap.size, 0);

      // (b) Multiple reviews on same trace_id + corrupted line in feedback.jsonl (last-write-wins by reviewed_at)
      await NodeFS.writeFile(
        edgeFeedbackFile,
        [
          "{corrupted-feedback-json",
          JSON.stringify({
            schema_version: "0.1.0",
            trace_id: "edge-1",
            status: "overridden",
            notes: "first",
            reviewed_at: "2026-12-01T10:00:00.000Z",
          }),
          JSON.stringify({
            schema_version: "0.1.0",
            trace_id: "edge-1",
            status: "corrected_label",
            corrected_label: true,
            notes: "newest review wins",
            reviewed_at: "2026-12-01T10:20:00.000Z",
          }),
          JSON.stringify({
            schema_version: "0.1.0",
            trace_id: "edge-1",
            status: "approved",
            notes: "older timestamp appended later",
            reviewed_at: "2026-12-01T10:05:00.000Z",
          }),
        ].join("\n") + "\n",
        "utf8",
      );

      const lwwRecords = await readTraceFile(edgeTraceFile);
      const lwwEdge1 = lwwRecords.find((r) => r.trace_id === "edge-1");
      Assert.equal(lwwEdge1?.human_feedback?.status, "corrected_label");
      Assert.equal(lwwEdge1?.human_feedback?.corrected_label, true);
      Assert.equal(lwwEdge1?.human_feedback?.notes, "newest review wins");

      // (c) CSV with escaped quotes & missing columns
      const edgeCsvFile = NodePath.join(edgeDir, "quoted-missing.csv");
      await NodeFS.writeFile(
        edgeCsvFile,
        '\ufefftrace_id,command,value,confidence,notes,status\ncsv-q,"echo ""hello, world""",true,0.91,"quoted ""note""",approved\ncsv-short,"pwd"\n',
        "utf8",
      );
      const csvRecords = await readTraceFile(edgeCsvFile);
      Assert.equal(csvRecords.length, 2);
      Assert.equal(csvRecords[0]?.input_state.command, 'echo "hello, world"');
      Assert.equal(csvRecords[0]?.human_feedback?.notes, 'quoted "note"');
      Assert.equal(csvRecords[1]?.input_state.command, "pwd");
      Assert.equal(csvRecords[1]?.prediction.confidence, 0.5);

      // (d) & (e) Selective rule filtering in POST /api/export-policy + SHA-256/ino immutability
      const cleanTraceFile = NodePath.join(edgeDir, "clean-decision-trace.jsonl");
      await appendDecisionTraceJsonl(cleanTraceFile, traceA);
      await appendDecisionTraceJsonl(cleanTraceFile, traceB);
      const beforeStat = await snapshotFileIntegrity(cleanTraceFile);

      const loadRes = await fetch(`${baseUrl}/api/traces/load`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: cleanTraceFile }),
      });
      Assert.equal(loadRes.status, 200);

      // Multiple feedbacks on edge-1 and one on edge-2
      for (const payload of [
        { id: "edge-1", body: { status: "overridden", notes: "initial" } },
        {
          id: "edge-1",
          body: { status: "corrected_label", corrected_label: true, notes: "approved staging" },
        },
        {
          id: "edge-2",
          body: { status: "corrected_label", corrected_label: false, notes: "block terraform" },
        },
      ]) {
        const res = await fetch(`${baseUrl}/api/traces/${encodeURIComponent(payload.id)}/feedback`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload.body),
        });
        Assert.equal(res.status, 200);
      }

      // Preview returns both rule candidates without writing file
      const selectivePolicyFile = NodePath.join(edgeDir, "selective-policy.json");
      const previewRes = await fetch(`${baseUrl}/api/export-policy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outPath: selectivePolicyFile, preview: true }),
      });
      Assert.equal(previewRes.status, 200);
      const previewJson = (await previewRes.json()) as PolicyCalibration & { output?: string };
      Assert.equal(previewJson.output, undefined);
      Assert.equal(previewJson.system0_rule_candidates.length, 2);
      await Assert.rejects(() => NodeFS.access(selectivePolicyFile));

      const keepRule = previewJson.system0_rule_candidates.find(
        (c) => c.command === "npm run deploy:staging",
      );
      const dropRule = previewJson.system0_rule_candidates.find(
        (c) => c.command === "terraform apply -auto-approve",
      );
      Assert.ok(keepRule && dropRule);

      // Selective export keeps only keepRule
      const writeRes = await fetch(`${baseUrl}/api/export-policy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outPath: selectivePolicyFile,
          selectedRuleIds: [keepRule.id],
        }),
      });
      Assert.equal(writeRes.status, 200);
      const writtenPolicy = JSON.parse(
        await NodeFS.readFile(selectivePolicyFile, "utf8"),
      ) as PolicyCalibration;
      Assert.equal(writtenPolicy.system0_rule_candidates.length, 1);
      Assert.equal(writtenPolicy.system0_rule_candidates[0]?.id, keepRule.id);

      // decision-trace.jsonl SHA-256 + stat.ino must remain 100% unchanged after multiple feedbacks + exports
      const afterStat = await snapshotFileIntegrity(cleanTraceFile);
      Assert.equal(afterStat.sha256, beforeStat.sha256);
      Assert.equal(afterStat.ino, beforeStat.ino);
    } finally {
      await NodeFS.rm(edgeDir, { recursive: true, force: true });
    }
  });
});
