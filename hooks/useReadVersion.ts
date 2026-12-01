import { useCallback, useEffect, useRef } from "react";
import { liveGeneration } from "@/lib/live";
/** Only the newest read for this mounted screen/account may adopt a result. */
export function useReadVersion() {
  const version = useRef(0);
  useEffect(() => () => { ++version.current; }, []);
  return useCallback(() => {
    const ticket = ++version.current;
    const generation = liveGeneration();
    return () => ticket === version.current && generation === liveGeneration();
  }, []);
}

/**
 * Reads that may land out of order, where an older answer is still worth
 * showing until a newer one lands.
 *
 * `useReadVersion` drops every read but the latest. That is right for most
 * screens, but on the map it meant a job offer already fetched was thrown
 * away because a live refresh had started another read a moment later, and
 * the rider watched "Waiting for an offer" for a whole extra round trip. Here
 * a read is adopted unless a newer one has already been adopted, or the
 * rider acted since it started (`barrier`, after Accept or Decline: nothing
 * read before that may bring the offer back).
 */
export function useNewestRead() {
  const issued = useRef(0);
  const adopted = useRef(0);
  const floor = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const begin = useCallback(() => {
    const ticket = ++issued.current;
    const generation = liveGeneration();
    const valid = () => mounted.current && ticket >= floor.current && generation === liveGeneration();
    return {
      /** Whether this answer may be shown; claims it if so. */
      adopt: () => {
        if (!valid() || ticket <= adopted.current) return false;
        adopted.current = ticket;
        return true;
      },
      /** Whether this is still the latest read, for errors only it may report. */
      latest: () => valid() && ticket === issued.current,
    };
  }, []);
  const barrier = useCallback(() => {
    floor.current = issued.current + 1;
  }, []);
  return { begin, barrier };
}
