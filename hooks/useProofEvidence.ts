import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  uploadEvidence,
  type EvidenceTarget,
  type StoredEvidence,
  type UploadHandle,
} from "@/lib/attachments";
import { type EvidenceUpload, type ProofEvidence, UPLOAD_IDLE } from "@/lib/proofEvidence";
import {
  captureFailureMessage,
  captureProofPhoto,
  signatureEvidence,
  type CaptureStep,
} from "@/lib/proofPhoto";
import { useSession } from "@/store/session";

type Args = {
  orderId: string;
  step: CaptureStep;
  /** Every purpose this capture must be stored under before it counts. */
  targets: readonly EvidenceTarget[];
  /** A packed photo belongs to this inspection, never a previous one. */
  inspectionId?: string | null;
};

/**
 * Capture-and-send for one piece of proof.
 *
 * The rider never presses "upload": capturing starts the transfer, because a
 * separate send step is one more thing to forget at the door. What they do
 * control is retrying, retaking, and — when the camera will not run — signing
 * instead.
 *
 * A capture is deliberately not saved into the proof draft. The camera writes
 * to a cache the system may reclaim, so an app restart cannot promise the file
 * is still there — and offering a photo that no longer exists is exactly the
 * kind of claim this flow is here to stop.
 *
 * `upload.phase === "stored"` is the only state that means the server has the
 * file. Nothing here ever sets it optimistically.
 */
export function useProofEvidence({ orderId, step, targets, inspectionId = null }: Args) {
  const actorId = useSession((state) => state.user?.id ?? null);
  const [evidence, setEvidence] = useState<ProofEvidence | null>(null);
  const [upload, setUpload] = useState<EvidenceUpload>(UPLOAD_IDLE);
  const [stored, setStored] = useState<StoredEvidence>({});
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [cameraBlocked, setCameraBlocked] = useState(false);
  const handleRef = useRef<UploadHandle | null>(null);
  const targetsKey = JSON.stringify(targets);
  const scope = useMemo(
    () => ({ orderId, actorId, step, inspectionId, targetsKey }),
    [orderId, actorId, step, inspectionId, targetsKey],
  );
  const activeScopeRef = useRef<typeof scope | null>(null);
  const generationRef = useRef(0);
  // Targets are a literal at every call site; holding the latest in a ref keeps
  // `send` stable without asking each screen to memoise its array.
  const targetsRef = useRef(targets);
  useEffect(() => { targetsRef.current = targets; }, [targets]);

  // Reset before committing a reused screen, so a changed actor, step or
  // inspection cannot render or retry evidence from the previous scope.
  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setEvidence(null);
    setUpload(UPLOAD_IDLE);
    setStored({});
    setCaptureError(null);
    setCameraBlocked(false);
  }

  const invalidate = useCallback(() => { ++generationRef.current; }, []);
  useEffect(() => {
    activeScopeRef.current = scope;
    return () => {
      activeScopeRef.current = null;
      invalidate();
      handleRef.current?.cancel();
      handleRef.current = null;
    };
  }, [scope, invalidate]);

  const send = useCallback(
    (file: ProofEvidence, retrying = false) => {
      if (activeScopeRef.current !== scope) return;
      const generation = ++generationRef.current;
      const resume = retrying ? handleRef.current?.checkpoint : undefined;
      handleRef.current?.cancel();
      setStored({});
      setUpload(UPLOAD_IDLE);
      const handle = uploadEvidence({
        orderId,
        actorId,
        step,
        inspectionId,
        evidence: file,
        targets: targetsRef.current,
        resume,
        onPhase: (phase) => {
          if (activeScopeRef.current !== scope || generation !== generationRef.current) return;
          setUpload(phase);
        },
      });
      handleRef.current = handle;
      // Failures are already reported through onPhase; this only stops the
      // rejection from surfacing as an unhandled promise.
      handle.result
        .then((ids) => {
          if (activeScopeRef.current === scope && generation === generationRef.current) setStored(ids);
        })
        .catch(() => undefined);
    },
    [orderId, actorId, step, inspectionId, scope],
  );

  const takePhoto = useCallback(async () => {
    if (activeScopeRef.current !== scope) return;
    const generation = generationRef.current;
    setCaptureError(null);
    const outcome = await captureProofPhoto(step);
    if (activeScopeRef.current !== scope || generation !== generationRef.current) return;
    if (!outcome.ok) {
      setCaptureError(captureFailureMessage(outcome.reason));
      setCameraBlocked(outcome.reason !== "cancelled");
      return;
    }
    setCameraBlocked(false);
    setEvidence(outcome.evidence);
    send(outcome.evidence);
  }, [scope, send, step]);

  const attachSignature = useCallback(
    async (uri: string) => {
      if (activeScopeRef.current !== scope) return;
      const generation = generationRef.current;
      setCaptureError(null);
      try {
        const file = await signatureEvidence(uri, Date.now(), step);
        if (activeScopeRef.current !== scope || generation !== generationRef.current) return;
        setEvidence(file);
        send(file);
      } catch {
        if (activeScopeRef.current !== scope || generation !== generationRef.current) return;
        setCaptureError("Could not read that signature. Capture it again.");
      }
    },
    [scope, send, step],
  );

  const retry = useCallback(() => {
    if (evidence) send(evidence, true);
  }, [evidence, send]);

  const stop = useCallback(() => {
    generationRef.current += 1;
    handleRef.current?.cancel();
    setUpload({ phase: "failed", message: "Upload stopped. Your file is kept.", retryable: true });
  }, []);

  const clear = useCallback(() => {
    ++generationRef.current;
    handleRef.current?.cancel();
    handleRef.current = null;
    setEvidence(null);
    setUpload(UPLOAD_IDLE);
    setStored({});
    setCaptureError(null);
  }, []);

  return {
    evidence,
    upload,
    /** File ids the server confirmed, keyed by purpose. Empty until stored. */
    stored,
    captureError,
    /** True once the camera has failed for a reason retrying will not fix. */
    cameraBlocked,
    takePhoto,
    attachSignature,
    retry,
    stop,
    clear,
  };
}
