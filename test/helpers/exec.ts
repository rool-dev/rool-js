import type { MachineExecOptions } from "../../src/index.js";

export function execBody(init?: RequestInit): MachineExecOptions {
  return JSON.parse(String(init?.body));
}

export function execReply(stdout: string, stderr = "", exitCode = 0): Response {
  const encoder = new TextEncoder();
  const out = encoder.encode(stdout);
  const err = encoder.encode(stderr);
  const exit = encoder.encode(JSON.stringify({ exitCode, durationMs: 1, stdoutBytes: out.length, stderrBytes: err.length }));
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const [kind, payload] of [[1, out], [2, err], [4, exit]] as const) {
        const frame = new Uint8Array(5 + payload.length);
        frame[0] = kind;
        new DataView(frame.buffer).setUint32(1, payload.length);
        frame.set(payload, 5);
        controller.enqueue(frame);
      }
      controller.close();
    },
  }), { headers: { "Content-Type": "application/vnd.rool.exec-stream" } });
}

export function agentFailure(code: string, extra: Record<string, unknown> = {}): Response {
  return execReply("", `diagnostic before failure\n${JSON.stringify({ code, ...extra })}\n`, 1);
}
