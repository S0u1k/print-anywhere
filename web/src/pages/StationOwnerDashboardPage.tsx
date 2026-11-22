import React, { useState, useEffect, useRef } from 'react';
import QRCode from 'qrcode';
import {
  Printer,
  QrCode,
  Download,
  Copy,
  Check,
  RefreshCw,
  Sliders,
  DollarSign,
  ListOrdered,
  Search,
  CheckCircle2,
  AlertCircle,
  Clock,
  Play,
  RotateCcw,
  XCircle,
  ExternalLink,
  MapPin,
  Phone,
  Power,
  Share2,
  FileText,
  Smartphone,
  Laptop,
} from 'lucide-react';
import { api } from '../services/api';
import { PrinterStation, PrintOrder, Printer as PrinterType, Device } from '../types';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

export interface StationOwnerDashboardPageProps {
  printers: PrinterType[];
  devices: Device[];
  onOpenPairing?: () => void;
}

export const StationOwnerDashboardPage: React.FC<StationOwnerDashboardPageProps> = ({
  printers,
  devices,
  onOpenPairing,
}) => {
  const toast = useToast();
  const posterCanvasRef = useRef<HTMLCanvasElement>(null);

  const [activeSubTab, setActiveSubTab] = useState<'queue' | 'qr' | 'pricing'>('queue');
  const [stations, setStations] = useState<PrinterStation[]>([]);
  const [currentStation, setCurrentStation] = useState<PrinterStation | null>(null);
  const [orders, setOrders] = useState<PrintOrder[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Filters & search
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Selected Order Modal
  const [selectedOrder, setSelectedOrder] = useState<PrintOrder | null>(null);
  const [actionLoading, setActionLoading] = useState<boolean>(false);

  // QR poster state
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [regeneratingQr, setRegeneratingQr] = useState<boolean>(false);

  // Pricing form state
  const [bwPrice, setBwPrice] = useState<number>(2);
  const [colorPrice, setColorPrice] = useState<number>(10);
  const [duplexPrice, setDuplexPrice] = useState<number>(1.5);
  const [minOrder, setMinOrder] = useState<number>(2);
  const [selectedPrinterId, setSelectedPrinterId] = useState<string>('');
  const [savingSettings, setSavingSettings] = useState<boolean>(false);

  // 1. Fetch Stations
  const loadStations = async () => {
    setLoading(true);
    try {
      const res = await api.getOwnerStations();
      const list = res.stations || [];
      setStations(list);
      if (list.length > 0) {
        const active = currentStation
          ? list.find((s: any) => s.id === currentStation.id) || list[0]
          : list[0];
        setCurrentStation(active);

        // Prepopulate pricing form
        if (active.pricing) {
          setBwPrice(active.pricing.blackWhitePerPagePaise / 100);
          setColorPrice(active.pricing.colorPerPagePaise / 100);
          setDuplexPrice((active.pricing.duplexPerPagePaise || 150) / 100);
          setMinOrder((active.pricing.minOrderAmountPaise || 200) / 100);
        }
        if (active.defaultPrinterId) {
          setSelectedPrinterId(active.defaultPrinterId);
        }
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to load station configuration', 'Station Error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStations();
  }, []);

  // 2. Fetch Orders for Current Station
  const loadOrders = async () => {
    if (!currentStation) return;
    try {
      const res = await api.getStationOrders(currentStation.id, {
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        token: searchQuery.trim() || undefined,
      });
      setOrders(res.orders || []);
    } catch (err: any) {
      console.warn('Could not load station orders:', err);
    }
  };

  useEffect(() => {
    loadOrders();
    const interval = setInterval(loadOrders, 4000); // 4s poll
    return () => clearInterval(interval);
  }, [currentStation, statusFilter, searchQuery]);

  // 3. Render Station QR Code
  const publicStationUrl = currentStation
    ? `${window.location.origin}/print/${currentStation.slug}`
    : '';

  useEffect(() => {
    if (posterCanvasRef.current && currentStation) {
      QRCode.toCanvas(posterCanvasRef.current, publicStationUrl, {
        width: 200,
        margin: 1,
        color: {
          dark: '#000000',
          light: '#FFFFFF',
        },
      }).catch((e) => console.error('Failed to render poster QR:', e));
    }
  }, [currentStation, publicStationUrl, activeSubTab]);

  // 4. Download QR Code PNG
  const handleDownloadQrPng = () => {
    if (!posterCanvasRef.current || !currentStation) return;
    const link = document.createElement('a');
    link.download = `PocketPrint_Station_${currentStation.slug}_QR.png`;
    link.href = posterCanvasRef.current.toDataURL('image/png');
    link.click();
    toast.success('Station QR PNG downloaded', 'Download Complete');
  };

  // 5. Trigger Browser Print for A4 Poster
  const handlePrintPoster = () => {
    window.print();
  };

  // 6. Copy Public Link
  const handleCopyLink = () => {
    navigator.clipboard.writeText(publicStationUrl);
    setCopiedLink(true);
    toast.info('Station public link copied', 'Copied');
    setTimeout(() => setCopiedLink(false), 2000);
  };

  // 7. Toggle Station Active / Disabled
  const handleToggleStation = async () => {
    if (!currentStation) return;
    try {
      const res = await api.toggleStationActive(currentStation.id);
      setCurrentStation(res.station);
      toast.success(res.message, 'Station Status Updated');
      loadStations();
    } catch (err: any) {
      toast.error(err.message || 'Failed to toggle station status', 'Error');
    }
  };

  // 8. Regenerate Station QR
  const handleRegenerateQr = async () => {
    if (!currentStation) return;
    const confirmRegen = window.confirm(
      'Are you sure you want to regenerate this Station QR? Any previously printed posters will stop working.'
    );
    if (!confirmRegen) return;

    setRegeneratingQr(true);
    try {
      const res = await api.regenerateStationQr(currentStation.id);
      setCurrentStation(res.station);
      toast.success('Station QR regenerated successfully!', 'QR Refreshed');
      loadStations();
    } catch (err: any) {
      toast.error(err.message || 'Failed to regenerate QR', 'Error');
    } finally {
      setRegeneratingQr(false);
    }
  };

  // 9. Save Pricing & Settings
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentStation) return;

    setSavingSettings(true);
    try {
      const res = await api.updateOwnerStation(currentStation.id, {
        pricing: {
          blackWhitePerPagePaise: Math.round(bwPrice * 100),
          colorPerPagePaise: Math.round(colorPrice * 100),
          duplexPerPagePaise: Math.round(duplexPrice * 100),
          minOrderAmountPaise: Math.round(minOrder * 100),
        },
        defaultPrinterId: selectedPrinterId || undefined,
      });
      setCurrentStation(res.station);
      toast.success('Station pricing and default printer updated', 'Settings Saved');
    } catch (err: any) {
      toast.error(err.message || 'Failed to save settings', 'Error');
    } finally {
      setSavingSettings(false);
    }
  };

  // 10. Execute Operator Order Action
  const handleOrderAction = async (action: string, orderId: string, itemId?: string) => {
    if (!currentStation) return;
    setActionLoading(true);
    try {
      const res = await api.executeStationOrderAction(currentStation.id, orderId, action, { itemId });
      toast.success(res.message, 'Action Executed');
      loadOrders();
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder(res.order);
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to execute action', 'Order Action Error');
    } finally {
      setActionLoading(false);
    }
  };

  const formatCurrency = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight flex items-center gap-2">
            <QrCode className="w-5 h-5 text-blue-400" />
            <span>Printer Station & QR-to-Print Kiosk</span>
          </h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Manage your physical QR print station, customer orders queue, transparent pricing, and A4 posters.
          </p>
        </div>

        {currentStation && (
          <div className="flex items-center gap-2">
            <Button
              variant={currentStation.isActive ? 'outline' : 'secondary'}
              size="xs"
              onClick={handleToggleStation}
              leftIcon={<Power className="w-3.5 h-3.5" />}
              className={currentStation.isActive ? 'text-emerald-400 border-emerald-800/50' : 'text-amber-400'}
            >
              {currentStation.isActive ? 'Station Active' : 'Station Paused'}
            </Button>

            <Button
              variant="primary"
              size="xs"
              onClick={() => window.open(`/print/${currentStation.slug}`, '_blank')}
              leftIcon={<ExternalLink className="w-3.5 h-3.5" />}
            >
              Open Customer View
            </Button>
          </div>
        )}
      </div>

      {/* Sub Tabs Navigation */}
      <div className="flex border-b border-gray-800 gap-6 text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveSubTab('queue')}
          className={`pb-3 transition-colors flex items-center gap-1.5 ${
            activeSubTab === 'queue'
              ? 'text-blue-400 border-b-2 border-blue-500 font-bold'
              : 'text-gray-400 hover:text-white'
          }`}
        >
          <ListOrdered className="w-4 h-4" />
          <span>Live Order Queue ({orders.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('qr')}
          className={`pb-3 transition-colors flex items-center gap-1.5 ${
            activeSubTab === 'qr'
              ? 'text-blue-400 border-b-2 border-blue-500 font-bold'
              : 'text-gray-400 hover:text-white'
          }`}
        >
          <QrCode className="w-4 h-4" />
          <span>Station QR Poster & Links</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('pricing')}
          className={`pb-3 transition-colors flex items-center gap-1.5 ${
            activeSubTab === 'pricing'
              ? 'text-blue-400 border-b-2 border-blue-500 font-bold'
              : 'text-gray-400 hover:text-white'
          }`}
        >
          <Sliders className="w-4 h-4" />
          <span>Pricing & Hardware Configuration</span>
        </button>
      </div>

      {/* SUB-TAB 1: LIVE ORDER QUEUE */}
      {activeSubTab === 'queue' && (
        <div className="space-y-4">
          {/* Filter & Search Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-[#111827] p-3 rounded-xl border border-gray-800">
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <span className="text-xs text-gray-400 shrink-0">Filter Status:</span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-1.5 bg-[#162032] border border-gray-700 rounded-lg text-xs text-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="QUEUED">Queued / Ready to Print</option>
                <option value="PRINTING">Printing Active</option>
                <option value="READY_FOR_PICKUP">Ready for Pickup</option>
                <option value="COMPLETED">Completed</option>
                <option value="WAITING_FOR_PAYMENT">Waiting Payment</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search Order # or Code..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 bg-[#162032] border border-gray-700 rounded-lg text-xs text-white placeholder:text-gray-500"
              />
            </div>
          </div>

          {/* Orders Table */}
          {orders.length === 0 ? (
            <div className="p-8 text-center rounded-2xl bg-[#111827] border border-gray-800 text-gray-400 space-y-2">
              <Clock className="w-8 h-8 mx-auto text-gray-600" />
              <div className="text-sm font-semibold text-white">No customer orders yet</div>
              <p className="text-xs max-w-sm mx-auto">
                Customer orders placed by scanning your Station QR poster will appear live in this queue.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {orders.map((ord) => (
                <div
                  key={ord.id}
                  className="p-4 rounded-xl bg-[#111827] border border-gray-800 hover:border-gray-700 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-white font-mono">{ord.orderNumber}</span>
                      <span className="px-2 py-0.5 rounded-md bg-blue-950 text-blue-400 font-mono font-bold text-[11px] border border-blue-900/40">
                        Code: {ord.pickupCode}
                      </span>
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                          ord.printStatus === 'READY_FOR_PICKUP' || ord.printStatus === 'COMPLETED'
                            ? 'bg-emerald-950 text-emerald-400'
                            : ord.printStatus === 'PRINTING'
                            ? 'bg-blue-950 text-blue-400 animate-pulse'
                            : ord.printStatus === 'CANCELLED'
                            ? 'bg-red-950 text-red-400'
                            : 'bg-amber-950 text-amber-400'
                        }`}
                      >
                        {ord.printStatus.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="text-[11px] text-gray-400 flex items-center gap-2">
                      <span>{ord.totalDocuments} document(s)</span>
                      <span>•</span>
                      <span>{ord.totalPages} billable page(s)</span>
                      <span>•</span>
                      <span className="text-emerald-400 font-bold">{formatCurrency(ord.pricingBreakdown.finalTotalPaise)}</span>
                      <span>•</span>
                      <span className="text-gray-300">
                        {ord.paymentStatus === 'PAID_COUNTER' ? 'Pay at Counter' : ord.paymentStatus}
                      </span>
                    </div>
                  </div>

                  {/* Operator Actions */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      variant="primary"
                      size="xs"
                      onClick={() => handleOrderAction('PRINT_ALL', ord.id)}
                      isLoading={actionLoading}
                      leftIcon={<Play className="w-3.5 h-3.5" />}
                    >
                      Print All
                    </Button>

                    {ord.printStatus !== 'READY_FOR_PICKUP' && ord.printStatus !== 'COMPLETED' && (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => handleOrderAction('MARK_READY', ord.id)}
                        leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                      >
                        Mark Ready
                      </Button>
                    )}

                    {ord.paymentStatus !== 'PAID_COUNTER' && ord.paymentStatus !== 'PAID_ONLINE' && (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => handleOrderAction('MARK_PAID_COUNTER', ord.id)}
                      >
                        Mark Paid
                      </Button>
                    )}

                    <Button variant="ghost" size="xs" onClick={() => setSelectedOrder(ord)}>
                      Details
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: STATION QR & POSTER */}
      {activeSubTab === 'qr' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left: Poster Preview & Download */}
          <Card className="border-gray-800 bg-[#111827]">
            <CardHeader>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <QrCode className="w-4 h-4 text-blue-400" />
                <span>Printable A4 QR Poster</span>
              </CardTitle>
              <CardDescription className="text-xs text-gray-400">
                Display this poster on your counter or front door for self-service customer printing.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Poster Card (White paper mockup) */}
              <div
                id="printable-poster"
                className="p-6 rounded-2xl bg-white text-black shadow-2xl border border-gray-300 text-center space-y-4 max-w-sm mx-auto"
              >
                <div className="border-b border-gray-200 pb-2">
                  <div className="text-[11px] font-bold tracking-widest text-blue-600 uppercase">PocketPrint Bridge</div>
                  <h2 className="text-lg font-black text-gray-900 tracking-tight mt-0.5">{currentStation?.name}</h2>
                  <p className="text-[11px] text-gray-600">Scan below to print from your phone</p>
                </div>

                <div className="flex justify-center p-2 bg-gray-50 rounded-xl border border-gray-200">
                  <canvas ref={posterCanvasRef} className="rounded-lg" />
                </div>

                <div className="space-y-1">
                  <div className="text-xs font-black text-blue-700 tracking-wider uppercase">
                    SCAN → UPLOAD → PREVIEW → PRINT
                  </div>
                  <div className="text-[11px] text-gray-600">
                    Works on Android, iPhone, Windows & Mac without any app install
                  </div>
                </div>

                <div className="border-t border-gray-200 pt-2 flex justify-around text-[10px] text-gray-600 font-semibold">
                  <span>B&W: {formatCurrency(currentStation?.pricing.blackWhitePerPagePaise || 200)}</span>
                  <span>Color: {formatCurrency(currentStation?.pricing.colorPerPagePaise || 1000)}</span>
                  <span>A4 Standard</span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row gap-2 pt-2">
                <Button
                  variant="primary"
                  className="flex-1"
                  size="sm"
                  onClick={handleDownloadQrPng}
                  leftIcon={<Download className="w-4 h-4" />}
                >
                  Download QR PNG
                </Button>
                <Button
                  variant="outline"
                  className="flex-1"
                  size="sm"
                  onClick={handlePrintPoster}
                  leftIcon={<Printer className="w-4 h-4" />}
                >
                  Print A4 Poster
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Right: URL & Regeneration controls */}
          <Card className="border-gray-800 bg-[#111827]">
            <CardHeader>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Share2 className="w-4 h-4 text-blue-400" />
                <span>Station Public Link & Security</span>
              </CardTitle>
              <CardDescription className="text-xs text-gray-400">
                Direct URL encoded in your QR code. Does not grant administrative rights.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div>
                <label className="text-gray-400 block mb-1">Public Station URL:</label>
                <div className="p-3 bg-[#0F172A] border border-gray-800 rounded-xl flex items-center justify-between gap-2">
                  <span className="font-mono text-blue-400 truncate select-all">{publicStationUrl}</span>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={handleCopyLink}
                    leftIcon={copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  >
                    {copiedLink ? 'Copied' : 'Copy'}
                  </Button>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-900/50 space-y-2 text-amber-300">
                <div className="flex items-center gap-2 font-bold">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Regenerate Station Identifier</span>
                </div>
                <p className="text-gray-300 leading-relaxed text-[11px]">
                  If you need to revoke an old printed QR code (e.g. lost poster or spam prevention), you can refresh the station token. This will permanently invalidate previous QR codes.
                </p>
                <div className="pt-1">
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={handleRegenerateQr}
                    isLoading={regeneratingQr}
                    leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                    className="border-amber-600/50 text-amber-300 hover:bg-amber-600/20"
                  >
                    Regenerate Station QR
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* SUB-TAB 3: PRICING & HARDWARE */}
      {activeSubTab === 'pricing' && (
        <Card className="border-gray-800 bg-[#111827]">
          <CardHeader>
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Sliders className="w-4 h-4 text-blue-400" />
              <span>Configure Station Rates & Physical Printer</span>
            </CardTitle>
            <CardDescription className="text-xs text-gray-400">
              Customize the per-page rates charged to customers and select which physical printer processes orders.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveSettings} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Black & White Rate per Page (₹)"
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={bwPrice.toString()}
                  onChange={(e) => setBwPrice(parseFloat(e.target.value) || 0)}
                  helperText="Default standard B&W print rate (e.g. ₹2.00)"
                />

                <Input
                  label="Color Rate per Page (₹)"
                  type="number"
                  step="1"
                  min="1"
                  value={colorPrice.toString()}
                  onChange={(e) => setColorPrice(parseFloat(e.target.value) || 0)}
                  helperText="Full color per-page rate (e.g. ₹10.00)"
                />

                <Input
                  label="Duplex (Double-Sided) Rate per Side (₹)"
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={duplexPrice.toString()}
                  onChange={(e) => setDuplexPrice(parseFloat(e.target.value) || 0)}
                  helperText="Rate per page when customer selects double-sided printing"
                />

                <Input
                  label="Minimum Order Amount (₹)"
                  type="number"
                  step="1"
                  min="1"
                  value={minOrder.toString()}
                  onChange={(e) => setMinOrder(parseFloat(e.target.value) || 0)}
                  helperText="Smallest billable total order charge"
                />
              </div>

              {/* Bound Physical Printer */}
              <div className="pt-2">
                <label className="text-gray-300 font-medium block mb-1.5">
                  Target Physical Printer for this Station:
                </label>
                <select
                  value={selectedPrinterId}
                  onChange={(e) => setSelectedPrinterId(e.target.value)}
                  className="w-full px-4 py-2.5 bg-[#162032] border border-gray-700 rounded-xl text-xs text-white"
                >
                  <option value="">Auto-Detect Default Printer</option>
                  {printers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.gatewayType === 'WINDOWS_HOST' ? 'Windows Laptop' : 'Android USB'} •{' '}
                      {p.isOnline ? 'ONLINE' : 'OFFLINE'})
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-gray-500 mt-1">
                  Orders dispatched by the operator will be routed to this hardware driver.
                </p>
              </div>

              <div className="flex justify-end pt-3">
                <Button variant="primary" type="submit" isLoading={savingSettings}>
                  Save Station Pricing & Settings
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Selected Order Details Modal */}
      {selectedOrder && (
        <Modal
          isOpen={Boolean(selectedOrder)}
          onClose={() => setSelectedOrder(null)}
          title={`Order #${selectedOrder.orderNumber}`}
          description={`Customer Order • Pickup Code: ${selectedOrder.pickupCode}`}
        >
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-[#162032] border border-gray-800 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-gray-400">Status:</span>
                <span className="font-bold text-white uppercase">{selectedOrder.printStatus}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Payment:</span>
                <span className="font-bold text-emerald-400">{selectedOrder.paymentStatus}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-400">Total Bill:</span>
                <span className="font-bold text-white">
                  {formatCurrency(selectedOrder.pricingBreakdown.finalTotalPaise)}
                </span>
              </div>
              {selectedOrder.customerContact && (
                <div className="flex justify-between">
                  <span className="text-gray-400">Customer Contact:</span>
                  <span className="font-semibold text-blue-400">{selectedOrder.customerContact}</span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="font-bold text-white">Uploaded Files ({selectedOrder.items.length}):</div>
              {selectedOrder.items.map((item, idx) => (
                <div key={idx} className="p-3 rounded-lg bg-[#0F172A] border border-gray-800 flex items-center justify-between">
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate max-w-xs">{item.originalName}</div>
                    <div className="text-[11px] text-gray-400">
                      {item.pageCount} page(s) • {item.options.copies} copy(ies) • {item.options.colorMode}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => handleOrderAction('PRINT_ITEM', selectedOrder.id, item.id)}
                    isLoading={actionLoading}
                  >
                    Print File
                  </Button>
                </div>
              ))}
            </div>

            <div className="flex justify-between gap-2 pt-2 border-t border-gray-800">
              <Button
                variant="danger"
                size="xs"
                onClick={() => handleOrderAction('CANCEL', selectedOrder.id)}
              >
                Cancel Order
              </Button>

              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => handleOrderAction('MARK_READY', selectedOrder.id)}
                >
                  Mark Ready
                </Button>
                <Button
                  variant="primary"
                  size="xs"
                  onClick={() => handleOrderAction('PRINT_ALL', selectedOrder.id)}
                  leftIcon={<Play className="w-3.5 h-3.5" />}
                >
                  Print All Files
                </Button>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
