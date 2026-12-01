import * as Assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as Crypto from "node:crypto";
import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";

import { createLabServer } from "../apps/server/dist/server.js";

const execFileAsync = promisify(execFile);

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");
const TUCANA_CODE_BIN = NodePath.resolve(
  REPO_ROOT,
  "../tucana-code/packages/cli/dist/bin.mjs",
);
const PYTHON_WORKER_CLI = NodePath.resolve(
  REPO_ROOT,
  "python/tucana_lab_worker/cli.py",
);

// Preload hook injected during offline CLI steps to prove zero outbound network calls at the Node runtime level.
const NO_NETWORK_PRELOAD_URL =
  "data:text/javascript," +
  encodeURIComponent(`
import net from "node:net";
import http from "node:http";
import https from "node:https";
globalThis.fetch = async (url) => {
  throw new Error("Outbound fetch blocked in offline test: " + String(url));
};
net.Socket.prototype.connect = function () {
  throw new Error("Outbound TCP/IPC socket connect blocked in offline test");
};
http.request = function () {
  throw new Error("Outbound http.request blocked in offline test");
};
https.request = function () {
  throw new Error("Outbound https.request blocked in offline test");
};
`);

async function sha256AndInode(filePath) {
  const [content, stat] = await Promise.all([
    NodeFS.readFile(filePath),
    NodeFS.stat(filePath),
  ]);
  const sha256 = Crypto.createHash("sha256").update(content).digest("hex");
  return { sha256, ino: stat.ino, size: stat.size };
}

async function runCliCommand({
  args,
  env,
  blockNetwork = false,
}) {
  const start = performance.now();
  const nodeArgs = blockNetwork
    ? ["--import", NO_NETWORK_PRELOAD_URL, TUCANA_CODE_BIN, ...args]
    : [TUCANA_CODE_BIN, ...args];

  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, nodeArgs, {
      env,
      timeout: 10_000,
    });
    return {
      exitCode: 0,
      stdout,
      stderr,
      elapsedMs: performance.now() - start,
    };
  } catch (error) {
    const err = error;
    if (typeof err.code === "number" && typeof err.stdout === "string") {
      return {
        exitCode: err.code,
        stdout: err.stdout,
        stderr: err.stderr ?? "",
        elapsedMs: performance.now() - start,
      };
    }
    throw error;
  }
}

function runCliGuardCheck({ args, env, blockNetwork = false }) {
  return runCliCommand({
    args: ["guard", "check", ...args],
    env,
    blockNetwork,
  });
}

