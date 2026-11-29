import request from 'supertest';
import { app } from '../src/server.js';
import { DataStore } from '../src/db/store.js';

describe('QR Scanner Backend Token Validation & Claim Tests', () => {
  const store = DataStore.getInstance();

  test('1. Claim pairing session using QR token and Session ID', async () => {
    // 1. Device A generates QR code session
    const initRes = await request(app)
      .post('/api/pairing/sessions')
      .send({
        initiatorDeviceId: 'phone-qr-test-1',
        initiatorDeviceName: 'Pixel 8 Android',
        initiatorDeviceType: 'PHONE',
        initiatorOs: 'Android 14',
        initiatorGatewayRole: 'ANDROID_GATEWAY',
      });

    expect(initRes.status).toBe(201);
    const sessionId = initRes.body.sessionId;
    const qrToken = initRes.body.qrToken;
    expect(sessionId).toBeDefined();
    expect(qrToken).toBeDefined();

    // 2. Device B scans QR code and claims using QR token
    const claimRes = await request(app)
      .post(`/api/pairing/sessions/${sessionId}/claim`)
      .send({
        qrToken,
        claimerDeviceId: 'laptop-qr-test-1',
        claimerDeviceName: 'Windows 11 Surface',
        claimerDeviceType: 'LAPTOP',
        claimerOs: 'Windows 11',
        claimerGatewayRole: 'CONTROLLER',
      });

    expect(claimRes.status).toBe(200);
    expect(claimRes.body.status).toBe('CLAIMED');
    expect(claimRes.body.sessionId).toBe(sessionId);
    expect(claimRes.body.initiator.role).toBe('ANDROID_GATEWAY');
    expect(claimRes.body.claimer.role).toBe('CONTROLLER');
  });

  test('2. Reject QR claim with invalid or corrupted QR token', async () => {
    // 1. Generate session
    const initRes = await request(app)
      .post('/api/pairing/sessions')
      .send({
        initiatorDeviceId: 'phone-qr-test-2',
        initiatorDeviceName: 'Pixel 8 Android',
        initiatorDeviceType: 'PHONE',
        initiatorOs: 'Android 14',
        initiatorGatewayRole: 'ANDROID_GATEWAY',
      });

    const sessionId = initRes.body.sessionId;

    // 2. Attempt claim with fake QR token
    const claimRes = await request(app)
      .post(`/api/pairing/sessions/${sessionId}/claim`)
      .send({
        qrToken: 'fake-corrupted-qr-token-12345',
        claimerDeviceId: 'laptop-fake',
        claimerDeviceName: 'Hacker Device',
        claimerDeviceType: 'LAPTOP',
        claimerOs: 'Linux',
        claimerGatewayRole: 'CONTROLLER',
      });

    expect(claimRes.status).toBe(403);
    expect(claimRes.body.code).toBe('PAIRING_CODE_INVALID');
  });

  test('3. Full QR pairing flow: Create QR -> Scan Claim -> Approve -> Verify Completion', async () => {
    // 1. Create QR session
    const initRes = await request(app)
      .post('/api/pairing/sessions')
      .send({
        initiatorDeviceId: 'phone-full-flow',
        initiatorDeviceName: 'Pixel 8 Phone',
        initiatorDeviceType: 'PHONE',
        initiatorOs: 'Android 14',
        initiatorGatewayRole: 'ANDROID_GATEWAY',
      });

    const sessionId = initRes.body.sessionId;
    const qrToken = initRes.body.qrToken;

    // 2. Claim via QR token
    const claimRes = await request(app)
      .post(`/api/pairing/sessions/${sessionId}/claim`)
      .send({
        qrToken,
        claimerDeviceId: 'laptop-full-flow',
        claimerDeviceName: 'Dell XPS 15',
        claimerDeviceType: 'LAPTOP',
        claimerOs: 'Windows 11',
        claimerGatewayRole: 'CONTROLLER',
      });
    expect(claimRes.status).toBe(200);

    // 3. Approve
    const approveRes = await request(app)
      .post(`/api/pairing/sessions/${sessionId}/approve`)
      .send({ approved: true });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.status).toBe('COMPLETED');
    expect(approveRes.body.claimerToken).toBeDefined();
    expect(approveRes.body.initiatorToken).toBeDefined();

    // 4. Poll status
    const statusRes = await request(app).get(`/api/pairing/sessions/${sessionId}/status`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.status).toBe('COMPLETED');
    expect(statusRes.body.claimerToken).toBeDefined();
  });

  test('4. End-to-end cross-device photo transfer after QR pairing', async () => {
    // 1. Device A (Android Phone) generates QR
    const initRes = await request(app)
      .post('/api/pairing/sessions')
      .send({
        initiatorDeviceId: 'phone-e2e-1',
        initiatorDeviceName: 'Android Phone',
        initiatorDeviceType: 'PHONE',
        initiatorOs: 'Android 14',
        initiatorGatewayRole: 'ANDROID_GATEWAY',
        printerModel: 'Canon PIXMA MG2570S',
      });
    expect(initRes.status).toBe(201);

    // 2. Device B (Laptop) claims QR
    const claimRes = await request(app)
      .post(`/api/pairing/sessions/${initRes.body.sessionId}/claim`)
      .send({
        qrToken: initRes.body.qrToken,
        claimerDeviceId: 'laptop-e2e-1',
        claimerDeviceName: 'Windows Controller',
        claimerDeviceType: 'LAPTOP',
        claimerOs: 'Windows 11',
        claimerGatewayRole: 'CONTROLLER',
      });
    expect(claimRes.status).toBe(200);

    // 3. Approve
    const approveRes = await request(app)
      .post(`/api/pairing/sessions/${initRes.body.sessionId}/approve`)
      .send({ approved: true });
    expect(approveRes.status).toBe(200);

    const initiatorToken = approveRes.body.initiatorToken;
    const claimerToken = approveRes.body.claimerToken;

    // 4. Both devices pass /api/auth/me and see auto-registered printer
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${claimerToken}`);
    expect(meRes.status).toBe(200);

    const printersRes = await request(app)
      .get('/api/printers')
      .set('Authorization', `Bearer ${claimerToken}`);
    expect(printersRes.status).toBe(200);
    expect(printersRes.body.printers.length).toBeGreaterThanOrEqual(1);

    // 5. Laptop sends a PDF to Android Phone
    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
    const uploadRes = await request(app)
      .post('/api/jobs/upload')
      .set('Authorization', `Bearer ${claimerToken}`)
      .field('deviceId', 'phone-e2e-1')
      .attach('file', validPdf, 'cross_device.pdf');
    expect(uploadRes.status).toBe(201);
    const jobId = uploadRes.body.job.id;

    // 6. Phone polls jobs and downloads/views the file
    const jobsRes = await request(app)
      .get('/api/jobs')
      .set('Authorization', `Bearer ${initiatorToken}`);
    expect(jobsRes.status).toBe(200);
    expect(jobsRes.body.jobs.some((j: any) => j.id === jobId)).toBe(true);

    const fileRes = await request(app)
      .get(`/api/jobs/${jobId}/file`)
      .set('Authorization', `Bearer ${initiatorToken}`);
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers['content-type']).toContain('application/pdf');
  });
});
