import * as NodeFS from "node:fs/promises";
import * as NodeHTTP from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { HumanFeedback } from "@tucana/jev-core";

import {
  applyTraceFeedback,
  filterAndSortTraces,
  readTraceFile,
  resolveDefaultTraceFilePath,
  resolveFeedbackFilePath,
  summarizeTraces,
  type TraceFilter,
  type TraceSort,
} from "./store.ts";
import {
  computeCalibrationWithWorker,
  exportFineTuneWithWorker,
  exportPolicyWithWorker,
  validateTracesWithWorker,
} from "./worker.ts";

export interface LabServerOptions {
  readonly port?: number;
  readonly host?: string;
  readonly initialTraceFile?: string;
  readonly webDistDir?: string;
}

const VALID_FEEDBACK_STATUSES: ReadonlySet<HumanFeedback["status"]> = new Set([
  "approved",
  "overridden",
  "corrected_label",
]);

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function expandHomePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return NodeOS.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return NodePath.join(NodeOS.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function sendJson(res: NodeHTTP.ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(body);
}

async function readJsonBody<T>(req: NodeHTTP.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

async function tryServeStatic(
  res: NodeHTTP.ServerResponse,
  webDistDir: string,
  pathname: string,
): Promise<boolean> {
  const safePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/u, "");
  const resolved = NodePath.resolve(webDistDir, safePath);
  if (!resolved.startsWith(NodePath.resolve(webDistDir))) {
    return false;
  }

  const serveFile = async (filePath: string): Promise<boolean> => {
    try {
      const stat = await NodeFS.stat(filePath);
      if (!stat.isFile()) return false;
      const ext = NodePath.extname(filePath).toLowerCase();
      const content = await NodeFS.readFile(filePath);
      res.writeHead(200, {
        "Content-Type": CONTENT_TYPES[ext] ?? "application/octet-stream",
      });
      res.end(content);
      return true;
    } catch {
      return false;
    }
  };

  if (await serveFile(resolved)) return true;
  if (!pathname.startsWith("/api/")) {
    return serveFile(NodePath.join(webDistDir, "index.html"));
  }
  return false;
}

export function createLabServer(options: LabServerOptions = {}) {
  let activeTraceFile = options.initialTraceFile ?? resolveDefaultTraceFilePath();
  const webDistDir =
    options.webDistDir ?? NodePath.resolve(import.meta.dirname, "../../web/dist");

  const server = NodeHTTP.createServer(async (req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      res.end();
      return;
    }

    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    try {
      if (req.method === "GET" && pathname === "/api/health") {
        const records = await readTraceFile(activeTraceFile);
        sendJson(res, 200, {
          ok: true,
          service: "tucana-lab",
          activeTraceFile,
          feedbackFile: resolveFeedbackFilePath(activeTraceFile),
          traceCount: records.length,
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/traces/load") {
        const body = await readJsonBody<{ readonly path?: string }>(req);
        const requestedPath = body.path?.trim();
        if (!requestedPath) {
          sendJson(res, 400, { error: "Missing path field" });
          return;
        }
        const resolvedPath = NodePath.resolve(requestedPath);
        const validation = await validateTracesWithWorker(resolvedPath);
        if (!validation.valid) {
          sendJson(res, 422, { error: "Trace file failed schema validation", validation });
          return;
        }
        activeTraceFile = resolvedPath;
        const records = await readTraceFile(activeTraceFile);
        sendJson(res, 200, {
          activeTraceFile,
          feedbackFile: resolveFeedbackFilePath(activeTraceFile),
          validation,
          summary: summarizeTraces(records),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/traces") {
        const filterParam = (url.searchParams.get("filter") ?? "all") as TraceFilter;
        const sortParam = (url.searchParams.get("sort") ?? "uncertainty") as TraceSort;
        const records = await readTraceFile(activeTraceFile);
        const traces = filterAndSortTraces(records, filterParam, sortParam);
        sendJson(res, 200, {
          activeTraceFile,
          feedbackFile: resolveFeedbackFilePath(activeTraceFile),
          summary: summarizeTraces(records),
          traces,
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/calibration") {
        const rawBins = Number(url.searchParams.get("bins") ?? "10");
        const bins = Number.isFinite(rawBins) && rawBins > 0 ? Math.floor(rawBins) : 10;
        const calibration = await computeCalibrationWithWorker(
          activeTraceFile,
          bins,
          resolveFeedbackFilePath(activeTraceFile),
        );
        sendJson(res, 200, {
          activeTraceFile,
          ...calibration,
        });
        return;
      }

      const feedbackMatch = pathname.match(/^\/api\/traces\/([^/]+)\/feedback$/u);
      if (req.method === "POST" && feedbackMatch) {
        const traceId = decodeURIComponent(feedbackMatch[1]!);
        const body = await readJsonBody<{
          readonly status?: string;
          readonly corrected_label?: unknown;
          readonly notes?: string;
        }>(req);
        if (!body.status || !VALID_FEEDBACK_STATUSES.has(body.status as HumanFeedback["status"])) {
          sendJson(res, 400, {
            error: "Invalid status. Expected approved | overridden | corrected_label",
          });
          return;
        }
        const updated = await applyTraceFeedback({
          filePath: activeTraceFile,
          traceId,
          status: body.status as HumanFeedback["status"],
          ...(body.corrected_label !== undefined ? { correctedLabel: body.corrected_label } : {}),
          ...(body.notes ? { notes: body.notes } : {}),
        });
        if (!updated) {
          sendJson(res, 404, { error: `Trace not found: ${traceId}` });
          return;
        }
        const records = await readTraceFile(activeTraceFile);
        const calibration = await computeCalibrationWithWorker(
          activeTraceFile,
          10,
          resolveFeedbackFilePath(activeTraceFile),
        );
        sendJson(res, 200, {
          trace: updated,
          summary: summarizeTraces(records),
          calibration,
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/traces/export") {
        const body = await readJsonBody<{
          readonly outPath?: string;
          readonly onlyReviewed?: boolean;
        }>(req);
        const outPath = body.outPath?.trim()
          ? NodePath.resolve(body.outPath.trim())
          : undefined;
        const report = await exportFineTuneWithWorker({
          traceFilePath: activeTraceFile,
          feedbackFilePath: resolveFeedbackFilePath(activeTraceFile),
          ...(outPath ? { outPath } : {}),
          onlyReviewed: body.onlyReviewed ?? true,
        });
        sendJson(res, 200, {
          activeTraceFile,
          ...report,
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/export-policy") {
        const body = await readJsonBody<{
          readonly outPath?: string;
          readonly feedbackPath?: string;
          readonly preview?: boolean;
          readonly selectedRuleIds?: ReadonlyArray<string>;
        }>(req);
        const rawOutPath = typeof body.outPath === "string" ? body.outPath.trim() : "";
        const resolvedOutPath = rawOutPath
          ? NodePath.resolve(expandHomePath(rawOutPath))
          : undefined;
        const feedbackFilePath =
          typeof body.feedbackPath === "string" && body.feedbackPath.trim()
            ? NodePath.resolve(expandHomePath(body.feedbackPath))
            : resolveFeedbackFilePath(activeTraceFile);
        const computedPolicy = await exportPolicyWithWorker({
          traceFilePath: activeTraceFile,
          feedbackFilePath,
        });
        const selectedSet = Array.isArray(body.selectedRuleIds)
          ? new Set(body.selectedRuleIds.filter((id): id is string => typeof id === "string"))
          : null;
        const { output: _ignoredOutput, ...policyBase } = computedPolicy;
        const filteredPolicy = selectedSet
          ? {
              ...policyBase,
              system0_rule_candidates: policyBase.system0_rule_candidates.filter((candidate) =>
                selectedSet.has(candidate.id),
              ),
            }
          : policyBase;

        let writtenPath: string | undefined;
        if (resolvedOutPath && !body.preview) {
          await NodeFS.mkdir(NodePath.dirname(resolvedOutPath), { recursive: true });
          const tmpPath = `${resolvedOutPath}.${process.pid}.${Date.now()}.tmp`;
          try {
            await NodeFS.writeFile(
              tmpPath,
              `${JSON.stringify(filteredPolicy, null, 2)}\n`,
              "utf8",
            );
            await NodeFS.rename(tmpPath, resolvedOutPath);
            writtenPath = resolvedOutPath;
          } catch (writeErr) {
            await NodeFS.rm(tmpPath, { force: true }).catch(() => {});
            throw writeErr;
          }
        }

        sendJson(res, 200, {
          ...filteredPolicy,
          ...(writtenPath ? { output: writtenPath } : {}),
        });
        return;
      }

      if (req.method === "GET" && (await tryServeStatic(res, webDistDir, pathname))) {
        return;
      }

      sendJson(res, 404, { error: `Not found: ${pathname}` });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendJson(res, 500, { error: message });
    }
  });

  return {
    server,
    getActiveTraceFile: () => activeTraceFile,
    start: () =>
      new Promise<{ port: number; host: string }>((resolve, reject) => {
        const port = options.port ?? Number(process.env.PORT || 3774);
        const host = options.host ?? process.env.HOST ?? "127.0.0.1";
        server.once("error", reject);
        server.listen(port, host, () => {
          const addr = server.address();
          const boundPort = addr && typeof addr === "object" ? addr.port : port;
          resolve({ port: boundPort, host });
        });
      }),
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