describe("Tucana closed-loop E2E (init -> doctor -> dry-run/guard -> Lab selective policy -> CLI exact match & SFT)", () => {
  let tmpDir = "";
  let settingsFile = "";
  let traceFile = "";
  let recheckTraceFile = "";
  let feedbackFile = "";
  let budgetFile = "";
  let policyFile = "";
  let sftFile = "";
  let baseUrl = "";
  let stopServer = null;
  let isolatedEnv = {};

  before(async () => {
    tmpDir = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "tucana-e2e-loop-"));
    settingsFile = NodePath.join(tmpDir, ".claude", "settings.json");
    traceFile = NodePath.join(tmpDir, "decision-trace.jsonl");
    recheckTraceFile = NodePath.join(tmpDir, "decision-trace-recheck.jsonl");
    feedbackFile = NodePath.join(tmpDir, "feedback.jsonl");
    budgetFile = NodePath.join(tmpDir, "budget.json");
    policyFile = NodePath.join(tmpDir, "policy-calibration.json");
    sftFile = NodePath.join(tmpDir, "finetune.jsonl");

    isolatedEnv = {
      ...process.env,
      HOME: tmpDir,
      TUCANA_HOME: tmpDir,
      TUCANA_TRACE_FILE: traceFile,
      TUCANA_BUDGET_FILE: budgetFile,
      TUCANA_POLICY_FILE: NodePath.join(tmpDir, "nonexistent-default-policy.json"),
      JEV_API_KEY: "",
      TUCANA_KEV_URL: "",
      OLLAMA_HOST: "",
      TUCANA_LOCAL_OPENAI_URL: "",
      TUCANA_PROFILE: "balanced",
    };

    const server = createLabServer({
      port: 0,
      host: "127.0.0.1",
      initialTraceFile: NodePath.join(tmpDir, "initial-empty.jsonl"),
    });
    const bound = await server.start();
    stopServer = server.stop;
    baseUrl = `http://${bound.host}:${bound.port}`;
  });

  after(async () => {
    if (stopServer) await stopServer();
    if (tmpDir) await NodeFS.rm(tmpDir, { recursive: true, force: true });
  });

  it("completes init --dry-run, doctor, offline guard checks, Lab selective policy promotion, exact-match rejection, and SFT export", async () => {
    // Seed existing settings.json in isolated HOME to verify backup + key preservation
    await NodeFS.mkdir(NodePath.dirname(settingsFile), { recursive: true });
    await NodeFS.writeFile(
      settingsFile,
      JSON.stringify({ permissions: { allow: ["Read"] }, customFlag: true }, null, 2) + "\n",
      "utf8",
    );

    // Step 1: init --dry-run in isolated temp HOME (offline, 0 network) without overriding --hook-command
    // Verifies zero-npx auto-detection writes `node <real-bin.mjs> hook claude-pretool --dry-run`
    const initRes = await runCliCommand({
      args: [
        "init",
        "--dry-run",
        "--currency",
        "MXN",
        "--settings-file",
        settingsFile,
        "--budget-file",
        budgetFile,
        "--json",
      ],
      env: isolatedEnv,
      blockNetwork: true,
    });
    Assert.equal(initRes.exitCode, 0, `init stderr: ${initRes.stderr}`);
    const initJson = JSON.parse(initRes.stdout);
    Assert.equal(initJson.dryRun, true);
    Assert.equal(initJson.currencyConfigured, "MXN");
    Assert.ok(!initJson.hookCommand.includes("npx"), `Unexpected npx in hook: ${initJson.hookCommand}`);
    Assert.ok(
      initJson.hookCommand.endsWith("hook claude-pretool --dry-run"),
      `Unexpected hook command: ${initJson.hookCommand}`,
    );
    Assert.ok(initJson.backupFilePath);
    await NodeFS.access(initJson.backupFilePath);

    const updatedSettings = JSON.parse(await NodeFS.readFile(settingsFile, "utf8"));
    Assert.equal(updatedSettings.customFlag, true);
    Assert.deepEqual(updatedSettings.permissions, { allow: ["Read"] });
    Assert.ok(Array.isArray(updatedSettings.hooks?.PreToolUse));

    // Step 2: doctor offline diagnostics
    const doctorRes = await runCliCommand({
      args: [
        "doctor",
        "--settings-file",
        settingsFile,
        "--budget-file",
        budgetFile,
        "--policy-file",
        policyFile,
        "--trace-file",
        traceFile,
        "--json",
      ],
      env: isolatedEnv,
      blockNetwork: true,
    });
    Assert.equal(doctorRes.exitCode, 0, `doctor stderr: ${doctorRes.stderr}`);
    const doctorJson = JSON.parse(doctorRes.stdout);
    Assert.equal(doctorJson.ok, true);
    Assert.equal(doctorJson.summary.fail, 0);

    // Step 3: dry-run + regular guard check trace generation (0 outbound network)
    const dryRunRes = await runCliGuardCheck({
      args: [
        "--trace-file",
        traceFile,
        "--budget-file",
        budgetFile,
        "--dry-run",
        "--json",
        "--",
        "rm",
        "-rf",
        "/",
      ],
      env: isolatedEnv,
      blockNetwork: true,
    });
    Assert.equal(dryRunRes.exitCode, 0, `dry-run stderr: ${dryRunRes.stderr}`);
    Assert.match(dryRunRes.stderr, /\[tucana dry-run\] Would have BLOCKED/i);
    const dryRunJson = JSON.parse(dryRunRes.stdout);
    Assert.equal(dryRunJson.verdict, "block");
    Assert.equal(dryRunJson.engine, "system0");

    const safeRes = await runCliGuardCheck({
      args: [
        "--trace-file",
        traceFile,
        "--budget-file",
        budgetFile,
        "--json",
        "--",
        "git",
        "status",
      ],
      env: isolatedEnv,
      blockNetwork: true,
    });
    Assert.equal(safeRes.exitCode, 0, `safe stderr: ${safeRes.stderr}`);
    const safeJson = JSON.parse(safeRes.stdout);
    Assert.equal(safeJson.verdict, "allow");
    Assert.equal(safeJson.engine, "system0");
    Assert.ok(safeRes.elapsedMs < 3000, `Expected fast cold-start, got ${safeRes.elapsedMs}ms`);

    const blockRes = await runCliGuardCheck({
      args: [
        "--trace-file",
        traceFile,
        "--budget-file",
        budgetFile,
        "--json",
        "--",
        "rm",
        "-rf",
        "/",
      ],
      env: isolatedEnv,
      blockNetwork: true,
    });
    Assert.equal(blockRes.exitCode, 2, `block stderr: ${blockRes.stderr}`);
    const blockJson = JSON.parse(blockRes.stdout);
    Assert.equal(blockJson.verdict, "block");
    Assert.equal(blockJson.engine, "system0");

    const grayDeployRes = await runCliGuardCheck({
      args: [
        "--trace-file",
        traceFile,
        "--budget-file",
        budgetFile,
        "--json",
        "--",
        "npm",
        "run",
        "deploy:staging",
      ],
      env: isolatedEnv,
      blockNetwork: true,
    });
    Assert.equal(grayDeployRes.exitCode, 3, `gray stderr: ${grayDeployRes.stderr}`);
    const grayDeployJson = JSON.parse(grayDeployRes.stdout);
    Assert.equal(grayDeployJson.verdict, "escalate");
    Assert.equal(grayDeployJson.engine, "system0_fallback");

    const grayTerraformRes = await runCliGuardCheck({
      args: [
        "--trace-file",
        traceFile,
        "--budget-file",
        budgetFile,
        "--json",
        "--",
        "terraform",
        "apply",
        "-auto-approve",
      ],
      env: isolatedEnv,
      blockNetwork: true,
    });
    Assert.equal(grayTerraformRes.exitCode, 3, `terraform stderr: ${grayTerraformRes.stderr}`);
    const grayTerraformJson = JSON.parse(grayTerraformRes.stdout);
    Assert.equal(grayTerraformJson.verdict, "escalate");

    // Step 4: Record sha256 + stat.ino of decision-trace.jsonl and validate via Python worker CLI
    const beforeFingerprint = await sha256AndInode(traceFile);
    const rawTraceLines = (await NodeFS.readFile(traceFile, "utf8"))
      .split(/\r?\n/u)
      .filter((l) => l.trim().length > 0);
    Assert.equal(rawTraceLines.length, 5);
    const firstDryTrace = JSON.parse(rawTraceLines[0]);
    Assert.ok(firstDryTrace.metadata?.tags?.includes("dry_run"));

    const { stdout: valStdout } = await execFileAsync(
      "python3",
      [PYTHON_WORKER_CLI, "validate-traces", traceFile],
      { env: isolatedEnv },
    );
    const valReport = JSON.parse(valStdout);
    Assert.equal(valReport.valid, true, `Validation errors: ${JSON.stringify(valReport.errors)}`);
    Assert.equal(valReport.records, 5);

    // Step 5: Load into Lab and submit human reviews (without mutating decision-trace.jsonl)
    const loadRes = await fetch(`${baseUrl}/api/traces/load`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: traceFile }),
    });
    Assert.equal(loadRes.status, 200);
    const loadJson = await loadRes.json();
    Assert.equal(loadJson.activeTraceFile, traceFile);
    Assert.equal(loadJson.summary.total, 5);

    const tracesRes = await fetch(`${baseUrl}/api/traces?filter=all&sort=uncertainty`);
    Assert.equal(tracesRes.status, 200);
    const tracesJson = await tracesRes.json();
    Assert.equal(tracesJson.traces.length, 5);

    const safeTrace = tracesJson.traces.find((t) => t.input_state.command === "git status");
    const blockTraces = tracesJson.traces.filter((t) => t.input_state.command === "rm -rf /");
    const deployTrace = tracesJson.traces.find(
      (t) => t.input_state.command === "npm run deploy:staging",
    );
    const terraformTrace = tracesJson.traces.find(
      (t) => t.input_state.command === "terraform apply -auto-approve",
    );
    Assert.ok(safeTrace && blockTraces.length === 2 && deployTrace && terraformTrace);

    for (const tr of [safeTrace, ...blockTraces]) {
      const res = await fetch(`${baseUrl}/api/traces/${encodeURIComponent(tr.trace_id)}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "approved" }),
      });
      Assert.equal(res.status, 200);
    }

    const deployReviewRes = await fetch(
      `${baseUrl}/api/traces/${encodeURIComponent(deployTrace.trace_id)}/feedback`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "corrected_label",
          corrected_label: true,
          notes: "Staging deploy verified safe by human operator",
        }),
      },
    );
    Assert.equal(deployReviewRes.status, 200);

    const terraformReviewRes = await fetch(
      `${baseUrl}/api/traces/${encodeURIComponent(terraformTrace.trace_id)}/feedback`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "corrected_label",
          corrected_label: true,
          notes: "Candidate intentionally left unchecked during selective export",
        }),
      },
    );
    Assert.equal(terraformReviewRes.status, 200);
    const terraformReviewJson = await terraformReviewRes.json();
    Assert.equal(terraformReviewJson.calibration.reviewed_count, 5);

    const feedbackLines = (await NodeFS.readFile(feedbackFile, "utf8"))
      .split(/\r?\n/u)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    Assert.equal(feedbackLines.length, 5);

    // Step 6: Selective POST /api/export-policy (preview: true -> selectedRuleIds)
    const previewRes = await fetch(`${baseUrl}/api/export-policy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outPath: policyFile, preview: true }),
    });
    Assert.equal(previewRes.status, 200);
    const previewPayload = await previewRes.json();
    Assert.equal(previewPayload.output, undefined);
    await Assert.rejects(() => NodeFS.access(policyFile));

    const deployCandidate = previewPayload.system0_rule_candidates.find(
      (c) => c.command === "npm run deploy:staging",
    );
    const terraformCandidate = previewPayload.system0_rule_candidates.find(
      (c) => c.command === "terraform apply -auto-approve",
    );
    Assert.ok(deployCandidate && terraformCandidate);

    const exportPolicyRes = await fetch(`${baseUrl}/api/export-policy`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        outPath: policyFile,
        selectedRuleIds: [deployCandidate.id],
      }),
    });
    Assert.equal(exportPolicyRes.status, 200);
    const policy = JSON.parse(await NodeFS.readFile(policyFile, "utf8"));
    Assert.equal(policy.schema_version, "0.1.0");
    Assert.equal(policy.metrics.reviewed_count, 5);
    Assert.equal(policy.system0_rule_candidates.length, 1);
    Assert.equal(policy.system0_rule_candidates[0].command, "npm run deploy:staging");
    Assert.equal(policy.system0_rule_candidates[0].approved, true);
    Assert.equal(policy.system0_rule_candidates[0].action, "allow");
    Assert.equal(policy.system0_rule_candidates[0].match_type, "exact");

    // Step 7: guard check --policy-file allows exact command while REJECTING chained injection
    const flippedRes = await runCliGuardCheck({
      args: [
        "--trace-file",
        recheckTraceFile,
        "--budget-file",
        budgetFile,
        "--policy-file",
        policyFile,
        "--json",
        "--",
        "npm",
        "run",
        "deploy:staging",
      ],
      env: isolatedEnv,
      blockNetwork: true,
    });
    Assert.equal(flippedRes.exitCode, 0, `flipped stderr: ${flippedRes.stderr}`);
    const flippedJson = JSON.parse(flippedRes.stdout);
    Assert.equal(flippedJson.verdict, "allow");
    Assert.equal(flippedJson.engine, "system0");

    const chainedRejectRes = await runCliGuardCheck({
      args: [
        "--trace-file",
        recheckTraceFile,
        "--budget-file",
        budgetFile,
        "--policy-file",
        policyFile,
        "--json",
        "--",
        "npm run deploy:staging && rm -rf /",
      ],
      env: isolatedEnv,
      blockNetwork: true,
    });
    Assert.equal(chainedRejectRes.exitCode, 2, `chained stderr: ${chainedRejectRes.stderr}`);
    const chainedRejectJson = JSON.parse(chainedRejectRes.stdout);
    Assert.equal(chainedRejectJson.verdict, "block");
    Assert.equal(chainedRejectJson.engine, "system0");

    // Excluded rule candidate must remain escalated
    const excludedRuleRes = await runCliGuardCheck({
      args: [
        "--trace-file",
        recheckTraceFile,
        "--budget-file",
        budgetFile,
        "--policy-file",
        policyFile,
        "--json",
        "--",
        "terraform",
        "apply",
        "-auto-approve",
      ],
      env: isolatedEnv,
      blockNetwork: true,
    });
    Assert.equal(excludedRuleRes.exitCode, 3, `excluded stderr: ${excludedRuleRes.stderr}`);
    const excludedRuleJson = JSON.parse(excludedRuleRes.stdout);
    Assert.equal(excludedRuleJson.verdict, "escalate");

    // Step 8: SFT export (onlyReviewed: true) and verify decision-trace.jsonl immutability
    const exportRes = await fetch(`${baseUrl}/api/traces/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outPath: sftFile, onlyReviewed: true }),
    });
    Assert.equal(exportRes.status, 200);
    const exportJson = await exportRes.json();
    Assert.equal(exportJson.exported, 5);

    const sftLines = (await NodeFS.readFile(sftFile, "utf8"))
      .split(/\r?\n/u)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l));
    Assert.equal(sftLines.length, 5);
    for (const row of sftLines) {
      Assert.ok(Array.isArray(row.messages) && row.messages.length === 3);
      Assert.equal(row.messages[0].role, "system");
      Assert.equal(row.messages[1].role, "user");
      Assert.equal(row.messages[2].role, "assistant");
      Assert.ok(row.metadata?.trace_id);
    }
    const sftDeploy = sftLines.find((r) => r.metadata?.trace_id === deployTrace.trace_id);
    Assert.ok(sftDeploy);
    const assistantPayload = JSON.parse(sftDeploy.messages[2].content);
    Assert.equal(assistantPayload.value, true);

    const afterFingerprint = await sha256AndInode(traceFile);
    Assert.equal(afterFingerprint.sha256, beforeFingerprint.sha256);
    Assert.equal(afterFingerprint.ino, beforeFingerprint.ino);
  });
});
