import * as Assert from "node:assert/strict";
import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { after, before, describe, it } from "node:test";
import { DECISION_TRACE_SCHEMA_VERSION, type DecisionTraceRecord } from "@tucana/jev-core";
import { appendDecisionTraceJsonl } from "@tucana/jev-core/jsonl";

import { createLabServer } from "./server.ts";

describe("tucana-lab server", () => {
  let tmpDir = "";
  let traceFile = "";
  let exportFile = "";
  let baseUrl = "";
  let stopServer: (() => Promise<void>) | null = null;

  before(async () => {
    tmpDir = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "tucana-lab-test-"));
    traceFile = NodePath.join(tmpDir, "traces.jsonl");
    exportFile = NodePath.join(tmpDir, "sft.jsonl");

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

    const instance = createLabServer({ port: 0, initialTraceFile: traceFile });
    const bound = await instance.start();
    stopServer = instance.stop;
    baseUrl = `http://${bound.host}:${bound.port}`;
  });

  after(async () => {
    if (stopServer) await stopServer();
    if (tmpDir) await NodeFS.rm(tmpDir, { recursive: true, force: true });
  });

  it("serves health, uncertainty-sorted traces, feedback persistence, calibration, and SFT export", async () => {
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
      body: JSON.stringify({ status: "approved", notes: "Verified staging deploy command" }),
    });
    Assert.equal(fbRes.status, 200);
    const fbJson = (await fbRes.json()) as {
      trace: DecisionTraceRecord;
      calibration: { reviewed_count: number; brier_score: number; ece: number };
    };
    Assert.equal(fbJson.trace.human_feedback?.status, "approved");
    Assert.equal(fbJson.calibration.reviewed_count, 1);

    const calRes = await fetch(`${baseUrl}/api/calibration?bins=5`);
    Assert.equal(calRes.status, 200);
    const calJson = (await calRes.json()) as { reviewed_count: number; bins: Array<unknown> };
    Assert.equal(calJson.reviewed_count, 1);
    Assert.equal(calJson.bins.length, 5);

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

    const uiRes = await fetch(`${baseUrl}/`);
    Assert.equal(uiRes.status, 200);
    const uiHtml = await uiRes.text();
    Assert.match(uiHtml, /Tucana Lab/);
  });
});
