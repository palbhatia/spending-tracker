// Loads data when a screen opens, and again each time you come back to it.
import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';

export function useLoad(loader, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(async (mode = 'load') => {
    const id = ++latest.current;
    if (mode === 'refresh') setRefreshing(true);
    try {
      const result = await loader();
      if (id === latest.current) { setData(result); setError(null); }
    } catch (e) {
      if (id === latest.current) setError(e.message);
    } finally {
      if (id === latest.current) { setLoading(false); setRefreshing(false); }
    }
  }, deps);

  useFocusEffect(useCallback(() => { run(); }, [run]));

  return { data, error, loading, refreshing, reload: () => run('load'), refresh: () => run('refresh'), setData };
}
