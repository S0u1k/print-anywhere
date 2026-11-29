import React, { useState, useEffect } from 'react';
import { Device, PrintJob } from '../types';
import { StatusBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { isImageFile } from '../utils/documentFileUtils';
import {
  ListOrdered,
  FileText,
  Image as ImageIcon,
  XCircle,
  RefreshCw,
  Printer,
  Laptop,
  Smartphone,
  Eye,
  Download,
  CheckCircle2,
  Inbox,
} from 'lucide-react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

export interface PrintQueuePageProps {
  jobs: PrintJob[];
  devices?: Device[];
  onRefresh: () => void;
  onNavigateToPrint?: () => void;
}

export const PrintQueuePage: React.FC<PrintQueuePageProps> = ({
  jobs,
  devices = [],
  onRefresh,
  onNavigateToPrint,
}) => {
  const toast = useToast();
  const { deviceId: myDeviceId } = useAuth();
  const [jobToCancel, setJobToCancel] = useState<PrintJob | null>(null);
  const [isCancelling, setIsCancelling] = useState<boolean>(false);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);

  // Preview Modal state
  const [previewJob, setPreviewJob] = useState<PrintJob | null>(null);
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [previewMimeType, setPreviewMimeType] = useState<string>('');

  useEffect(() => {
    return () => {
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    };
  }, [previewObjectUrl]);

  const activeQueue = jobs.filter(
    (j) => !['COMPLETED', 'SIMULATED_COMPLETED', 'FAILED', 'CANCELLED'].includes(j.status)
  );

  const deviceNameMap = new Map(devices.map((d) => [d.id, d.name]));

  const handleConfirmCancel = async () => {
    if (!jobToCancel) return;
    setIsCancelling(true);
    try {
      await api.cancelJob(jobToCancel.id);
      toast.success(`Job "${jobToCancel.originalName}" cancelled successfully`);
      setJobToCancel(null);
      onRefresh();
    } catch (e: any) {
      toast.error(e.message || 'Failed to cancel job');
    } finally {
      setIsCancelling(false);
    }
  };

  const handlePreviewFile = async (job: PrintJob) => {
    setBusyJobId(job.id);
    try {
      const { blob, mimeType } = await api.fetchJobFileBlob(job.id, false);
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      const url = URL.createObjectURL(blob);
      setPreviewObjectUrl(url);
      setPreviewMimeType(mimeType);
      setPreviewJob(job);

      if (['QUEUED', 'DISPATCHED', 'SENT_TO_DEVICE'].includes(job.status)) {
        api.updateJobStatus(job.id, 'RECEIVED_BY_GATEWAY', 25, 'Opened on receiving device').then(onRefresh).catch(() => {});
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to load document preview', 'Preview Error');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleDownloadFile = async (job: PrintJob) => {
    setBusyJobId(job.id);
    try {
      const { blob } = await api.fetchJobFileBlob(job.id, true);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = job.originalName || job.fileName || 'document';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      toast.success(`Downloaded "${job.originalName}"`, 'File Saved');
      if (['QUEUED', 'DISPATCHED', 'SENT_TO_DEVICE'].includes(job.status)) {
        api.updateJobStatus(job.id, 'RECEIVED_BY_GATEWAY', 35, 'Downloaded by paired device').then(onRefresh).catch(() => {});
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to download document', 'Download Error');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleBrowserPrint = async (job: PrintJob) => {
    setBusyJobId(job.id);
    try {
      const { blob, mimeType } = await api.fetchJobFileBlob(job.id, false);
      const blobUrl = URL.createObjectURL(blob);
      const isImg = mimeType.startsWith('image/') || isImageFile({ name: job.originalName, type: mimeType });

      await api.updateJobStatus(job.id, 'PRINTING', 75, 'Print dialog opened on receiving device').catch(() => {});
      onRefresh();

      if (isImg) {
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        document.body.appendChild(iframe);

        const doc = iframe.contentWindow?.document;
        if (doc) {
          doc.open();
          doc.write(`
            <!DOCTYPE html>
            <html>
              <head>
                <title>${job.originalName}</title>
                <style>
                  @page { size: auto; margin: 10mm; }
                  body { margin: 0; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
                  img { max-width: 100%; max-height: 98vh; object-fit: contain; }
                </style>
              </head>
              <body>
                <img src="${blobUrl}" onload="window.focus(); window.print();" />
              </body>
            </html>
          `);
          doc.close();
          setTimeout(() => {
            try {
              document.body.removeChild(iframe);
            } catch {}
            URL.revokeObjectURL(blobUrl);
          }, 60000);
        }
      } else {
        const win = window.open(blobUrl, '_blank');
        if (win) {
          win.addEventListener('load', () => {
            try {
              win.focus();
              win.print();
            } catch {}
          });
        } else {
          // Popup blocked fallback: open inside preview modal
          if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
          setPreviewObjectUrl(blobUrl);
          setPreviewMimeType(mimeType);
          setPreviewJob(job);
          toast.info('Use the print button inside the viewer to print PDF', 'Viewer Opened');
        }
      }
    } catch (err: any) {
      toast.error(err.message || 'Unable to prepare print document', 'Print Error');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleMarkCompleted = async (job: PrintJob) => {
    setBusyJobId(job.id);
    try {
      await api.updateJobStatus(job.id, 'COMPLETED', 100, 'Confirmed received and completed on destination device');
      toast.success(`"${job.originalName}" marked as completed!`, 'Completed');
      if (previewJob?.id === job.id) {
        setPreviewJob(null);
      }
      onRefresh();
    } catch (err: any) {
      toast.error(err.message || 'Failed to update job status', 'Error');
    } finally {
      setBusyJobId(null);
    }
  };

  const getStatusDescription = (job: PrintJob) => {
    const isWindows = job.gatewayType === 'WINDOWS_HOST';
    switch (job.status) {
      case 'QUEUED':
        return 'Ready in Cloud Relay for receiving device...';
      case 'DISPATCHED':
      case 'SENT_TO_DEVICE':
        return isWindows ? 'Dispatched to Windows Laptop...' : 'Dispatched to Paired Phone / Gateway...';
      case 'RECEIVED_BY_GATEWAY':
      case 'RECEIVED_BY_DEVICE':
        return 'File received by destination device (ready to view/print)';
      case 'VALIDATING':
        return 'Validating document & verifying printer readiness...';
      case 'SUBMITTED_TO_PRINTER':
        return isWindows ? 'Submitted to Canon Windows Driver on USB001' : 'Preparing Canon BJL job sequence';
      case 'SPOOLING':
        return 'Spooling document in Windows print queue (USB001)...';
      case 'RENDERING':
        return 'Android PdfRenderer generating 300/600 DPI bitmap swaths...';
      case 'PRINTING':
        return 'Printing in progress on destination device...';
      case 'DATA_ACCEPTED':
      case 'SPOOLER_COMPLETED':
        return 'All document bytes accepted by Canon PIXMA MG2570S';
      default:
        return 'Processing transfer / print job...';
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-2 border-b border-gray-800">
        <div>
          <h1 className="text-xl font-bold text-white tracking-tight">Active Queue & Received Files</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Real-time cross-device delivery queue. View, download, or print incoming PDFs and photos from paired devices.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-950 text-blue-300 border border-blue-800">
            {activeQueue.length} Active {activeQueue.length === 1 ? 'Job' : 'Jobs'}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          >
            Refresh Queue
          </Button>
        </div>
      </div>

      {activeQueue.length === 0 ? (
        <EmptyState
          icon={<ListOrdered className="w-8 h-8" />}
          title="Print & Transfer Queue is Empty"
          description="Send a PDF document or photo from a paired device and it will appear here instantaneously for preview, download, or printing."
          actionLabel={onNavigateToPrint ? 'Send / Print Document' : undefined}
          onAction={onNavigateToPrint}
        />
      ) : (
        <div className="space-y-4">
          {activeQueue.map((job) => {
            const isWindows = job.gatewayType === 'WINDOWS_HOST';
            const isIncomingToThisDevice = Boolean(myDeviceId && job.deviceId === myDeviceId);
            const isImg = isImageFile({ name: job.originalName, type: job.mimeType });
            const targetDeviceName = deviceNameMap.get(job.deviceId) || (isWindows ? 'Windows Laptop' : 'Paired Device');
            const isBusy = busyJobId === job.id;

            return (
              <Card
                key={job.id}
                className={`p-5 space-y-4 transition-colors ${
                  isIncomingToThisDevice
                    ? 'border-emerald-500/50 bg-emerald-950/15 hover:border-emerald-400'
                    : 'hover:border-gray-700'
                }`}
              >
                <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 border ${isImg ? 'bg-emerald-600/15 text-emerald-400 border-emerald-500/30' : 'bg-blue-600/15 text-blue-400 border-blue-500/30'}`}>
                      {isImg ? <ImageIcon className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-white truncate max-w-[260px]">{job.originalName}</h3>
                        {isIncomingToThisDevice && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                            <Inbox className="w-3 h-3" />
                            Incoming for This Device
                          </span>
                        )}
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${isWindows ? 'bg-sky-950 text-sky-300 border border-sky-800' : 'bg-emerald-950 text-emerald-300 border border-emerald-800'}`}>
                          {isWindows ? <Laptop className="w-3 h-3" /> : <Smartphone className="w-3 h-3" />}
                          To: {targetDeviceName}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400 mt-1">
                        <span className="font-mono text-[11px] text-gray-500">ID: {job.id}</span>
                        <span>•</span>
                        <span>{(job.fileSize / 1024).toFixed(1)} KB</span>
                        <span>•</span>
                        <span>
                          {job.options.copies} {job.options.copies === 1 ? 'copy' : 'copies'}
                        </span>
                        <span>•</span>
                        <span>
                          {job.options.paperSize} ({job.options.colorMode})
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-start lg:justify-end">
                    <StatusBadge status={job.status} isSimulated={job.isSimulated} />
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={isBusy}
                      onClick={() => handlePreviewFile(job)}
                      leftIcon={<Eye className="w-3.5 h-3.5" />}
                    >
                      View
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={isBusy}
                      onClick={() => handleDownloadFile(job)}
                      leftIcon={<Download className="w-3.5 h-3.5" />}
                    >
                      Save
                    </Button>
                    <Button
                      variant="primary"
                      size="xs"
                      disabled={isBusy}
                      onClick={() => handleBrowserPrint(job)}
                      leftIcon={<Printer className="w-3.5 h-3.5" />}
                    >
                      Print
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={isBusy}
                      onClick={() => handleMarkCompleted(job)}
                      leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                    >
                      Done
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="text-red-400 hover:text-red-300 hover:bg-red-950/40"
                      onClick={() => setJobToCancel(job)}
                      leftIcon={<XCircle className="w-3.5 h-3.5" />}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>

                {/* Progress Bar & Substage */}
                <div className="space-y-2 pt-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-gray-300 font-medium">
                      {getStatusDescription(job)}
                    </span>
                    <span className="text-white font-mono font-bold">{job.progressPercent}%</span>
                  </div>
                  <div className="w-full bg-[#162032] rounded-full h-2.5 overflow-hidden border border-gray-800">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ease-out shadow-sm ${isWindows ? 'bg-sky-500 shadow-sky-500' : 'bg-emerald-500 shadow-emerald-500'}`}
                      style={{ width: `${Math.max(5, job.progressPercent)}%` }}
                    />
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Document / Photo Preview Modal */}
      {previewJob && previewObjectUrl && (
        <Modal
          isOpen={!!previewJob}
          onClose={() => {
            setPreviewJob(null);
            if (previewObjectUrl) {
              URL.revokeObjectURL(previewObjectUrl);
              setPreviewObjectUrl(null);
            }
          }}
          title={previewJob.originalName}
          description={`${(previewJob.fileSize / 1024).toFixed(1)} KB • ${previewJob.options.copies} copy(ies) • ${previewJob.options.paperSize}`}
          footer={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => handleDownloadFile(previewJob)} leftIcon={<Download className="w-3.5 h-3.5" />}>
                Download
              </Button>
              <Button variant="primary" size="sm" onClick={() => handleBrowserPrint(previewJob)} leftIcon={<Printer className="w-3.5 h-3.5" />}>
                Print Now
              </Button>
              <Button variant="secondary" size="sm" onClick={() => handleMarkCompleted(previewJob)} leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}>
                Mark Completed
              </Button>
            </div>
          }
        >
          <div className="bg-neutral-950 rounded-xl border border-gray-800 p-2 flex items-center justify-center max-h-[65vh] overflow-auto">
            {previewMimeType.startsWith('image/') || isImageFile({ name: previewJob.originalName, type: previewMimeType }) ? (
              <img
                src={previewObjectUrl}
                alt={previewJob.originalName}
                className="max-w-full max-h-[60vh] object-contain rounded-lg"
              />
            ) : (
              <iframe
                src={previewObjectUrl}
                title={previewJob.originalName}
                className="w-full h-[60vh] rounded-lg bg-white"
              />
            )}
          </div>
        </Modal>
      )}

      {/* Cancel Confirmation Dialog */}
      {jobToCancel && (
        <ConfirmDialog
          isOpen={!!jobToCancel}
          onClose={() => setJobToCancel(null)}
          onConfirm={handleConfirmCancel}
          title="Cancel Print Job"
          message={`Are you sure you want to cancel print job "${jobToCancel.originalName}"? Any partially spooled data will be halted.`}
          confirmLabel="Cancel Job"
          variant="danger"
          isLoading={isCancelling}
        />
      )}
    </div>
  );
};
