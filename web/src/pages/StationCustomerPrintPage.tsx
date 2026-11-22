import React, { useState, useEffect, useRef } from 'react';
import {
  Printer,
  UploadCloud,
  FileText,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  Clock,
  QrCode,
  ShieldCheck,
  Trash2,
  Plus,
  Sliders,
  DollarSign,
  ArrowRight,
  RefreshCw,
  Phone,
  MapPin,
  HelpCircle,
} from 'lucide-react';
import { api } from '../services/api';
import { PrinterStation, Printer as PrinterType, OrderDocumentItem, OrderItemOptions } from '../types';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { useToast } from '../components/ui/Toast';

export interface StationCustomerPrintPageProps {
  stationSlug: string;
  onNavigateToOrder?: (orderId: string, token: string) => void;
}

interface LocalUploadedDoc {
  id: string;
  file: File;
  previewUrl: string;
  pageCount: number;
  format: 'PDF' | 'IMAGE';
  options: OrderItemOptions;
  serverDoc?: any;
}

export const StationCustomerPrintPage: React.FC<StationCustomerPrintPageProps> = ({
  stationSlug,
  onNavigateToOrder,
}) => {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [loadingStation, setLoadingStation] = useState<boolean>(true);
  const [station, setStation] = useState<PrinterStation | null>(null);
  const [printer, setPrinter] = useState<PrinterType | null>(null);
  const [isStationOnline, setIsStationOnline] = useState<boolean>(false);
  const [stationError, setStationError] = useState<string | null>(null);

  // Uploaded documents state
  const [documents, setDocuments] = useState<LocalUploadedDoc[]>([]);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [submittingOrder, setSubmittingOrder] = useState<boolean>(false);

  // Global settings helper (applies to newly uploaded items)
  const [globalColorMode, setGlobalColorMode] = useState<'COLOR' | 'MONOCHROME'>('MONOCHROME');
  const [globalCopies, setGlobalCopies] = useState<number>(1);
  const [globalPaperSize, setGlobalPaperSize] = useState<'A4' | 'LETTER'>('A4');
  const [globalDuplex, setGlobalDuplex] = useState<boolean>(false);

  // Customer contact & payment choice
  const [paymentMethod, setPaymentMethod] = useState<'PAY_AT_COUNTER' | 'ONLINE_PAYMENT'>('PAY_AT_COUNTER');
  const [customerContact, setCustomerContact] = useState<string>('');
  const [customerNote, setCustomerNote] = useState<string>('');

  // Live pricing state
  const [pricingBreakdown, setPricingBreakdown] = useState<{
    subtotalPaise: number;
    finalTotalPaise: number;
    currency: string;
  }>({
    subtotalPaise: 0,
    finalTotalPaise: 0,
    currency: 'INR',
  });

  // 1. Fetch Station Details
  useEffect(() => {
    let isMounted = true;
    const fetchStation = async () => {
      setLoadingStation(true);
      setStationError(null);
      try {
        const res = await api.getPublicStation(stationSlug);
        if (isMounted) {
          setStation(res.station);
          setPrinter(res.printer);
          setIsStationOnline(res.isOnline);
        }
      } catch (err: any) {
        if (isMounted) {
          setStationError(err.message || 'Unable to connect to printer station. Please verify the QR code.');
        }
      } finally {
        if (isMounted) setLoadingStation(false);
      }
    };

    fetchStation();
    return () => {
      isMounted = false;
    };
  }, [stationSlug]);

  // 2. Handle Multi-file selection
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;

    const filesArray = Array.from(e.target.files);
    setIsUploading(true);

    try {
      const formData = new FormData();
      for (const file of filesArray) {
        formData.append('files', file);
      }

      const res = await api.uploadOrderDocuments(formData);
      const serverDocs = res.documents || [];

      const newLocalDocs: LocalUploadedDoc[] = serverDocs.map((sDoc: any, index: number) => {
        const fileObj = filesArray[index] || filesArray[0];
        const previewUrl = fileObj.type.startsWith('image/')
          ? URL.createObjectURL(fileObj)
          : '';

        const defaultOpts: OrderItemOptions = {
          copies: globalCopies,
          pageRange: 'ALL',
          paperSize: globalPaperSize,
          orientation: 'PORTRAIT',
          colorMode: globalColorMode,
          duplex: globalDuplex,
        };

        return {
          id: sDoc.id,
          file: fileObj,
          previewUrl,
          pageCount: sDoc.pageCount || 1,
          format: sDoc.format || (fileObj.type.startsWith('image/') ? 'IMAGE' : 'PDF'),
          options: defaultOpts,
          serverDoc: sDoc,
        };
      });

      setDocuments((prev) => [...prev, ...newLocalDocs]);
      toast.success(`Uploaded ${newLocalDocs.length} document(s)`, 'Files Ready');
    } catch (err: any) {
      toast.error(err.message || 'Failed to upload files', 'Upload Error');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // 3. Remove a document
  const handleRemoveDoc = (id: string) => {
    setDocuments((prev) => prev.filter((d) => d.id !== id));
  };

  // 4. Update specific document options
  const handleUpdateDocOption = (id: string, updates: Partial<OrderItemOptions>) => {
    setDocuments((prev) =>
      prev.map((doc) => {
        if (doc.id === id) {
          return {
            ...doc,
            options: { ...doc.options, ...updates },
          };
        }
        return doc;
      })
    );
  };

  // 5. Calculate Price Live
  useEffect(() => {
    if (!station || documents.length === 0) {
      setPricingBreakdown({ subtotalPaise: 0, finalTotalPaise: 0, currency: station?.pricing?.currency || 'INR' });
      return;
    }

    const itemsPayload = documents.map((doc) => ({
      pageCount: doc.pageCount,
      options: doc.options,
    }));

    api
      .calculateOrderPrice(station.id, itemsPayload)
      .then((res) => {
        if (res.pricing) {
          setPricingBreakdown({
            subtotalPaise: res.pricing.subtotalPaise,
            finalTotalPaise: res.pricing.finalTotalPaise,
            currency: res.pricing.currency || 'INR',
          });
        }
      })
      .catch(() => {
        // Fallback local calc
        let subtotal = 0;
        documents.forEach((d) => {
          const rate = d.options.colorMode === 'COLOR' ? station.pricing.colorPerPagePaise : station.pricing.blackWhitePerPagePaise;
          subtotal += rate * d.pageCount * d.options.copies;
        });
        const finalTotal = Math.max(subtotal, station.pricing.minOrderAmountPaise || 0);
        setPricingBreakdown({
          subtotalPaise: subtotal,
          finalTotalPaise: finalTotal,
          currency: station.pricing.currency,
        });
      });
  }, [station, documents]);

  // 6. Submit Order
  const handlePlaceOrder = async () => {
    if (!station) return;
    if (documents.length === 0) {
      toast.warning('Please upload at least one document to print', 'No Documents');
      return;
    }

    setSubmittingOrder(true);
    try {
      const itemsPayload = documents.map((doc) => ({
        id: doc.id,
        fileName: doc.serverDoc?.fileName || doc.file.name,
        originalName: doc.file.name,
        fileSize: doc.file.size,
        mimeType: doc.file.type || 'application/pdf',
        filePath: doc.serverDoc?.filePath,
        pageCount: doc.pageCount,
        downloadToken: doc.serverDoc?.downloadToken,
        options: doc.options,
      }));

      const res = await api.createPrintOrder({
        stationSlug: station.slug,
        stationId: station.id,
        items: itemsPayload,
        paymentMethod,
        customerContact,
        customerNote,
      });

      toast.success(`Order #${res.order.orderNumber} placed! Pickup Code: ${res.order.pickupCode}`, 'Order Confirmed');

      if (onNavigateToOrder) {
        onNavigateToOrder(res.order.id, res.order.customerToken);
      } else {
        // Redirect to tracking page
        window.location.href = `/order/${res.order.id}?token=${res.order.customerToken}`;
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to submit print order', 'Order Error');
    } finally {
      setSubmittingOrder(false);
    }
  };

  if (loadingStation) {
    return (
      <div className="min-h-screen bg-[#0D1117] flex items-center justify-center p-4">
        <div className="flex flex-col items-center gap-3 text-gray-400">
          <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-medium">Connecting to Printer Station...</p>
        </div>
      </div>
    );
  }

  if (stationError || !station) {
    return (
      <div className="min-h-screen bg-[#0D1117] flex items-center justify-center p-4">
        <div className="max-w-md w-full p-6 rounded-2xl bg-[#162032] border border-red-900/50 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-red-950/60 text-red-400 flex items-center justify-center mx-auto border border-red-800/40">
            <AlertCircle className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-white">Printer Station Unavailable</h2>
          <p className="text-xs text-gray-300 leading-relaxed">
            {stationError || 'The requested printing station is inactive or does not exist.'}
          </p>
          <div className="pt-2">
            <Button variant="outline" size="sm" onClick={() => window.location.reload()} leftIcon={<RefreshCw className="w-4 h-4" />}>
              Try Again
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const formatCurrency = (paise: number) => {
    return `₹${(paise / 100).toFixed(2)}`;
  };

  const totalPagesCount = documents.reduce((acc, d) => acc + d.pageCount * d.options.copies, 0);

  return (
    <div className="min-h-screen bg-[#0B0F17] text-white flex flex-col justify-between selection:bg-blue-600 selection:text-white">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-[#111827]/90 backdrop-blur-md border-b border-gray-800 px-4 py-3 sm:px-6">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/20 text-blue-400 flex items-center justify-center border border-blue-500/30">
              <Printer className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-bold text-white tracking-tight">{station.name}</h1>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                    isStationOnline
                      ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/50'
                      : 'bg-amber-950 text-amber-400 border border-amber-800/50'
                  }`}
                >
                  {isStationOnline ? 'Station Online' : 'Queued (Offline)'}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-gray-400 mt-0.5">
                <span>{printer?.name || 'Canon PIXMA MG2570S'}</span>
                {station.location && (
                  <>
                    <span>•</span>
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-gray-500" />
                      {station.location}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="text-right hidden sm:block">
            <span className="text-[11px] text-gray-400">Self-Service QR Printing</span>
            <div className="text-xs font-mono text-blue-400 font-semibold">{station.slug}</div>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="max-w-4xl w-full mx-auto p-4 sm:p-6 space-y-6 flex-1">
        {/* Offline Warning if printer is not online */}
        {!isStationOnline && (
          <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-900/60 text-xs text-amber-300 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold">Station Printer is currently offline or warming up</div>
              <p className="text-gray-300">
                You can still submit your order. It will be safely held in the station queue and printed once the operator activates the gateway.
              </p>
            </div>
          </div>
        )}

        {/* STEP 1: Upload Documents */}
        <Card className="border-gray-800 bg-[#111827]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
              <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-xs flex items-center justify-center font-bold">1</span>
              <span>Upload Your Documents</span>
            </CardTitle>
            <CardDescription className="text-xs text-gray-400">
              Select PDFs, JPG, JPEG, or PNG images to print. Multiple files supported.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <input
              type="file"
              ref={fileInputRef}
              multiple
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={handleFileSelect}
              className="hidden"
              id="station-file-input"
            />

            {/* Drop Zone */}
            <label
              htmlFor="station-file-input"
              className="border-2 border-dashed border-gray-700/80 hover:border-blue-500 rounded-2xl p-6 sm:p-8 text-center cursor-pointer transition-all bg-[#162032]/30 flex flex-col items-center justify-center gap-3"
            >
              <div className="w-12 h-12 rounded-full bg-blue-600/10 text-blue-400 flex items-center justify-center border border-blue-500/20">
                <UploadCloud className="w-6 h-6" />
              </div>
              <div>
                <span className="text-sm font-semibold text-white block">
                  {isUploading ? 'Uploading & Analyzing...' : 'Tap to Choose Files or Drag & Drop'}
                </span>
                <span className="text-xs text-gray-400 block mt-1">
                  Supported formats: PDF, JPG, PNG • Max 50MB per file
                </span>
              </div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600/20 text-blue-300 text-xs font-medium border border-blue-500/30">
                <Plus className="w-3.5 h-3.5" />
                Select Documents
              </div>
            </label>

            {/* Uploaded Documents List */}
            {documents.length > 0 && (
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between text-xs text-gray-400 px-1">
                  <span>Selected Documents ({documents.length})</span>
                  <span>{totalPagesCount} total page(s)</span>
                </div>

                <div className="space-y-2.5">
                  {documents.map((doc, idx) => (
                    <div
                      key={doc.id}
                      className="p-3.5 rounded-xl bg-[#162032] border border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {doc.previewUrl ? (
                          <img
                            src={doc.previewUrl}
                            alt="preview"
                            className="w-11 h-11 object-cover rounded-lg border border-gray-700 shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-lg bg-blue-950/60 text-blue-400 border border-blue-900/40 flex items-center justify-center shrink-0">
                            <FileText className="w-5 h-5" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-white truncate max-w-xs">{doc.file.name}</div>
                          <div className="text-[11px] text-gray-400 mt-0.5">
                            {(doc.file.size / (1024 * 1024)).toFixed(2)} MB •{' '}
                            <span className="text-blue-400 font-medium">{doc.pageCount} page(s)</span>
                          </div>
                        </div>
                      </div>

                      {/* Per-document Options */}
                      <div className="flex items-center gap-2 justify-between sm:justify-end border-t sm:border-t-0 pt-2 sm:pt-0 border-gray-800">
                        <select
                          value={doc.options.colorMode}
                          onChange={(e) => handleUpdateDocOption(doc.id, { colorMode: e.target.value as any })}
                          className="px-2 py-1 bg-[#0F172A] border border-gray-700 rounded-lg text-xs text-white"
                        >
                          <option value="MONOCHROME">B&W ({formatCurrency(station.pricing.blackWhitePerPagePaise)})</option>
                          <option value="COLOR">Color ({formatCurrency(station.pricing.colorPerPagePaise)})</option>
                        </select>

                        <div className="flex items-center gap-1 bg-[#0F172A] border border-gray-700 rounded-lg px-2 py-1">
                          <span className="text-gray-400 text-[11px]">Copies:</span>
                          <input
                            type="number"
                            min="1"
                            max="50"
                            value={doc.options.copies}
                            onChange={(e) =>
                              handleUpdateDocOption(doc.id, { copies: Math.max(1, parseInt(e.target.value, 10) || 1) })
                            }
                            className="w-10 bg-transparent text-center text-xs font-bold text-white focus:outline-none"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveDoc(doc.id)}
                          className="p-1.5 text-gray-400 hover:text-red-400 hover:bg-red-950/40 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* STEP 2: Station Pricing Table & Summary */}
        <Card className="border-gray-800 bg-[#111827]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
              <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-xs flex items-center justify-center font-bold">2</span>
              <span>Pricing & Order Summary</span>
            </CardTitle>
            <CardDescription className="text-xs text-gray-400">
              Clear, transparent pricing configured by this printer station.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Rates Banner */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
              <div className="p-3 rounded-xl bg-[#162032] border border-gray-800">
                <div className="text-gray-400 text-[11px]">Black & White</div>
                <div className="text-base font-bold text-white mt-0.5">
                  {formatCurrency(station.pricing.blackWhitePerPagePaise)}
                  <span className="text-[10px] text-gray-400 font-normal">/page</span>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#162032] border border-gray-800">
                <div className="text-gray-400 text-[11px]">Full Color</div>
                <div className="text-base font-bold text-blue-400 mt-0.5">
                  {formatCurrency(station.pricing.colorPerPagePaise)}
                  <span className="text-[10px] text-gray-400 font-normal">/page</span>
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#162032] border border-gray-800">
                <div className="text-gray-400 text-[11px]">Paper Size</div>
                <div className="text-base font-bold text-emerald-400 mt-0.5">A4 Standard</div>
              </div>
              <div className="p-3 rounded-xl bg-[#162032] border border-gray-800">
                <div className="text-gray-400 text-[11px]">Min Order</div>
                <div className="text-base font-bold text-amber-400 mt-0.5">
                  {formatCurrency(station.pricing.minOrderAmountPaise || 200)}
                </div>
              </div>
            </div>

            {/* Calculations Breakdown */}
            <div className="p-4 rounded-xl bg-[#0F172A] border border-gray-800 space-y-2 text-xs">
              <div className="flex justify-between text-gray-300">
                <span>Total Documents:</span>
                <span className="font-semibold text-white">{documents.length}</span>
              </div>
              <div className="flex justify-between text-gray-300">
                <span>Total Billable Pages:</span>
                <span className="font-semibold text-white">{totalPagesCount}</span>
              </div>
              <div className="border-t border-gray-800 pt-2 flex justify-between items-center">
                <span className="text-sm font-bold text-white">Payable Total:</span>
                <span className="text-lg font-bold text-emerald-400">
                  {formatCurrency(pricingBreakdown.finalTotalPaise)}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* STEP 3: Payment Method & Submit */}
        <Card className="border-gray-800 bg-[#111827]">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
              <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-xs flex items-center justify-center font-bold">3</span>
              <span>Payment & Order Confirmation</span>
            </CardTitle>
            <CardDescription className="text-xs text-gray-400">
              Choose your preferred payment method to receive your pickup code.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Pay at Counter */}
              <div
                onClick={() => setPaymentMethod('PAY_AT_COUNTER')}
                className={`p-4 rounded-xl border cursor-pointer transition-all ${
                  paymentMethod === 'PAY_AT_COUNTER'
                    ? 'border-emerald-500 bg-emerald-950/30 shadow-md ring-1 ring-emerald-500'
                    : 'border-gray-800 bg-[#162032] hover:border-gray-700'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold text-sm text-white">Pay at Counter (Cash/UPI)</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-950 text-emerald-400">
                    RECOMMENDED
                  </span>
                </div>
                <p className="text-xs text-gray-400">
                  Pay directly to the operator when picking up your printouts. Instant order approval.
                </p>
              </div>

              {/* Online Payment */}
              <div
                onClick={() => {
                  if (station.pricing.enableOnlinePayment) {
                    setPaymentMethod('ONLINE_PAYMENT');
                  } else {
                    toast.info('Online payment is not enabled for this station. Please choose Pay at Counter.', 'Pay at Counter');
                  }
                }}
                className={`p-4 rounded-xl border cursor-pointer transition-all ${
                  paymentMethod === 'ONLINE_PAYMENT'
                    ? 'border-blue-500 bg-blue-950/30 shadow-md ring-1 ring-blue-500'
                    : 'border-gray-800 bg-[#162032] opacity-70'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-bold text-sm text-white">Online Payment</span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-gray-800 text-gray-400">
                    {station.pricing.enableOnlinePayment ? 'UPI / CARD' : 'COUNTER ONLY'}
                  </span>
                </div>
                <p className="text-xs text-gray-400">
                  {station.pricing.enableOnlinePayment
                    ? 'Pay securely via UPI, Card, or Net Banking.'
                    : 'Station currently accepts payment at counter.'}
                </p>
              </div>
            </div>

            {/* Optional Customer Contact */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <Input
                label="Your Phone or Name (Optional)"
                placeholder="For pickup identification (e.g. Rahul / 9876543210)"
                value={customerContact}
                onChange={(e) => setCustomerContact(e.target.value)}
              />
              <Input
                label="Special Instructions (Optional)"
                placeholder="e.g. Staple top left, urgent"
                value={customerNote}
                onChange={(e) => setCustomerNote(e.target.value)}
              />
            </div>

            {/* Action Button */}
            <div className="pt-3">
              <Button
                variant="primary"
                size="lg"
                className="w-full text-base font-bold shadow-lg shadow-blue-900/30"
                onClick={handlePlaceOrder}
                disabled={documents.length === 0 || submittingOrder || isUploading}
                isLoading={submittingOrder}
                rightIcon={<ArrowRight className="w-5 h-5" />}
              >
                {documents.length === 0
                  ? 'Upload Document(s) to Continue'
                  : `Place Print Order • ${formatCurrency(pricingBreakdown.finalTotalPaise)}`}
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>

      {/* Footer */}
      <footer className="border-t border-gray-800/80 py-4 px-4 text-center text-xs text-gray-500">
        <div className="max-w-4xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>Powered by PocketPrint Bridge • Secure QR Printing Engine</span>
          <span className="text-gray-400">Documents retained for {station.retentionHours || 24} hours</span>
        </div>
      </footer>
    </div>
  );
};
