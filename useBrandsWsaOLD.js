// hooks/useBrandsWs.js
import { useEffect, useRef, useState } from 'react';
import { io as connectSocket } from 'socket.io-client';

export function useBrandsWs({ onPaymentPaid, requiredRoles = ['Representantes'] } = {}) {
  const socketRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const refreshTimerRef = useRef(null);

  useEffect(() => {
    let mounted = true;
  async function init() {
      try {
        const resp = await fetch('/api/get-ws-token', { method: 'GET', credentials: 'include' });
        if (!resp.ok) {
          console.warn('Não foi possível obter token WS. Status:', resp.status);
          return;
        }
        const json = await resp.json();
        const token = json?.token;
        if (!token) {
          console.warn('Resposta /api/get-ws-token sem token');
          return;
        }

    // agendar refresh do token se o token for um base64 JSON mock
    scheduleRefresh(token);

    const socket = connectSocket(process.env.NEXT_PUBLIC_BRANDS_URL || 'https://brandslevels.com.br', {
          path: '/socket/',
          transports: ['websocket'],
          withCredentials: true,
          auth: { token, requiredRoles },
        });

        socketRef.current = socket;

        socket.on('connect', () => {
          if (!mounted) return;
          setConnected(true);
          console.log('WS conectado', socket.id);
        });

        socket.on('disconnect', () => { setConnected(false); });
        socket.on('payment-paid', (msg) => { if (typeof onPaymentPaid === 'function') onPaymentPaid(msg); });

        socket.on('connect_error', (err) => {
          console.error('WS connect_error', err?.message || err);
        });

      } catch (err) {
        console.error('Erro inicializando ws', err);
      }
    }

    init();

    return () => {
      mounted = false;
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
      const s = socketRef.current;
      if (s) {
        s.off();
        s.disconnect();
        socketRef.current = null;
      }
    };
  }, [onPaymentPaid, requiredRoles]);

  // Parse token (base64 JSON or JWT) and schedule a refresh before expiry
  function scheduleRefresh(token) {
    // clear existing
    if (refreshTimerRef.current) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }

    try {
      let payload = null;
      // Try base64 JSON first (mock)
      try {
        const decoded = Buffer.from(token, 'base64').toString('utf8');
        payload = JSON.parse(decoded);
      } catch (e) {
        // fallback: assume JWT
        const parts = token.split('.');
        if (parts.length === 3) {
          const decoded = Buffer.from(parts[1], 'base64').toString('utf8');
          payload = JSON.parse(decoded);
        }
      }

      const exp = payload?.exp;
      if (!exp) return;

      const now = Math.floor(Date.now() / 1000);
      const ttl = exp - now;
      // refresh 60s before expiry or at half TTL if TTL small
      const refreshIn = Math.max((ttl - 60), Math.floor(ttl / 2));
      if (refreshIn <= 0) return;

      refreshTimerRef.current = setTimeout(async () => {
        try {
          const resp = await fetch('/api/get-ws-token', { method: 'GET', credentials: 'include' });
          if (!resp.ok) {
            console.warn('Falha ao refresh token WS', resp.status);
            return;
          }
          const json = await resp.json();
          const newToken = json?.token;
          if (!newToken) return;

          // update socket auth and reconnect if needed
          const s = socketRef.current;
          if (s) {
            s.auth = { token: newToken, requiredRoles };
            if (s.connected) {
              // Force reconnection to apply new auth
              s.disconnect();
              s.connect();
            } else {
              s.connect();
            }
          }

          // schedule next refresh
          scheduleRefresh(newToken);
        } catch (e) {
          console.error('Erro ao refresh token WS', e);
        }
      }, refreshIn * 1000);
    } catch (e) {
      // ignore parse errors
    }
  }

  return { connected, socket: socketRef.current };
}
