import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { refreshSession } from '../services/api.js';
import { notificationApi } from '../services/endpoints.js';
import { useAuth } from './AuthContext.jsx';

/**
 * Live notifications for the logged-in user.
 *
 * Primary channel: Server-Sent Events (GET /notifications/stream). The server
 * pushes each new notification the moment it is created.
 *
 * Fallback: polling the unread count every 30 s. Used when SSE cannot connect
 * (old proxy, corporate network) or keeps failing.
 *
 * When the stream says "session-expired" (the 15-minute access cookie ended),
 * we refresh the session and reconnect.
 */
const NotificationContext = createContext(null);
const POLL_MS = 30_000;
const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export function NotificationProvider({ children }) {
  const { user } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState([]);
  const [mode, setMode] = useState('off'); // off | live | polling
  const [version, setVersion] = useState(0); // bumps when something new arrives, so open lists can reload
  const sourceRef = useRef(null);

  const refreshCount = useCallback(async () => {
    try {
      setUnreadCount((await notificationApi.unreadCount()).unreadCount);
    } catch {
      /* the next poll will try again */
    }
  }, []);

  const dismissToast = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  useEffect(() => {
    if (!user) {
      setMode('off');
      setUnreadCount(0);
      return undefined;
    }

    let stopped = false;
    let pollTimer = null;
    let failures = 0;

    const startPolling = () => {
      if (pollTimer) return;
      setMode('polling');
      pollTimer = setInterval(refreshCount, POLL_MS);
    };

    const connect = () => {
      if (stopped || typeof EventSource === 'undefined') return startPolling();
      const source = new EventSource(`${API_BASE}/notifications/stream`, { withCredentials: true });
      sourceRef.current = source;

      source.addEventListener('ready', () => {
        failures = 0;
        setMode('live');
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        refreshCount();
      });

      source.addEventListener('notification', (event) => {
        const { notification } = JSON.parse(event.data);
        setUnreadCount((n) => n + 1);
        setVersion((v) => v + 1);
        setToasts((list) => [...list.slice(-2), notification]);
        setTimeout(() => dismissToast(notification.id), 6000);
      });

      source.addEventListener('session-expired', async () => {
        source.close();
        try {
          await refreshSession();
          connect();
        } catch {
          startPolling();
        }
      });

      source.onerror = () => {
        // EventSource retries by itself, but a 401 or repeated failure means "stop and poll".
        failures += 1;
        if (failures >= 3) {
          source.close();
          startPolling();
        }
      };
    };

    refreshCount();
    connect();

    return () => {
      stopped = true;
      sourceRef.current?.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [user, refreshCount, dismissToast]);

  const value = { unreadCount, setUnreadCount, refreshCount, toasts, dismissToast, mode, version };
  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotifications must be used inside <NotificationProvider>');
  return ctx;
}
