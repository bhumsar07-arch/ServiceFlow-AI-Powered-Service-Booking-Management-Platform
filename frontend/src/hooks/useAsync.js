import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '../services/api.js';

/**
 * Loads data for a page and tracks loading / error state.
 *
 *   const { data, loading, error, reload } = useAsync(() => bookingApi.get(id), [id]);
 *
 * A response that arrives after the inputs changed is ignored, so a slow
 * old request can never overwrite newer data.
 */
export function useAsync(load, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const requestId = useRef(0);

  const run = useCallback(() => {
    const id = ++requestId.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    return load()
      .then((data) => id === requestId.current && setState({ data, loading: false, error: null }))
      .catch((err) => id === requestId.current && setState({ data: null, loading: false, error: getErrorMessage(err) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    run();
  }, [run]);

  return { ...state, reload: run, setData: (data) => setState((s) => ({ ...s, data })) };
}

/** Wraps a button action: tracks "busy" and the last error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = useCallback(async (action) => {
    setBusy(true);
    setError(null);
    try {
      return await action();
    } catch (err) {
      setError(getErrorMessage(err));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}
