import React, { useState, useEffect } from 'react';
import { Device, Printer as PrinterType } from '../types';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  isImageFile,
  isSupportedPrintFile,
  prepareFileForUpload,
  MAX_RELAY_FILE_SIZE_BYTES,
  MAX_RELAY_FILE_SIZE_MB,
} from '../utils/documentFileUtils';
import {
  UploadCloud,
  FileText,
  Image as ImageIcon,
  AlertCircle,
  Smartphone,
  Laptop,
  ArrowRight,
  ShieldCheck,
  Printer,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

export interface PrintDocumentsPageProps {
  devices: Device[];
  printers?: PrinterType[];
  onJobCreated: () => void;
  onNavigateToQueue: () => void;
  onOpenPairing?: () => void;
}

export const PrintDocumentsPage: React.FC<PrintDocumentsPageProps> = ({
  devices,
  printers = [],
  onJobCreated,
  onNavigateToQueue,
  onOpenPairing,
}) => {
  const toast = useToast();
  const { deviceId: myDeviceId } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [preparingFile, setPreparingFile] = useState<boolean>(false);

  // Destination selection can be a printer or a device
  const [selectedDestinationId, setSelectedDestinationId] = useState<string>('');

  const [copies, setCopies] = useState<number>(1);
  const [pageRange, setPageRange] = useState<string>('ALL');
  const [paperSize, setPaperSize] = useState<'A4' | 'LETTER'>('A4');
  const [orientation, setOrientation] = useState<'PORTRAIT' | 'LANDSCAPE'>('PORTRAIT');
  const [colorMode, setColorMode] = useState<'COLOR' | 'MONOCHROME'>('COLOR');
  const [dpi, setDpi] = useState<number>(300);

  const [loading, setLoading] = useState<boolean>(false);
  const [showConfirmModal, setShowConfirmModal] = useState<boolean>(false);

  const preferredMode = (localStorage.getItem('pocketprint_preferred_mode') as any) || 'mode_a';

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Devices not already represented by a registered printer entry
  const printerDeviceIds = new Set(printers.map((p) => p.deviceId));
  const extraDevices = devices.filter((d) => !printerDeviceIds.has(d.id));

  // Check if current selectedDestinationId is valid against live printers or devices
  const isSelectedDestinationValid =
    (selectedDestinationId.startsWith('printer:') && printers.some((p) => `printer:${p.id}` === selectedDestinationId)) ||
    (selectedDestinationId.startsWith('device:') && devices.some((d) => `device:${d.id}` === selectedDestinationId));

  // Auto-select valid destination prioritizing remote paired devices & active gateway mode
  useEffect(() => {
    if (!isSelectedDestinationValid) {
      const remotePrinters = printers.filter((p) => p.deviceId !== myDeviceId);
      const remoteDevices = devices.filter((d) => d.id !== myDeviceId);

      if (preferredMode === 'mode_b') {
        const androidPrn = remotePrinters.find((p) => p.gatewayType === 'ANDROID_USB') || printers.find((p) => p.gatewayType === 'ANDROID_USB');
        const androidDev =
          remoteDevices.find((d) => d.gatewayType === 'ANDROID_USB' || d.roles?.includes('ANDROID_GATEWAY')) ||
          devices.find((d) => d.gatewayType === 'ANDROID_USB' || d.roles?.includes('ANDROID_GATEWAY'));
        if (androidPrn) {
          setSelectedDestinationId(`printer:${androidPrn.id}`);
          return;
        } else if (androidDev) {
          setSelectedDestinationId(`device:${androidDev.id}`);
          return;
        }
      } else if (preferredMode === 'mode_a') {
        const winPrn = remotePrinters.find((p) => p.gatewayType === 'WINDOWS_HOST') || printers.find((p) => p.gatewayType === 'WINDOWS_HOST');
        const winDev =
          remoteDevices.find((d) => d.gatewayType === 'WINDOWS_HOST' || d.roles?.includes('WINDOWS_GATEWAY')) ||
          devices.find((d) => d.gatewayType === 'WINDOWS_HOST' || d.roles?.includes('WINDOWS_GATEWAY'));
        if (winPrn) {
          setSelectedDestinationId(`printer:${winPrn.id}`);
          return;
        } else if (winDev) {
          setSelectedDestinationId(`device:${winDev.id}`);
          return;
        }
      }

      if (remotePrinters.length > 0) {
        setSelectedDestinationId(`printer:${remotePrinters[0].id}`);
      } else if (remoteDevices.length > 0) {
        setSelectedDestinationId(`device:${remoteDevices[0].id}`);
      } else if (printers.length > 0) {
        setSelectedDestinationId(`printer:${printers[0].id}`);
      } else if (devices.length > 0) {
        setSelectedDestinationId(`device:${devices[0].id}`);
      } else {
        setSelectedDestinationId('');
      }
    }
  }, [printers, devices, myDeviceId, isSelectedDestinationValid, preferredMode]);

  // Resolve target details
  let targetName = 'No destination selected';
  let targetGatewayType = 'UNKNOWN';
  let targetDriver = 'Default Driver';

  if (selectedDestinationId.startsWith('printer:')) {
    const pId = selectedDestinationId.replace('printer:', '');
    const p = printers.find((pr) => pr.id === pId);
    if (p) {
      targetName = p.name;
      targetGatewayType = p.gatewayType;
      targetDriver = p.driverIdentifier;
    }
  } else if (selectedDestinationId.startsWith('device:')) {
    const dId = selectedDestinationId.replace('device:', '');
    const d = devices.find((dev) => dev.id === dId);
    if (d) {
      targetName = d.name;
      targetGatewayType =
        d.gatewayType ||
        (d.roles?.includes('WINDOWS_GATEWAY')
          ? 'WINDOWS_HOST'
          : d.roles?.includes('ANDROID_GATEWAY')
          ? 'ANDROID_USB'
          : d.deviceType === 'LAPTOP' || d.deviceType === 'DESKTOP'
          ? 'WINDOWS_HOST'
          : 'ANDROID_USB');
      targetDriver = d.activeBackend;
    }
  }

  const hasValidDestination =
    isSelectedDestinationValid && targetName !== 'No destination selected' && selectedDestinationId !== '';

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || !e.target.files[0]) return;
    const selected = e.target.files[0];

    if (!isSupportedPrintFile(selected)) {
      toast.error('Please select a PDF document or Photo (JPG, PNG, WEBP).', 'Invalid File Type');
      return;
    }

    setPreparingFile(true);
    try {
      const prepared = await prepareFileForUpload(selected);
      const finalFile = prepared.file;

      if (finalFile.size > MAX_RELAY_FILE_SIZE_BYTES) {
        toast.error(
          `File size (${(finalFile.size / (1024 * 1024)).toFixed(2)} MB) exceeds Cloud Relay payload limit (${MAX_RELAY_FILE_SIZE_MB} MB on Vercel). Please select a smaller document.`,
          'File Size Limit Exceeded'
        );
        e.target.value = '';
        setFile(null);
        setPreviewUrl(null);
        return;
      }

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(isImageFile(finalFile) ? URL.createObjectURL(finalFile) : null);
      setFile(finalFile);

      if (prepared.compressed) {
        toast.success(
          `Optimized photo from ${(prepared.originalSize / (1024 * 1024)).toFixed(2)} MB to ${(finalFile.size / (1024 * 1024)).toFixed(2)} MB`,
          'Photo Ready'
        );
      } else {
        toast.info(`Loaded "${finalFile.name}" (${(finalFile.size / (1024 * 1024)).toFixed(2)} MB)`, 'File Ready');
      }
    } finally {
      setPreparingFile(false);
    }
  };

  const handleOpenConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      toast.warning('Please select a PDF document or photo first', 'Missing File');
      return;
    }
    if (file.size > MAX_RELAY_FILE_SIZE_BYTES) {
      toast.error(
        `File size (${(file.size / (1024 * 1024)).toFixed(2)} MB) exceeds Cloud Relay limit (${MAX_RELAY_FILE_SIZE_MB} MB).`,
        'File Too Large'
      );
      return;
    }
    if (!hasValidDestination) {
      toast.warning(
        'No destination gateway or paired device connected. Pair your laptop or phone first.',
        'No Destination Connected'
      );
      return;
    }
    setShowConfirmModal(true);
  };

  const executePrint = async () => {
    if (!file || !hasValidDestination) {
      toast.warning('Cannot dispatch: No active destination gateway/device selected', 'Destination Required');
      return;
    }

    setLoading(true);

    const formData = new FormData();
    formData.append('file', file);

    if (selectedDestinationId.startsWith('printer:')) {
      const pId = selectedDestinationId.replace('printer:', '');
      formData.append('printerId', pId);
      const matchedPrinter = printers.find((p) => p.id === pId);
      if (matchedPrinter?.deviceId) {
        formData.append('deviceId', matchedPrinter.deviceId);
      }
    } else {
      const dId = selectedDestinationId.replace('device:', '');
      formData.append('deviceId', dId);
    }

    formData.append('copies', copies.toString());
    formData.append('pageRange', pageRange);
    formData.append('paperSize', paperSize);
    formData.append('orientation', orientation);
    formData.append('colorMode', colorMode);
    formData.append('dpi', dpi.toString());

    try {
      const res = await api.uploadPrintJob(formData);
      toast.success(`Sent "${file.name}" to ${targetName}! Job ID: ${res.job.id}`, 'Document Dispatched');
      setShowConfirmModal(false);
      setFile(null);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      onJobCreated();
      onNavigateToQueue();
    } catch (err: any) {
      toast.error(err.userFriendlyMessage || err.message || 'Failed to dispatch print job', 'Transmission Error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fadeIn">
      {/* Top Banner */}
      <div>
        <h1 className="text-xl font-bold text-white tracking-tight">Send & Print Document / Photo</h1>
        <p className="text-xs text-gray-400 mt-0.5">
          Send a PDF document or photo (JPG, PNG, WEBP) through Cloud Relay to your paired Windows Laptop or Android Phone.
        </p>
      </div>

      <form onSubmit={handleOpenConfirm} className="space-y-6">
        {/* Step 1: File Upload */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-xs flex items-center justify-center font-bold">1</span>
              <span>Select PDF Document or Photo</span>
            </CardTitle>
            <CardDescription>Supports PDF files and JPG, PNG, or WEBP photos (large photos optimize automatically)</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="border-2 border-dashed border-gray-700/80 rounded-xl p-8 text-center hover:border-blue-500 transition-colors bg-[#162032]/30">
              <input
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp"
                id="pdf-input"
                className="hidden"
                onChange={handleFileChange}
              />
              <label htmlFor="pdf-input" className="cursor-pointer block">
                {preparingFile ? (
                  <div>
                    <UploadCloud className="w-10 h-10 text-blue-400 mx-auto mb-3 animate-pulse" />
                    <span className="text-sm font-semibold text-white block">Preparing file for transfer...</span>
                  </div>
                ) : file ? (
                  <div className="flex flex-col items-center">
                    {previewUrl ? (
                      <img
                        src={previewUrl}
                        alt={file.name}
                        className="max-h-40 rounded-lg border border-gray-700 mb-3 object-contain shadow-md"
                      />
                    ) : (
                      <FileText className="w-10 h-10 text-blue-400 mx-auto mb-3" />
                    )}
                    <div className="text-sm font-bold text-blue-400">{file.name}</div>
                    <div className="text-xs text-gray-400 mt-1 flex items-center gap-1.5">
                      {isImageFile(file) ? <ImageIcon className="w-3.5 h-3.5 text-emerald-400" /> : <FileText className="w-3.5 h-3.5 text-blue-400" />}
                      <span>
                        {(file.size / (1024 * 1024)).toFixed(2)} MB • Verified {isImageFile(file) ? 'Photo' : 'PDF Document'}
                      </span>
                    </div>
                    <span className="inline-block mt-3 px-3 py-1 rounded-md bg-[#1F2937] text-xs text-gray-300 hover:bg-gray-700 transition-colors">
                      Change File
                    </span>
                  </div>
                ) : (
                  <div>
                    <UploadCloud className="w-10 h-10 text-gray-400 mx-auto mb-3" />
                    <span className="text-sm font-semibold text-white block">Drop PDF or Photo here, or click to browse</span>
                    <span className="text-xs text-gray-400 block mt-1">PDF, JPG, PNG, WEBP • Up to {MAX_RELAY_FILE_SIZE_MB} MB</span>
                  </div>
                )}
              </label>
            </div>
          </CardContent>
        </Card>

        {/* Step 2: Destination Gateway & Paired Device */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-xs flex items-center justify-center font-bold">2</span>
              <span>Select Receiving Device / Printer</span>
            </CardTitle>
            <CardDescription>Choose the paired laptop, Android phone, or physical printer to receive this file</CardDescription>
          </CardHeader>
          <CardContent>
            {printers.length === 0 && devices.length === 0 ? (
              <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-900/60 text-xs text-amber-300 space-y-2.5">
                <div className="flex items-center gap-2 font-bold">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>No Gateway or Paired Device Detected in Current Workspace</span>
                </div>
                <p className="text-gray-300 leading-relaxed">
                  Pair your laptop and phone via QR Code or 8-digit PIN, or connect your Canon PIXMA MG2570S gateway first.
                </p>
                {onOpenPairing && (
                  <div className="pt-1">
                    <Button
                      size="xs"
                      variant="outline"
                      type="button"
                      onClick={onOpenPairing}
                      className="border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                    >
                      Connect Device via QR or 8-Digit PIN
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Registered Printers */}
                {printers.map((p) => {
                  const isSelected = selectedDestinationId === `printer:${p.id}`;
                  const isWindows = p.gatewayType === 'WINDOWS_HOST';
                  const isSelf = p.deviceId === myDeviceId;
                  return (
                    <div
                      key={p.id}
                      onClick={() => setSelectedDestinationId(`printer:${p.id}`)}
                      className={`p-4 rounded-xl border cursor-pointer transition-all ${
                        isSelected
                          ? isWindows
                            ? 'border-sky-500 bg-sky-950/30 shadow-md ring-1 ring-sky-500'
                            : 'border-emerald-500 bg-emerald-950/30 shadow-md ring-1 ring-emerald-500'
                          : 'border-gray-800 bg-[#162032]/40 hover:border-gray-700'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          {isWindows ? <Laptop className="w-4 h-4 text-sky-400 shrink-0" /> : <Smartphone className="w-4 h-4 text-emerald-400 shrink-0" />}
                          <span className="font-bold text-sm text-white truncate">{p.name}</span>
                          {isSelf && <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-800 text-gray-300">(This Device)</span>}
                        </div>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0 ${p.isOnline ? 'bg-emerald-950 text-emerald-400' : 'bg-red-950 text-red-400'}`}>
                          {p.isOnline ? 'ONLINE' : 'OFFLINE'}
                        </span>
                      </div>
                      <div className="text-xs text-gray-300 mt-1">
                        Gateway: <span className="text-white font-medium">{isWindows ? 'Mode A: Windows Laptop' : 'Mode B: Android Phone'}</span>
                      </div>
                      <div className="text-[11px] text-gray-400 mt-0.5">
                        Connection: <span className="font-mono text-gray-200">{p.connectionType}</span> • Driver: <span className="text-gray-300">{p.driverIdentifier}</span>
                      </div>
                    </div>
                  );
                })}

                {/* Additional Paired Devices without standalone Printer entries */}
                {extraDevices.map((dev) => {
                  const isSelected = selectedDestinationId === `device:${dev.id}`;
                  const isLaptop = dev.gatewayType === 'WINDOWS_HOST' || dev.roles?.includes('WINDOWS_GATEWAY') || dev.deviceType === 'LAPTOP' || dev.deviceType === 'DESKTOP';
                  const isSelf = dev.id === myDeviceId;
                  return (
                    <div
                      key={dev.id}
                      onClick={() => setSelectedDestinationId(`device:${dev.id}`)}
                      className={`p-4 rounded-xl border cursor-pointer transition-all ${
                        isSelected
                          ? 'border-blue-500 bg-blue-950/30 shadow-md ring-1 ring-blue-500'
                          : 'border-gray-800 bg-[#162032]/40 hover:border-gray-700'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          {isLaptop ? <Laptop className="w-4 h-4 text-sky-400 shrink-0" /> : <Smartphone className="w-4 h-4 text-emerald-400 shrink-0" />}
                          <span className="font-bold text-sm text-white truncate">{dev.name}</span>
                          {isSelf && <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-800 text-gray-300">(This Device)</span>}
                        </div>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0 ${dev.isOnline ? 'bg-emerald-950 text-emerald-400' : 'bg-red-950 text-red-400'}`}>
                          {dev.isOnline ? 'ONLINE' : 'OFFLINE'}
                        </span>
                      </div>
                      <div className="text-xs text-gray-300 mt-1">
                        Role: <span className="text-white font-medium">{dev.printerModel || dev.roles?.[0] || 'Paired Receiver'}</span>
                      </div>
                      <div className="text-[11px] text-gray-400 mt-0.5">
                        Backend: <span className="text-gray-300">{dev.activeBackend}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Step 3: Print Parameters */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-blue-600 text-white text-xs flex items-center justify-center font-bold">3</span>
              <span>Print Parameters</span>
            </CardTitle>
            <CardDescription>Paper, quality, and formatting options</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Input
                label="Number of Copies"
                type="number"
                min={1}
                max={99}
                value={copies}
                onChange={(e) => setCopies(parseInt(e.target.value, 10) || 1)}
              />

              <Input
                label="Page Range"
                type="text"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder="ALL or 1-3 or 2,4"
              />

              <Select
                label="Paper Size"
                value={paperSize}
                onChange={(e) => setPaperSize(e.target.value as any)}
              >
                <option value="A4">A4 (210 x 297 mm)</option>
                <option value="LETTER">US Letter (8.5 x 11 in)</option>
              </Select>

              <Select
                label="Orientation"
                value={orientation}
                onChange={(e) => setOrientation(e.target.value as any)}
              >
                <option value="PORTRAIT">Portrait</option>
                <option value="LANDSCAPE">Landscape</option>
              </Select>

              <Select
                label="Color Mode"
                value={colorMode}
                onChange={(e) => setColorMode(e.target.value as any)}
              >
                <option value="COLOR">Full Color</option>
                <option value="MONOCHROME">Grayscale (Black & White)</option>
              </Select>

              <Select
                label="Target Resolution (DPI)"
                value={dpi.toString()}
                onChange={(e) => setDpi(parseInt(e.target.value, 10))}
              >
                <option value="300">300 DPI (Standard)</option>
                <option value="600">600 DPI (High Resolution)</option>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Action Button */}
        <div className="flex justify-end pt-2">
          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full sm:w-auto px-8"
            disabled={!file || !hasValidDestination || preparingFile || file.size > MAX_RELAY_FILE_SIZE_BYTES}
            rightIcon={<ArrowRight className="w-4 h-4" />}
          >
            {!hasValidDestination
              ? 'Connect Device / Printer First'
              : !file
              ? 'Select a PDF or Photo'
              : 'Review & Send to Device'}
          </Button>
        </div>
      </form>

      {/* Confirmation Modal */}
      <Modal
        isOpen={showConfirmModal}
        onClose={() => setShowConfirmModal(false)}
        title="Confirm Print / Transfer Command"
        description="Verify your file specifications and target receiving device"
      >
        <div className="space-y-4">
          {!hasValidDestination && (
            <div className="p-3 rounded-lg bg-amber-950/40 border border-amber-800/80 text-xs text-amber-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-amber-400" />
              <span>
                No active printer or paired device is connected to receive this file. Please pair your Android phone or Windows laptop first.
              </span>
            </div>
          )}

          <div className="p-4 rounded-xl bg-[#162032] border border-gray-800 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-gray-400">Document:</span>
              <span className="font-bold text-white truncate max-w-[200px]">{file?.name}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">File Size:</span>
              <span className="text-gray-200">{file ? (file.size / (1024 * 1024)).toFixed(2) : 0} MB</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Destination:</span>
              <span className={`font-semibold ${hasValidDestination ? 'text-blue-400' : 'text-amber-400'}`}>
                {targetName}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Gateway Mode:</span>
              <span className="font-semibold text-white">
                {targetGatewayType === 'WINDOWS_HOST' ? 'Mode A: Windows Laptop' : 'Mode B: Android / Paired Device'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Driver / Backend:</span>
              <span className="text-gray-300 font-mono text-[11px]">{targetDriver}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-400">Settings:</span>
              <span className="text-gray-200">
                {copies} copy(ies) • {paperSize} • {orientation} • {colorMode} • {dpi} DPI
              </span>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-blue-950/30 border border-blue-900/60 text-[11px] text-blue-300 flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 flex-shrink-0 mt-0.5 text-blue-400" />
            <span>
              Document will be securely routed over Cloud Relay to your selected device so it can be viewed, downloaded, or printed immediately.
            </span>
          </div>

          <div className="flex justify-end gap-3 pt-3">
            <Button variant="ghost" onClick={() => setShowConfirmModal(false)} disabled={loading}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={executePrint}
              isLoading={loading}
              disabled={loading || !hasValidDestination || !file || file.size > MAX_RELAY_FILE_SIZE_BYTES}
              leftIcon={<Printer className="w-4 h-4" />}
            >
              Confirm & Send
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
