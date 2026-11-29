import { Device, Printer, PrintJob, PrintJobEvent, PairingSession, User } from '../types';
import { apiClient, getApiBaseUrl, getAuthHeaders, ApiError, ApiErrorCode } from './apiClient';

export { apiClient, getApiBaseUrl, ApiError, type ApiErrorCode };

export const api = {
  async checkHealth(): Promise<{
    status: string;
    service: string;
    timestamp: string;
    uptimeSeconds: number;
    firebaseConfigured?: boolean;
    runtime?: string;
  }> {
    return apiClient.get('/health');
  },
  // Auth & Guest
  async register(data: { email: string; password: string; name: string }): Promise<{ token: string; user: User }> {
    return apiClient.post('/auth/register', data);
  },

  async login(data: { email: string; password: string }): Promise<{ token: string; user: User }> {
    return apiClient.post('/auth/login', data);
  },

  async getMe(): Promise<{ user: User; workspaceId?: string }> {
    return apiClient.get('/auth/me');
  },

  async createGuestWorkspace(
    name?: string,
    firebaseToken?: string
  ): Promise<{
    message: string;
    token: string;
    recoveryKey: string;
    workspace: {
      id: string;
      name: string;
      pairedDeviceIds: string[];
      createdAt: number;
    };
  }> {
    return apiClient.post(
      '/guest/workspaces',
      { name, firebaseToken },
      {
        headers: firebaseToken ? { 'x-firebase-token': firebaseToken } : undefined,
      }
    );
  },

  async recoverGuestWorkspace(recoveryKey: string): Promise<{
    message: string;
    token: string;
    workspace: {
      id: string;
      name: string;
      pairedDeviceIds: string[];
      createdAt: number;
    };
  }> {
    return apiClient.post('/guest/workspaces/recover', { recoveryKey });
  },

  async getCurrentWorkspace(): Promise<{
    workspaceId: string;
    name: string;
    isGuest: boolean;
    pairedDevices: Device[];
    printers: Printer[];
    createdAt: number;
  }> {
    return apiClient.get('/guest/workspaces/current');
  },

  async forgotPassword(email: string): Promise<{ message: string; resetCode?: string }> {
    return apiClient.post('/auth/forgot-password', { email });
  },

  async resetPassword(data: { email: string; resetCode: string; newPassword: string }): Promise<{ message: string }> {
    return apiClient.post('/auth/reset-password', data);
  },

  // Bidirectional Pairing Sessions
  async createPairingSession(data: {
    initiatorDeviceId: string;
    initiatorDeviceName: string;
    initiatorDeviceType: string;
    initiatorOs: string;
    initiatorGatewayRole: string;
    printerModel?: string;
  }): Promise<{
    sessionId: string;
    pairingCode: string;
    qrToken: string;
    qrPayload: string;
    expiresAt: number;
    initiatorDevice: any;
  }> {
    return apiClient.post('/pairing/sessions', data);
  },

  async claimPairingSession(
    sessionId: string,
    data: {
      pairingCode?: string;
      qrToken?: string;
      claimerDeviceId: string;
      claimerDeviceName: string;
      claimerDeviceType: string;
      claimerOs: string;
      claimerGatewayRole: string;
      printerModel?: string;
    }
  ): Promise<{
    message: string;
    sessionId?: string;
    status?: string;
    session?: PairingSession;
    initiator?: any;
    claimer?: any;
    deviceToken?: string;
  }> {
    return apiClient.post(`/pairing/sessions/${sessionId}/claim`, data);
  },

  async claimPairingByCode(data: {
    pairingCode: string;
    claimerDeviceId: string;
    claimerDeviceName: string;
    claimerDeviceType: string;
    claimerOs: string;
    claimerGatewayRole: string;
    printerModel?: string;
  }): Promise<{ message: string; session?: PairingSession; deviceToken?: string; sessionId?: string; status?: string }> {
    return apiClient.post('/pairing/code/claim', data);
  },

  async approvePairingSession(
    sessionId: string,
    approved: boolean
  ): Promise<{
    message: string;
    status: string;
    workspaceId?: string;
    initiatorDevice?: any;
    claimerDevice?: any;
    initiatorToken?: string;
    claimerToken?: string;
    session?: PairingSession;
    deviceToken?: string;
  }> {
    return apiClient.post(`/pairing/sessions/${sessionId}/approve`, { approved });
  },

  async getPairingSessionStatus(sessionId: string): Promise<{
    sessionId: string;
    status: string;
    expiresAt: number;
    workspaceId?: string;
    initiator?: any;
    claimer?: any;
    initiatorToken?: string;
    claimerToken?: string;
    completedAt?: number;
  }> {
    return apiClient.get(`/pairing/sessions/${sessionId}/status`);
  },

  async cancelPairingSession(sessionId: string): Promise<{ message: string }> {
    return apiClient.post(`/pairing/sessions/${sessionId}/cancel`);
  },

  // Unified Workspace Telemetry
  async getWorkspaceState(): Promise<{ devices: Device[]; printers: Printer[]; jobs: PrintJob[] }> {
    return apiClient.get('/workspace/state');
  },

  // Devices
  async getDevices(): Promise<{ devices: Device[] }> {
    return apiClient.get('/devices');
  },

  async renameDevice(deviceId: string, name: string): Promise<{ message: string; device: Device }> {
    return apiClient.patch(`/devices/${deviceId}`, { name });
  },

  async revokeDevice(deviceId: string): Promise<{ message: string }> {
    return apiClient.post(`/devices/${deviceId}/revoke`);
  },

  async deleteDevice(deviceId: string): Promise<{ message: string }> {
    return apiClient.delete(`/devices/${deviceId}`);
  },

  // Printers
  async getPrinters(): Promise<{ printers: Printer[] }> {
    return apiClient.get('/printers');
  },

  async deletePrinter(printerId: string): Promise<{ message: string }> {
    return apiClient.delete(`/printers/${printerId}`);
  },

  // Print Jobs
  async getJobs(): Promise<{ jobs: PrintJob[] }> {
    return apiClient.get('/jobs');
  },

  async getJob(id: string): Promise<{ job: PrintJob; events: PrintJobEvent[] }> {
    return apiClient.get(`/jobs/${id}`);
  },

  async uploadPrintJob(formData: FormData): Promise<{ message: string; job: PrintJob }> {
    return apiClient.post('/jobs/upload', formData, { timeoutMs: 90000 });
  },

  async cancelJob(id: string): Promise<{ message: string; job: PrintJob }> {
    return apiClient.post(`/jobs/${id}/cancel`);
  },

  async retryJob(id: string): Promise<{ message: string; job: PrintJob }> {
    return apiClient.post(`/jobs/${id}/retry`);
  },

  async updateJobStatus(
    id: string,
    status: string,
    progressPercent: number,
    message?: string
  ): Promise<{ message: string; job: PrintJob }> {
    return apiClient.patch(`/jobs/${id}/status`, { status, progressPercent, message });
  },

  async fetchJobFileBlob(
    id: string,
    download = false
  ): Promise<{ blob: Blob; mimeType: string }> {
    const base = getApiBaseUrl();
    const url = `${base}/jobs/${encodeURIComponent(id)}/file${download ? '?download=1' : ''}`;
    const headers = getAuthHeaders();
    headers.delete('Content-Type');
    const res = await fetch(url, { headers });
    if (!res.ok) {
      let msg = `Failed to load document (${res.status})`;
      try {
        const json = await res.json();
        msg = json.error || json.message || msg;
      } catch {}
      throw new Error(msg);
    }
    const blob = await res.blob();
    return {
      blob,
      mimeType: res.headers.get('content-type') || blob.type || 'application/octet-stream',
    };
  },

  // ==========================================
  // PRINTER STATION & CUSTOMER ORDERS
  // ==========================================

  // Public Station & Order Flow
  async getPublicStation(slug: string): Promise<{
    station: any;
    printer: any;
    isOnline: boolean;
  }> {
    return apiClient.get(`/station-public/${encodeURIComponent(slug)}`);
  },

  async uploadOrderDocuments(formData: FormData): Promise<{
    message: string;
    documents: any[];
  }> {
    return apiClient.post('/orders/upload', formData, { timeoutMs: 90000 });
  },

  async calculateOrderPrice(
    stationId: string,
    items: any[]
  ): Promise<{ pricing: any }> {
    return apiClient.post('/orders/calculate-price', { stationId, items });
  },

  async createPrintOrder(orderPayload: any): Promise<{
    message: string;
    order: any;
    trackingUrl: string;
  }> {
    return apiClient.post('/orders/create', orderPayload);
  },

  async trackPrintOrder(orderId: string, token?: string): Promise<{
    order: any;
    auditEvents: any[];
  }> {
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    return apiClient.get(`/orders/track/${encodeURIComponent(orderId)}${query}`);
  },

  async confirmOrderPayAtCounter(orderId: string, token?: string): Promise<{
    message: string;
    order: any;
  }> {
    return apiClient.post(`/orders/${encodeURIComponent(orderId)}/pay-counter`, {}, {
      headers: token ? { 'x-customer-token': token } : undefined,
    });
  },

  // Station Owner Management API
  async getOwnerStations(): Promise<{ stations: any[] }> {
    return apiClient.get('/stations');
  },

  async createOwnerStation(stationData: any): Promise<{ message: string; station: any }> {
    return apiClient.post('/stations', stationData);
  },

  async updateOwnerStation(id: string, updates: any): Promise<{ message: string; station: any }> {
    return apiClient.patch(`/stations/${encodeURIComponent(id)}`, updates);
  },

  async regenerateStationQr(id: string): Promise<{ message: string; station: any }> {
    return apiClient.post(`/stations/${encodeURIComponent(id)}/regenerate-qr`);
  },

  async toggleStationActive(id: string): Promise<{ message: string; station: any }> {
    return apiClient.post(`/stations/${encodeURIComponent(id)}/toggle`);
  },

  async getStationOrders(
    stationId: string,
    options?: { status?: string; token?: string }
  ): Promise<{ orders: any[]; total: number }> {
    const params = new URLSearchParams();
    if (options?.status) params.set('status', options.status);
    if (options?.token) params.set('token', options.token);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return apiClient.get(`/stations/${encodeURIComponent(stationId)}/orders${qs}`);
  },

  async executeStationOrderAction(
    stationId: string,
    orderId: string,
    action: string,
    payload?: any
  ): Promise<{ message: string; order: any }> {
    return apiClient.post(
      `/stations/${encodeURIComponent(stationId)}/orders/${encodeURIComponent(orderId)}/action`,
      { action, ...payload }
    );
  },
};
