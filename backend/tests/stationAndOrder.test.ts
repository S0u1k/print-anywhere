import request from 'supertest';
import { app } from '../src/app.js';
import { DataStore } from '../src/db/store.js';

describe('Printer Station and Customer Order System', () => {
  const store = DataStore.getInstance();
  let guestToken = '';
  let guestWorkspaceId = '';
  let testStationSlug = '';
  let testStationId = '';
  let testOrderId = '';
  let testCustomerToken = '';

  beforeAll(async () => {
    // Initialize a guest workspace
    const res = await request(app)
      .post('/api/guest/workspaces')
      .send({ workspaceName: 'Station Test Workspace' });
    expect(res.status).toBe(201);
    guestToken = res.body.token;
    guestWorkspaceId = res.body.workspace.id;
  });

  it('1. Lists stations for authorized workspace and auto-provisions default station', async () => {
    const res = await request(app)
      .get('/api/stations')
      .set('Authorization', `Bearer ${guestToken}`);

    expect(res.status).toBe(200);
    expect(res.body.stations).toBeDefined();
    expect(res.body.stations.length).toBeGreaterThan(0);

    const station = res.body.stations[0];
    testStationSlug = station.slug;
    testStationId = station.id;

    expect(station.workspaceId).toBe(guestWorkspaceId);
    expect(station.isActive).toBe(true);
    expect(station.pricing.blackWhitePerPagePaise).toBeGreaterThan(0);
  });

  it('2. Public station lookup returns safe public metadata without admin credentials', async () => {
    const res = await request(app).get(`/api/station-public/${testStationSlug}`);

    expect(res.status).toBe(200);
    expect(res.body.station).toBeDefined();
    expect(res.body.station.slug).toBe(testStationSlug);
    expect(res.body.station.pricing).toBeDefined();

    // Verify ZERO secrets exposed
    expect(res.body.station.ownershipKeyHash).toBeUndefined();
    expect(res.body.station.recoveryKeyHash).toBeUndefined();
    expect(res.body.station.stationQrToken).toBeUndefined();
  });

  it('3. Authoritative server price calculation recalculates totals accurately', async () => {
    const calcPayload = {
      stationId: testStationId,
      items: [
        {
          pageCount: 5,
          options: { copies: 2, colorMode: 'MONOCHROME', duplex: false, paperSize: 'A4' },
        },
        {
          pageCount: 2,
          options: { copies: 1, colorMode: 'COLOR', duplex: false, paperSize: 'A4' },
        },
      ],
    };

    const res = await request(app)
      .post('/api/orders/calculate-price')
      .send(calcPayload);

    expect(res.status).toBe(200);
    expect(res.body.pricing).toBeDefined();
    // 5 pages * 2 copies * 200 paise = 2000 paise (₹20)
    // 2 pages * 1 copy * 1000 paise = 2000 paise (₹20)
    // Subtotal = 4000 paise (₹40)
    expect(res.body.pricing.subtotalPaise).toBe(4000);
    expect(res.body.pricing.finalTotalPaise).toBe(4000);
  });

  it('4. Creates customer print order and generates Order # and tracking token', async () => {
    const orderPayload = {
      stationId: testStationId,
      paymentMethod: 'PAY_AT_COUNTER',
      items: [
        {
          id: 'doc-test-1',
          fileName: 'lecture_notes.pdf',
          originalName: 'lecture_notes.pdf',
          fileSize: 1048576,
          mimeType: 'application/pdf',
          pageCount: 3,
          options: {
            copies: 1,
            pageRange: 'ALL',
            paperSize: 'A4',
            orientation: 'PORTRAIT',
            colorMode: 'MONOCHROME',
            duplex: false,
          },
        },
      ],
      customerNote: 'Customer print test',
    };

    const res = await request(app)
      .post('/api/orders/create')
      .send(orderPayload);

    expect(res.status).toBe(201);
    expect(res.body.order).toBeDefined();
    expect(res.body.order.orderNumber).toMatch(/^PP-\d{6}$/);
    expect(res.body.order.pickupCode).toBeDefined();
    expect(res.body.order.customerToken).toBeDefined();
    expect(res.body.order.paymentStatus).toBe('PAID_COUNTER');
    expect(res.body.order.printStatus).toBe('QUEUED');

    testOrderId = res.body.order.id;
    testCustomerToken = res.body.order.customerToken;
  });

  it('5. Public customer tracking allows access with valid token and rejects unauthorized tampering', async () => {
    // Valid token
    const res = await request(app)
      .get(`/api/orders/track/${testOrderId}?token=${testCustomerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.order).toBeDefined();
    expect(res.body.order.id).toBe(testOrderId);
    expect(res.body.auditEvents).toBeDefined();

    // Invalid token
    const resInvalid = await request(app)
      .get(`/api/orders/track/${testOrderId}?token=fake-token-attempt`);
    expect(resInvalid.status).toBe(403);
  });

  it('6. Station operator can retrieve live queue and update order status', async () => {
    const listRes = await request(app)
      .get(`/api/stations/${testStationId}/orders`)
      .set('Authorization', `Bearer ${guestToken}`);

    expect(listRes.status).toBe(200);
    expect(listRes.body.orders.length).toBeGreaterThan(0);

    // Operator marks ready for pickup
    const actionRes = await request(app)
      .post(`/api/stations/${testStationId}/orders/${testOrderId}/action`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ action: 'MARK_READY' });

    expect(actionRes.status).toBe(200);

    // Verify order reflects READY_FOR_PICKUP
    const trackRes = await request(app)
      .get(`/api/orders/track/${testOrderId}?token=${testCustomerToken}`);
    expect(trackRes.status).toBe(200);
    expect(trackRes.body.order.printStatus).toBe('READY_FOR_PICKUP');
  });

  it('7. Station QR identifier can be regenerated by owner', async () => {
    const res = await request(app)
      .post(`/api/stations/${testStationId}/regenerate-qr`)
      .set('Authorization', `Bearer ${guestToken}`);

    expect(res.status).toBe(200);
    expect(res.body.station.stationQrToken).toBeDefined();
  });
});
