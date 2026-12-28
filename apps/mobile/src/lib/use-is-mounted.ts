import { useCallback, useEffect, useRef } from "react";

/** Whether the screen is still there, for the end of a request that outlives it. */
export function useIsMounted(): () => boolean {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(() => mounted.current, []);
}
