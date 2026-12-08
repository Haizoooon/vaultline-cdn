import { forwardRef, useCallback, useImperativeHandle, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, RotateCcw, X } from 'lucide-react';
import { ApiError, uploadFiles } from '../lib/api';
import { formatBytes } from '../lib/format';
import { useToast } from '../lib/toast';
import type { FileItem } from '../lib/types';
import { Spinner } from './ui';

type Status = 'queued' | 'uploading' | 'done' | 'error' | 'conflict' | 'aborted';

interface QueueItem {
  id: string;
  file: File;
  folderId: string | null;
  progress: number;
  status: Status;
  error?: string;
  overwrite?: boolean;
}

export interface UploaderHandle {
  addFiles: (files: File[], folderId: string | null) => void;
  activeCount: () => number;
}

interface Props {
  onUploaded: (file: FileItem) => void;
  onBatchFinished?: (uploaded: number, failed: number) => void;
}

let counter = 0;

export const Uploader = forwardRef<UploaderHandle, Props>(function Uploader({ onUploaded, onBatchFinished }, ref) {
  const { t } = useTranslation();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const itemsRef = useRef<QueueItem[]>([]);
  const controllers = useRef(new Map<string, AbortController>());
  const active = useRef(0);
  const finalized = useRef(false);
  const toast = useToast();

  const setQueue = useCallback((updater: (current: QueueItem[]) => QueueItem[]) => {
    setItems((current) => {
      const next = updater(current);
      itemsRef.current = next;
      return next;
    });
  }, []);

  const process = useCallback(async () => {
    if (active.current >= 2) return;
    const next = itemsRef.current.find((item) => item.status === 'queued');
    if (!next) {
      if (itemsRef.current.length > 0 && itemsRef.current.every((item) => !['queued', 'uploading'].includes(item.status))) {
        if (!finalized.current) {
          finalized.current = true;
          const uploaded = itemsRef.current.filter((item) => item.status === 'done').length;
          const failed = itemsRef.current.length - uploaded;
          onBatchFinished?.(uploaded, failed);
        }
      }
      return;
    }
    active.current += 1;
    const controller = new AbortController();
    controllers.current.set(next.id, controller);
    setQueue((current) => current.map((item) => (item.id === next.id ? { ...item, status: 'uploading', error: undefined } : item)));

    try {
      const result = await uploadFiles(
        [next.file],
        { folderId: next.folderId, overwrite: next.overwrite },
        (progress) => {
          setQueue((current) => current.map((item) => (item.id === next.id ? { ...item, progress: progress.percent } : item)));
        },
        controller.signal,
      );
      const uploaded = result.files[0] as FileItem | undefined;
      if (uploaded) {
        setQueue((current) =>
          current.map((item) => (item.id === next.id ? { ...item, status: 'done', progress: 100 } : item)),
        );
        onUploaded(uploaded);
      }
      const firstError = result.errors[0];
      if (firstError) {
        setQueue((current) =>
          current.map((item) =>
            item.id === next.id ? { ...item, status: 'error', error: firstError.message } : item,
          ),
        );
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === 'aborted') {
        setQueue((current) => current.map((item) => (item.id === next.id ? { ...item, status: 'aborted' } : item)));
      } else if (error instanceof ApiError && error.code === 'conflict') {
        setQueue((current) =>
          current.map((item) => (item.id === next.id ? { ...item, status: 'conflict', error: error.message } : item)),
        );
      } else {
        const message = error instanceof Error ? error.message : t('Upload failed.');
        setQueue((current) => current.map((item) => (item.id === next.id ? { ...item, status: 'error', error: message } : item)));
        toast.error(t('Upload failed'), `${next.file.name}: ${message}`);
      }
    } finally {
      active.current = Math.max(0, active.current - 1);
      controllers.current.delete(next.id);
      void process();
    }
  }, [onUploaded, onBatchFinished, setQueue, toast, t]);

  useImperativeHandle(
    ref,
    () => ({
      addFiles: (files, folderId) => {
        if (files.length === 0) return;
        finalized.current = false;
        const newItems: QueueItem[] = files.map((file) => ({
          id: `up-${(counter += 1)}`,
          file,
          folderId,
          progress: 0,
          status: 'queued',
        }));
        setQueue((current) => [...current, ...newItems]);
        setCollapsed(false);
        window.setTimeout(() => void process(), 30);
      },
      activeCount: () => itemsRef.current.filter((item) => ['queued', 'uploading'].includes(item.status)).length,
    }),
    [process, setQueue],
  );

  const setRefs = useCallback(() => {
    itemsRef.current = items;
  }, [items]);
  setRefs();

  const retry = (id: string, overwrite: boolean) => {
    finalized.current = false;
    setQueue((current) =>
      current.map((item) =>
        item.id === id ? { ...item, status: 'queued', overwrite, progress: 0, error: undefined } : item,
      ),
    );
    window.setTimeout(() => void process(), 30);
  };

  const cancel = (id: string) => {
    controllers.current.get(id)?.abort();
  };

  if (items.length === 0) return null;

  const activeCount = items.filter((item) => ['queued', 'uploading'].includes(item.status)).length;
  const doneCount = items.filter((item) => item.status === 'done').length;
  const failedCount = items.filter((item) => ['error', 'aborted', 'conflict'].includes(item.status)).length;
  const allFinished = activeCount === 0;

  return createPortal(
    <div className="uploader">
      <div className="uploader-head">
        <div className="row" style={{ gap: 8, minWidth: 0 }}>
          {activeCount > 0 ? (
            <Spinner size={14} />
          ) : failedCount > 0 ? (
            <AlertCircle size={14} style={{ color: 'var(--amber)' }} />
          ) : (
            <CheckCircle2 size={14} style={{ color: 'var(--success)' }} />
          )}
          <span className="uploader-title truncate">
            {activeCount > 0
              ? t('Uploading · {{count}} pending', { count: activeCount })
              : failedCount > 0
                ? t('{{done}} uploaded · {{failed}} pending', { done: doneCount, failed: failedCount })
                : t('{{done}} of {{total}} uploaded', { done: doneCount, total: items.length })}
          </span>
        </div>
        <div className="row" style={{ gap: 2 }}>
          <button className="icon-btn" onClick={() => setCollapsed((value) => !value)} aria-label={collapsed ? t('Expand') : t('Collapse')} style={{ width: 26, height: 26 }}>
            {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          <button
            className="icon-btn"
            onClick={() => setQueue(() => [])}
            disabled={!allFinished}
            title={allFinished ? t('Clear list') : t('Wait until all uploads have finished')}
            aria-label={t('Close upload list')}
            style={{ width: 26, height: 26 }}
          >
            <X size={14} />
          </button>
        </div>
      </div>
      {!collapsed && (
        <div className="uploader-list">
          {items.map((item) => (
            <div className="upload-row" key={item.id}>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 6 }}>
                  <span className="name" title={item.file.name}>
                    {item.file.name}
                  </span>
                  <span className="pct">
                    {item.status === 'uploading'
                      ? `${Math.round(item.progress)} %`
                      : formatBytes(item.file.size)}
                  </span>
                </div>
                {item.status === 'uploading' && (
                  <div className="upload-bar">
                    <span style={{ width: `${item.progress}%` }} />
                  </div>
                )}
                {item.status === 'error' && <div className="tiny danger truncate" title={item.error}>{item.error}</div>}
                {item.status === 'conflict' && (
                  <div className="row" style={{ gap: 6, marginTop: 3 }}>
                    <span className="tiny muted">{t('Already exists.')}</span>
                    <button className="btn btn-sm" style={{ height: 22, fontSize: 10.5, padding: '0 7px' }} onClick={() => retry(item.id, true)}>
                      {t('Replace')}
                    </button>
                    <button className="btn btn-sm" style={{ height: 22, fontSize: 10.5, padding: '0 7px' }} onClick={() => setQueue((current) => current.map((entry) => (entry.id === item.id ? { ...entry, status: 'aborted' } : entry)))}>
                      {t('Skip')}
                    </button>
                  </div>
                )}
              </div>
              {item.status === 'uploading' && (
                <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => cancel(item.id)} title={t('Cancel')} aria-label={t('Cancel upload')}>
                  <X size={13} />
                </button>
              )}
              {item.status === 'done' && <CheckCircle2 size={15} className="status-icon" />}
              {(item.status === 'error' || item.status === 'aborted') && (
                <>
                  <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => retry(item.id, false)} title={t('Retry')} aria-label={t('Retry')}>
                    <RotateCcw size={13} />
                  </button>
                  <AlertCircle size={15} className="status-icon error" />
                </>
              )}
              {item.status === 'conflict' && <AlertCircle size={15} className="status-icon error" style={{ color: 'var(--amber)' }} />}
            </div>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
});
