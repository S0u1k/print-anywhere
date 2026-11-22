import React, { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import {
  Printer,
  CheckCircle2,
  Clock,
  AlertCircle,
  Copy,
  Check,
  QrCode,
  FileText,
  ArrowLeft,
  RefreshCw,
  Share2,
  MapPin,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../services/api';
import { PrintOrder, OrderPrintStatus } from '../types';
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';

export interface CustomerOrderTrackingPageProps {
  orderId: string;
  customerToken?: string;
  onNavigateBackToStation?: (slug: string) => void;
}

export const CustomerOrderTrackingPage: React.FC<CustomerOrderTrackingPageProps> = ({
  orderId,
  customerToken,
  onNavigateBackToStation,
}) => {
  const toast = useToast();
  const qrCanvasRef = useRef<HTMLCanvasElement>(null);

  const [order, setOrder] = useState<PrintOrder | null>(null);
  const [auditEvents, setAuditEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);

  // Poll order status
  useEffect(() => {
    let isMounted = true;

    const fetchOrder = async () => {
      try {
        const res = await api.trackPrintOrder(orderId, customerToken);
        if (isMounted) {
          setOrder(res.order);
          setAuditEvents(res.auditEvents || []);
          setError(null);
        }
      } catch (err: any) {
        if (isMounted) {
          setError(err.message || 'Unable to load order status. Token may be invalid.');
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchOrder();
    const interval = setInterval(fetchOrder, 3500); // Poll every 3.5s

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [orderId, customerToken]);

  // Render tracking QR Code
  useEffect(() => {
    if (qrCanvasRef.current && order) {
      const trackUrl = `${window.location.origin}/order/${order.id}?token=${order.customerToken}`;
      QRCode.toCanvas(qrCanvasRef.current, trackUrl, {
        width: 140,
        margin: 1,
        color: {
          dark: '#FFFFFF',
          light: '#0F172A',
        },
      }).catch((e) => console.error('Failed to generate tracking QR:', e));
    }
  }, [order]);

  const handleCopyLink = () => {
    if (!order) return;
    const trackUrl = `${window.location.origin}/order/${order.id}?token=${order.customerToken}`;
    navigator.clipboard.writeText(trackUrl);
    setCopiedLink(true);
    toast.info('Tracking link copied to clipboard', 'Copied');
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleCopyCode = () => {
    if (!order) return;
    navigator.clipboard.writeText(order.pickupCode);
    setCopiedCode(true);
    toast.info(`Pickup Code ${order.pickupCode} copied`, 'Copied');
    setTimeout(() => setCopiedCode(false), 2000);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center p-4 text-gray-400">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs">Fetching live print order status...</p>
        </div>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center p-4">
        <div className="max-w-md w-full p-6 rounded-2xl bg-[#162032] border border-red-900/50 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-red-950/60 text-red-400 flex items-center justify-center mx-auto border border-red-800/40">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-white">Order Not Found</h2>
          <p className="text-xs text-gray-300 leading-relaxed">
            {error || 'Unable to retrieve tracking details. Please ensure you have the correct order link.'}
          </p>
          <Button variant="outline" size="sm" onClick={() => (window.location.href = '/')}>
            Return Home
          </Button>
        </div>
      </div>
    );
  }

  // Determine Stepper Active Step
  const getStepIndex = (status: OrderPrintStatus): number => {
    switch (status) {
      case 'ORDER_RECEIVED':
      case 'WAITING_FOR_PAYMENT':
        return 0;
      case 'QUEUED':
        return 1;
      case 'PROCESSING':
      case 'PRINTING':
        return 2;
      case 'READY_FOR_PICKUP':
      case 'COMPLETED':
        return 3;
      case 'CANCELLED':
      case 'FAILED':
        return -1;
      default:
        return 0;
    }
  };

  const currentStep = getStepIndex(order.printStatus);
  const isCompleted = order.printStatus === 'COMPLETED' || order.printStatus === 'READY_FOR_PICKUP';
  const isFailed = order.printStatus === 'FAILED' || order.printStatus === 'CANCELLED';

  const formatCurrency = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

  return (
    <div className="min-h-screen bg-[#0B0F17] text-white flex flex-col justify-between selection:bg-blue-600 selection:text-white">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-[#111827]/90 backdrop-blur-md border-b border-gray-800 px-4 py-3 sm:px-6">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                if (onNavigateBackToStation) {
                  onNavigateBackToStation(order.stationSlug);
                } else {
                  window.location.href = `/print/${order.stationSlug}`;
                }
              }}
              className="p-2 rounded-xl bg-gray-800 text-gray-300 hover:text-white hover:bg-gray-700 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm sm:text-base text-white">{order.stationName}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-blue-950 text-blue-400 border border-blue-800/40">
                  {order.orderNumber}
                </span>
              </div>
              <div className="text-[11px] text-gray-400">Target Printer: Canon PIXMA MG2570S</div>
            </div>
          </div>

          <Button variant="ghost" size="xs" onClick={handleCopyLink} leftIcon={copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5" />}>
            {copiedLink ? 'Link Copied' : 'Share Status'}
          </Button>
        </div>
      </header>

      {/* Main Body */}
      <main className="max-w-3xl w-full mx-auto p-4 sm:p-6 space-y-5 flex-1">
        {/* Pickup Code Card */}
        <div className="p-6 rounded-2xl bg-gradient-to-br from-blue-950/40 via-[#162032] to-[#111827] border border-blue-500/30 text-center relative overflow-hidden shadow-xl">
          <div className="text-[11px] font-bold text-blue-400 tracking-wider uppercase mb-1">
            Customer Pickup Verification Code
          </div>
          <div className="flex items-center justify-center gap-2 my-2">
            <span className="text-4xl sm:text-5xl font-mono font-black text-white tracking-widest selection:bg-transparent">
              {order.pickupCode}
            </span>
            <button
              type="button"
              onClick={handleCopyCode}
              className="p-2 text-gray-400 hover:text-white rounded-lg bg-gray-800/60 transition-colors"
              title="Copy Pickup Code"
            >
              {copiedCode ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
          <p className="text-xs text-gray-300 max-w-sm mx-auto">
            Show this 4-digit code to the counter operator when collecting your printed documents.
          </p>
        </div>

        {/* Live Stepper Tracker */}
        <Card className="border-gray-800 bg-[#111827]">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm sm:text-base font-bold flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-400" />
                <span>Live Order Progress</span>
              </CardTitle>
              <span
                className={`text-[10px] px-2.5 py-1 rounded-full font-bold uppercase tracking-wider ${
                  isCompleted
                    ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                    : isFailed
                    ? 'bg-red-950 text-red-400 border border-red-800'
                    : 'bg-blue-950 text-blue-400 border border-blue-800 animate-pulse'
                }`}
              >
                {order.printStatus.replace(/_/g, ' ')}
              </span>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Visual Stepper */}
            <div className="grid grid-cols-4 gap-2 text-center text-xs relative">
              {[
                { title: 'Received', desc: 'Order logged' },
                { title: 'In Queue', desc: 'Approved' },
                { title: 'Printing', desc: 'Spooling' },
                { title: 'Ready', desc: 'Pick up' },
              ].map((step, idx) => {
                const isPassed = currentStep > idx;
                const isCurrent = currentStep === idx;
                return (
                  <div key={idx} className="flex flex-col items-center gap-1.5 relative">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs transition-all ${
                        isPassed
                          ? 'bg-emerald-600 text-white'
                          : isCurrent
                          ? 'bg-blue-600 text-white ring-4 ring-blue-900/50'
                          : 'bg-gray-800 text-gray-500'
                      }`}
                    >
                      {isPassed ? <Check className="w-4 h-4" /> : idx + 1}
                    </div>
                    <span className={`font-semibold text-[11px] ${isCurrent ? 'text-white' : 'text-gray-400'}`}>
                      {step.title}
                    </span>
                    <span className="text-[10px] text-gray-500 hidden sm:block">{step.desc}</span>
                  </div>
                );
              })}
            </div>

            {/* Status Message */}
            <div className="p-4 rounded-xl bg-[#0F172A] border border-gray-800 text-xs flex items-center gap-3">
              {isCompleted ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              ) : isFailed ? (
                <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
              ) : (
                <Clock className="w-5 h-5 text-blue-400 shrink-0 animate-spin" />
              )}
              <div className="space-y-0.5">
                <div className="font-bold text-white">
                  {order.printStatus === 'READY_FOR_PICKUP'
                    ? 'Your documents have been printed and are ready for pickup!'
                    : order.printStatus === 'COMPLETED'
                    ? 'Order complete. Thank you for printing with PocketPrint Bridge!'
                    : order.printStatus === 'PRINTING'
                    ? 'Your documents are actively printing on the Canon PIXMA MG2570S...'
                    : order.printStatus === 'QUEUED'
                    ? 'Your order is verified in queue and waiting for the printer spooler.'
                    : 'Order received. Present your pickup code at the counter.'}
                </div>
                <div className="text-gray-400 text-[11px]">
                  Payment:{' '}
                  <span className="font-semibold text-white">
                    {order.paymentStatus === 'PAID_COUNTER' ? 'Pay at Counter' : order.paymentStatus}
                  </span>{' '}
                  • Total: <span className="text-emerald-400 font-bold">{formatCurrency(order.pricingBreakdown.finalTotalPaise)}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Order Details & Documents */}
        <Card className="border-gray-800 bg-[#111827]">
          <CardHeader>
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-400" />
              <span>Documents in Order ({order.items.length})</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {order.items.map((item, idx) => (
              <div key={idx} className="p-3.5 rounded-xl bg-[#162032] border border-gray-800 flex items-center justify-between text-xs">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-blue-950/60 text-blue-400 border border-blue-900/40 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate max-w-xs">{item.originalName}</div>
                    <div className="text-[11px] text-gray-400 mt-0.5">
                      {item.pageCount} page(s) • {item.options.copies} copy(ies) • {item.options.colorMode} • {item.options.paperSize}
                    </div>
                  </div>
                </div>
                <div className="text-right font-bold text-white shrink-0">
                  {formatCurrency(item.itemPricePaise)}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Tracking QR for Mobile / Reopening */}
        <div className="p-4 rounded-xl bg-[#111827] border border-gray-800 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
          <div className="space-y-1 text-center sm:text-left">
            <div className="font-bold text-white flex items-center justify-center sm:justify-start gap-1.5">
              <QrCode className="w-4 h-4 text-blue-400" />
              <span>Bookmark or Reopen Order</span>
            </div>
            <p className="text-gray-400 max-w-sm">
              Scan this QR with your phone to keep this live tracking screen open, or copy the link.
            </p>
          </div>
          <canvas ref={qrCanvasRef} className="rounded-xl border border-gray-800 shadow-md shrink-0" />
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-gray-800/80 py-4 px-4 text-center text-xs text-gray-500">
        PocketPrint Bridge • Order #{order.orderNumber}
      </footer>
    </div>
  );
};
