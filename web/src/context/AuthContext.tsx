import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { User, GuestWorkspace } from '../types';
import { api } from '../services/api';
import { authenticateAnonymousGuest } from '../services/firebase';
import { connectSocket, disconnectSocket } from '../services/socket';

export function getOrCreateBrowserDeviceId(): string {
  if (typeof localStorage === 'undefined') {
    return `dev-${Date.now().toString().slice(-6)}`;
  }
  const existing = localStorage.getItem('pocketprint_this_device_id');
  if (existing && existing.trim()) {
    return existing.trim();
  }
  const suffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const generated = `dev-${suffix}`;
  localStorage.setItem('pocketprint_this_device_id', generated);
  return generated;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  workspaceId: string | null;
  deviceId: string | null;
  isGuest: boolean;
  recoveryKey: string | null;
  isLoading: boolean;
  login: (token: string, user: User) => void;
  continueAsGuest: (name?: string) => Promise<{ workspaceId: string; recoveryKey: string }>;
  recoverGuest: (recoveryKey: string) => Promise<void>;
  setGuestSession: (token: string, workspace: GuestWorkspace, recoveryKey?: string) => void;
  adoptPairedSession: (newToken: string, newWorkspaceId: string, pairedDeviceId?: string) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem('pocketprint_token'));
  const [workspaceId, setWorkspaceId] = useState<string | null>(localStorage.getItem('pocketprint_workspace_id'));
  const [deviceId, setDeviceId] = useState<string | null>(localStorage.getItem('pocketprint_this_device_id'));
  const [isGuest, setIsGuest] = useState<boolean>(localStorage.getItem('pocketprint_is_guest') === 'true');
  const [recoveryKey, setRecoveryKey] = useState<string | null>(localStorage.getItem('pocketprint_recovery_key'));
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    async function initAuth() {
      if (token) {
        try {
          const res = await api.getMe();
          setUser(res.user);
          if (res.workspaceId) {
            setWorkspaceId(res.workspaceId);
            localStorage.setItem('pocketprint_workspace_id', res.workspaceId);
          }
          if ((res as any).deviceId) {
            setDeviceId((res as any).deviceId);
            localStorage.setItem('pocketprint_this_device_id', (res as any).deviceId);
          }
          connectSocket(token);
        } catch (e: any) {
          // Only invalidate token if server explicitly rejected authentication (401)
          if (e?.status === 401 || e?.code === 'HTTP_401') {
            console.warn('Session expired or invalid, clearing local session');
            logout();
          } else {
            console.warn('Network issue during session check, preserving local session:', e?.message);
          }
        }
      }
      setIsLoading(false);
    }
    initAuth();
  }, [token]);

  const login = (newToken: string, newUser: User) => {
    localStorage.setItem('pocketprint_token', newToken);
    localStorage.setItem('pocketprint_workspace_id', newUser.id);
    localStorage.setItem('pocketprint_is_guest', 'false');
    localStorage.removeItem('pocketprint_recovery_key');
    setToken(newToken);
    setUser(newUser);
    setWorkspaceId(newUser.id);
    setIsGuest(false);
    setRecoveryKey(null);
    connectSocket(newToken);
  };

  const continueAsGuest = async (name?: string) => {
    // 1. Attempt Firebase Anonymous Auth if configured
    let fbToken: string | undefined = undefined;
    try {
      const fbResult = await authenticateAnonymousGuest();
      if (fbResult.idToken) {
        fbToken = fbResult.idToken;
      }
    } catch (fbErr: any) {
      console.warn('[Auth] Firebase anonymous auth bypassed:', fbErr?.message);
    }

    // 2. Initialize private cryptographic Guest Workspace
    const res = await api.createGuestWorkspace(name, fbToken);
    const { token: guestToken, workspace, recoveryKey: recKey } = res;
    localStorage.setItem('pocketprint_token', guestToken);
    localStorage.setItem('pocketprint_workspace_id', workspace.id);
    localStorage.setItem('pocketprint_is_guest', 'true');
    localStorage.setItem('pocketprint_recovery_key', recKey);

    setToken(guestToken);
    setWorkspaceId(workspace.id);
    setIsGuest(true);
    setRecoveryKey(recKey);
    setUser({
      id: workspace.id,
      email: `guest-${workspace.id.slice(-6)}@pocketprint.local`,
      name: workspace.name,
    });
    connectSocket(guestToken);
    return { workspaceId: workspace.id, recoveryKey: recKey };
  };

  const recoverGuest = async (key: string) => {
    const res = await api.recoverGuestWorkspace(key);
    const { token: guestToken, workspace } = res;
    localStorage.setItem('pocketprint_token', guestToken);
    localStorage.setItem('pocketprint_workspace_id', workspace.id);
    localStorage.setItem('pocketprint_is_guest', 'true');
    localStorage.setItem('pocketprint_recovery_key', key);

    setToken(guestToken);
    setWorkspaceId(workspace.id);
    setIsGuest(true);
    setRecoveryKey(key);
    setUser({
      id: workspace.id,
      email: `guest-${workspace.id.slice(-6)}@pocketprint.local`,
      name: workspace.name,
    });
    connectSocket(guestToken);
  };

  const setGuestSession = (newToken: string, workspace: GuestWorkspace, recKey?: string) => {
    localStorage.setItem('pocketprint_token', newToken);
    localStorage.setItem('pocketprint_workspace_id', workspace.id);
    localStorage.setItem('pocketprint_is_guest', 'true');
    if (recKey) localStorage.setItem('pocketprint_recovery_key', recKey);

    setToken(newToken);
    setWorkspaceId(workspace.id);
    setIsGuest(true);
    if (recKey) setRecoveryKey(recKey);
    setUser({
      id: workspace.id,
      email: `guest-${workspace.id.slice(-6)}@pocketprint.local`,
      name: workspace.name,
    });
    connectSocket(newToken);
  };

  const adoptPairedSession = useCallback(
    (newToken: string, newWorkspaceId: string, pairedDeviceId?: string) => {
      if (newToken) {
        localStorage.setItem('pocketprint_token', newToken);
      }
      if (newWorkspaceId) {
        localStorage.setItem('pocketprint_workspace_id', newWorkspaceId);
        const guest = newWorkspaceId.startsWith('ws-');
        localStorage.setItem('pocketprint_is_guest', guest ? 'true' : 'false');
        setIsGuest(guest);
        setWorkspaceId(newWorkspaceId);
      }
      if (pairedDeviceId) {
        localStorage.setItem('pocketprint_this_device_id', pairedDeviceId);
        setDeviceId(pairedDeviceId);
      }
      if (newToken) {
        setToken(newToken);
        connectSocket(newToken);
      }
      setUser((prev) =>
        prev || {
          id: newWorkspaceId,
          email: `paired-${newWorkspaceId.slice(-6)}@pocketprint.local`,
          name: 'Paired Workspace',
        }
      );
    },
    []
  );

  const logout = () => {
    localStorage.removeItem('pocketprint_token');
    localStorage.removeItem('pocketprint_workspace_id');
    localStorage.removeItem('pocketprint_is_guest');
    localStorage.removeItem('pocketprint_recovery_key');
    setToken(null);
    setUser(null);
    setWorkspaceId(null);
    setIsGuest(false);
    setRecoveryKey(null);
    disconnectSocket();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        workspaceId,
        deviceId,
        isGuest,
        recoveryKey,
        isLoading,
        login,
        continueAsGuest,
        recoverGuest,
        setGuestSession,
        adoptPairedSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}
