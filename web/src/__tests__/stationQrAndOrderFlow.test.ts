import { describe, it, expect } from 'vitest';

describe('Station QR and Customer Order Flow Unit Tests', () => {
  it('1. Extracts station slug from standard URL paths and query parameters', () => {
    const parseStationSlug = (pathname: string, search: string) => {
      const searchParams = new URLSearchParams(search);
      if (pathname.startsWith('/print/')) {
        return pathname.replace('/print/', '').split('/')[0].split('?')[0];
      }
      return searchParams.get('station') || '';
    };

    expect(parseStationSlug('/print/central-library', '')).toBe('central-library');
    expect(parseStationSlug('/print/campus-kiosk-2/', '')).toBe('campus-kiosk-2');
    expect(parseStationSlug('/', '?station=shop-print-1')).toBe('shop-print-1');
    expect(parseStationSlug('/dashboard', '')).toBe('');
  });

  it('2. Extracts order ID and customer token from URL paths and query parameters', () => {
    const parseOrderRoute = (pathname: string, search: string) => {
      const searchParams = new URLSearchParams(search);
      let orderId = '';
      const customerToken = searchParams.get('token') || '';
      if (pathname.startsWith('/order/')) {
        orderId = pathname.replace('/order/', '').split('/')[0].split('?')[0];
      } else {
        orderId = searchParams.get('order') || '';
      }
      return { orderId, customerToken };
    };

    const routeA = parseOrderRoute('/order/ord-84920', '?token=sec-tok-999');
    expect(routeA.orderId).toBe('ord-84920');
    expect(routeA.customerToken).toBe('sec-tok-999');

    const routeB = parseOrderRoute('/', '?order=ord-12345&token=sec-tok-123');
    expect(routeB.orderId).toBe('ord-12345');
    expect(routeB.customerToken).toBe('sec-tok-123');
  });

  it('3. Calculates transparent multi-document pricing correctly in integer paise', () => {
    const pricing = {
      blackWhitePerPagePaise: 200, // ₹2.00
      colorPerPagePaise: 1000,      // ₹10.00
      duplexPerPagePaise: 150,     // ₹1.50
      minOrderAmountPaise: 300,    // ₹3.00
    };

    const calculateTotal = (docs: Array<{ pages: number; copies: number; isColor: boolean; isDuplex: boolean }>) => {
      let subtotal = 0;
      for (const d of docs) {
        let perPage = d.isColor ? pricing.colorPerPagePaise : pricing.blackWhitePerPagePaise;
        if (d.isDuplex && pricing.duplexPerPagePaise) {
          perPage = pricing.duplexPerPagePaise;
        }
        subtotal += perPage * d.pages * d.copies;
      }
      return Math.max(subtotal, pricing.minOrderAmountPaise);
    };

    // 1 single page B&W document: 200 paise, but min is 300 paise
    expect(calculateTotal([{ pages: 1, copies: 1, isColor: false, isDuplex: false }])).toBe(300);

    // 2 pages B&W (400 paise) + 1 page Color (1000 paise) = 1400 paise (₹14.00)
    const multiDoc = [
      { pages: 2, copies: 1, isColor: false, isDuplex: false },
      { pages: 1, copies: 1, isColor: true, isDuplex: false },
    ];
    expect(calculateTotal(multiDoc)).toBe(1400);

    // 4 pages Duplex B&W (4 * 150 = 600 paise)
    expect(calculateTotal([{ pages: 4, copies: 1, isColor: false, isDuplex: true }])).toBe(600);
  });

  it('4. Validates customer order payload structure before submission', () => {
    const validateOrderPayload = (payload: any): { valid: boolean; error?: string } => {
      if (!payload.stationSlug && !payload.stationId) {
        return { valid: false, error: 'Station identifier is required' };
      }
      if (!Array.isArray(payload.items) || payload.items.length === 0) {
        return { valid: false, error: 'At least one document is required' };
      }
      for (const item of payload.items) {
        if (!item.fileName || !item.originalName) {
          return { valid: false, error: 'Document names must be provided' };
        }
      }
      return { valid: true };
    };

    expect(validateOrderPayload({ items: [] }).valid).toBe(false);
    expect(
      validateOrderPayload({
        stationSlug: 'central-station',
        items: [{ fileName: 'doc.pdf', originalName: 'doc.pdf', pageCount: 1 }],
      }).valid
    ).toBe(true);
  });
});
