import { useCallback, useEffect, useRef } from "react";

import { uploadEvidence, type EvidenceTarget, type UploadHandle } from "@/lib/attachments";
import type { EvidenceUpload, ProofEvidence } from "@/lib/proofEvidence";
import { useSession } from "@/store/session";

/** Keep the rendered PNG and its upload/attach checkpoint until the ink changes. */
export function useTripSignatureUpload(
  orderId: string | null | undefined,
  step: "pickup" | "delivery",
  targets: readonly EvidenceTarget[],
) {
  const actorId = useSession((state) => state.user?.id ?? null);
  const capture = useRef<{ file: ProofEvidence; handle?: UploadHandle } | null>(null);
  const generation = useRef(0);
  const stopRequested = useRef(false);

  const reset = useCallback(() => {
    generation.current += 1;
    capture.current?.handle?.cancel();
    capture.current = null;
  }, []);

  useEffect(() => reset, [actorId, orderId, reset, step, targets]);

  async function save(
    id: string,
    render: () => Promise<ProofEvidence>,
    onPhase: (phase: EvidenceUpload) => void,
  ) {
    const attempt = ++generation.current;
    const file = capture.current?.file ?? await render();
    if (attempt !== generation.current) throw new Error("cancelled");

    stopRequested.current = false;
    const handle = uploadEvidence({
      orderId: id,
      actorId,
      step,
      targets,
      evidence: file,
      resume: capture.current?.handle?.checkpoint,
      onPhase: (phase) => {
        if (attempt === generation.current && !stopRequested.current) onPhase(phase);
      },
    });
    capture.current = { file, handle };
    try {
      const stored = await handle.result;
      if (attempt !== generation.current) throw new Error("cancelled");
      return stored;
    } catch (error) {
      if (attempt === generation.current && stopRequested.current) {
        onPhase({ phase: "failed", message: "Upload stopped. Your signature is kept.", retryable: true });
      }
      throw error;
    }
  }

  function stop() {
    stopRequested.current = true;
    capture.current?.handle?.cancel();
  }

  return { save, stop, reset };
}
