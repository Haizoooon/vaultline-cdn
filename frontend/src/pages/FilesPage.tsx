import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  ChevronRight,
  Download,
  Eye,
  FilePlus2,
  Folder,
  FolderPlus,
  Grid2X2,
  Info,
  List,
  Move,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyText, fileTypeLabel, formatBytes, formatDateTime, formatNumber, formatTtl, relativeTime } from '../lib/format';
import { useToast } from '../lib/toast';
import type { FileItem, Folder as FolderType } from '../lib/types';
import {
  ActionMenu,
  Button,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  ErrorBox,
  FileTypeIcon,
  Modal,
  PageHeader,
  Spinner,
  Thumb,
  Toggle,
} from '../components/ui';
import { Uploader, type UploaderHandle } from '../components/Uploader';

const PREVIEWABLE = (file: FileItem) =>
  file.category === 'image' ||
  file.category === 'video' ||
  file.category === 'audio' ||
  file.mimeType === 'application/pdf' ||
  file.mimeType.startsWith('text/plain');

const SORT_OPTIONS = [
  { value: 'created_at:desc', label: 'Newest first' },
  { value: 'created_at:asc', label: 'Oldest first' },
  { value: 'name:asc', label: 'Name A–Z' },
  { value: 'name:desc', label: 'Name Z–A' },
  { value: 'size:desc', label: 'Largest first' },
  { value: 'size:asc', label: 'Smallest first' },
];

function folderOptions(folders: FolderType[], exclude?: FolderType | null) {
  return folders
    .filter((folder) => {
      if (!exclude) return true;
      return folder.id !== exclude.id && !folder.path.startsWith(`${exclude.path}/`);
    })
    .sort((a, b) => a.path.localeCompare(b.path, 'de'));
}

export function FilesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const folderId = params.get('folderId');
  const q = params.get('q') ?? '';
  const sort = params.get('sort') ?? 'created_at';
  const order = params.get('order') ?? 'desc';
  const [searchInput, setSearchInput] = useState(q);
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('vaultline-view') === 'list' ? 'list' : 'grid'));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dragActive, setDragActive] = useState(false);
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploaderRef = useRef<UploaderHandle>(null);

  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [detailsFile, setDetailsFile] = useState<FileItem | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ type: 'file' | 'folder'; item: FileItem | FolderType } | null>(null);
  const [moveTarget, setMoveTarget] = useState<{ type: 'file' | 'folder'; item: FileItem | FolderType } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ type: 'file' | 'folder'; item: FileItem | FolderType } | null>(null);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [purgeTarget, setPurgeTarget] = useState<FileItem | null>(null);

  const browse = useQuery({
    queryKey: ['browse', folderId, q, sort, order],
    queryFn: () => api.browse({ folderId, q, sort, order, limit: 200 }),
  });
  const folders = useQuery({ queryKey: ['folders'], queryFn: api.folders });

  useEffect(() => {
    setSearchInput(q);
  }, [q]);

  useEffect(() => {
    if (searchInput === q) return;
    const timer = window.setTimeout(() => {
      setParams((current) => {
        const next = new URLSearchParams(current);
        if (searchInput.trim()) next.set('q', searchInput.trim());
        else next.delete('q');
        return next;
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [searchInput, q, setParams]);

  useEffect(() => {
    setSelected(new Set());
  }, [folderId, q]);

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['browse'] });
    void queryClient.invalidateQueries({ queryKey: ['folders'] });
    void queryClient.invalidateQueries({ queryKey: ['stats'] });
  }, [queryClient]);

  const onUploaded = useCallback(
    (_file: FileItem) => {
      invalidate();
    },
    [invalidate],
  );

  const onBatchFinished = useCallback(
    (uploaded: number, failed: number) => {
      invalidate();
      if (uploaded > 0) {
        toast.success(
          t(uploaded === 1 ? '{{count}} file uploaded' : '{{count}} files uploaded', { count: uploaded }),
        );
      }
      if (failed > 0) {
        toast.error(
          t(failed === 1 ? '{{count}} upload did not finish' : '{{count}} uploads did not finish', { count: failed }),
        );
      }
    },
    [invalidate, toast, t],
  );

  const navigateFolder = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('folderId', id);
    else next.delete('folderId');
    next.delete('q');
    setParams(next);
    setSearchInput('');
  };

  const updateSort = (value: string) => {
    const [nextSort, nextOrder] = value.split(':');
    const next = new URLSearchParams(params);
    next.set('sort', nextSort ?? 'created_at');
    next.set('order', nextOrder ?? 'desc');
    setParams(next);
  };

  const changeView = (nextView: 'grid' | 'list') => {
    setView(nextView);
    localStorage.setItem('vaultline-view', nextView);
  };

  const handleFiles = (fileList: FileList | File[] | null) => {
    if (!fileList) return;
    const files = Array.from(fileList).filter((file) => file.size > 0 || file.name);
    if (files.length === 0) return;
    uploaderRef.current?.addFiles(files, folderId);
  };

  const toggleSelected = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const copyUrl = async (file: FileItem) => {
    const ok = await copyText(file.url);
    if (ok) toast.success(t('URL copied'), file.isPublic ? t('Public CDN URL copied to clipboard.') : t('Signed URL – expires automatically.'));
    else toast.error(t('Copy failed'));
  };

  const bulkDelete = async () => {
    const ids = [...selected];
    let failed = 0;
    await Promise.all(
      ids.map(async (id) => {
        try {
          await api.deleteFile(id);
        } catch {
          failed += 1;
        }
      }),
    );
    setBulkDeleteOpen(false);
    setSelected(new Set());
    invalidate();
    if (failed) toast.error(t('{{count}} file(s) could not be deleted', { count: failed }));
    else toast.success(t('{{count}} file(s) deleted', { count: ids.length }));
  };

  const data = browse.data;
  const foldersList = data?.folders ?? [];
  const files = data?.files ?? [];
  const moveFolders = folders.data?.folders ?? [];
  const hasUpload = can('files:write');
  const hasFolders = can('folders:write');
  const hasDelete = can('files:delete');
  const sortValue = `${sort}:${order}`;

  return (
    <div
      className="page-fade"
      onDragEnter={(event) => {
        if (!event.dataTransfer?.types.includes('Files')) return;
        dragDepth.current += 1;
        setDragActive(true);
      }}
      onDragOver={(event) => {
        if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragActive(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragActive(false);
        if (hasUpload) handleFiles(event.dataTransfer.files);
      }}
    >
      <PageHeader
        title={t('Files')}
        subtitle={t('Structure, versions and public URLs – all in one place.')}
        actions={
          <>
            <button className="btn btn-sm" onClick={() => { void browse.refetch(); void folders.refetch(); }} disabled={browse.isFetching}>
              <RefreshCw className={browse.isFetching ? 'spin' : ''} />
            </button>
            {hasFolders && (
              <Button className="btn-sm" onClick={() => setCreateFolderOpen(true)}>
                <FolderPlus /> {t('New folder')}
              </Button>
            )}
            {hasUpload && (
              <Button className="btn-primary btn-sm" onClick={() => fileInputRef.current?.click()}>
                <Upload /> {t('Upload')}
              </Button>
            )}
          </>
        }
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(event) => {
          handleFiles(event.target.files);
          event.target.value = '';
        }}
      />

      <div className="file-toolbar">
        <div className="crumbs grow">
          {q ? (
            <>
              <button className="crumb" onClick={() => navigateFolder(null)}>{t('All files')}</button>
              <ChevronRight size={13} className="crumb-sep" />
              <span className="crumb current">{t('Search: “{{query}}”', { query: q })}</span>
            </>
          ) : (
            (data?.breadcrumbs ?? [{ id: null, name: 'All files', path: '' }]).map((crumb, index, list) => (
              <span key={crumb.id ?? 'root'} className="row" style={{ gap: 5 }}>
                <button className={`crumb ${index === list.length - 1 ? 'current' : ''}`} onClick={() => navigateFolder(crumb.id)}>
                  {index === 0 && <Folder size={13} style={{ opacity: 0.6 }} />}
                  {crumb.id === null ? t('All files') : crumb.name}
                </button>
                {index < list.length - 1 && <ChevronRight size={13} className="crumb-sep" />}
              </span>
            ))
          )}
        </div>

        <div className="input-icon search">
          <Search />
          <input
            className="input"
            placeholder={t('Search files…')}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          {searchInput && (
            <button
              className="icon-btn"
              style={{ position: 'absolute', right: 3, top: '50%', transform: 'translateY(-50%)', width: 28, height: 28 }}
              onClick={() => setSearchInput('')}
              aria-label={t('Clear search')}
            >
              <X size={13} />
            </button>
          )}
        </div>

        <select className="select" style={{ width: 170, height: 34 }} value={sortValue} onChange={(event) => updateSort(event.target.value)} aria-label={t('Sort')}>
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(option.label)}
            </option>
          ))}
        </select>

        <div className="segmented">
          <button className={view === 'grid' ? 'active' : ''} onClick={() => changeView('grid')} title={t('Grid view')} aria-label={t('Grid view')}>
            <Grid2X2 size={14} />
          </button>
          <button className={view === 'list' ? 'active' : ''} onClick={() => changeView('list')} title={t('List view')} aria-label={t('List view')}>
            <List size={14} />
          </button>
        </div>
      </div>

      {browse.isError && (
        <ErrorBox message={browse.error instanceof Error ? browse.error.message : t('Files could not be loaded.')} />
      )}

      {browse.isLoading ? (
        <div className="center" style={{ height: 320 }}>
          <Spinner size={24} />
        </div>
      ) : (
        <>
          {!q && foldersList.length > 0 && (
            <div style={{ marginBottom: 18 }}>
              <div className="row-between" style={{ marginBottom: 9 }}>
                <span className="tiny muted">{t('Folders')}</span>
                <span className="tiny muted">{foldersList.length}</span>
              </div>
              <div className="folder-grid">
                {foldersList.map((folder) => (
                  <div key={folder.id} className="folder-card" role="button" tabIndex={0} onClick={() => navigateFolder(folder.id)} onKeyDown={(event) => event.key === 'Enter' && navigateFolder(folder.id)}>
                    <span className="folder-icon"><Folder /></span>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="folder-name" style={{ display: 'block' }}>{folder.name}</span>
                      <span className="folder-meta">
                        {t(folder.fileCount === 1 ? '{{count}} file' : '{{count}} files', { count: folder.fileCount })} · {formatBytes(folder.totalSize)}
                      </span>
                    </span>
                    {hasFolders && (
                      <div onClick={(event) => event.stopPropagation()}>
                        <ActionMenu
                          actions={[
                            { label: t('Rename'), icon: <Pencil />, onClick: () => setRenameTarget({ type: 'folder', item: folder }) },
                            { label: t('Move'), icon: <Move />, onClick: () => setMoveTarget({ type: 'folder', item: folder }), disabled: !hasFolders },
                            { label: t('Delete'), icon: <Trash2 />, danger: true, separatorBefore: true, onClick: () => setDeleteTarget({ type: 'folder', item: folder }) },
                          ]}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {files.length === 0 && foldersList.length === 0 ? (
            <div className="panel">
              {dragActive ? (
                <div className="dropzone" style={{ margin: 18, borderColor: 'var(--accent)' }}>
                  {t('Drop files here')}
                </div>
              ) : (
                <EmptyState
                  icon={q ? <Search /> : <FilePlus2 />}
                  title={q ? t('No results') : t('This folder is empty')}
                  description={
                    q
                      ? t('No files found for “{{query}}”. Adjust the search term or search across the entire CDN.', { query: q })
                      : hasUpload
                        ? t('Drag files into this window or choose them with the upload button.')
                        : t('There are no files in this folder yet.')
                  }
                  action={
                    hasUpload && !q ? (
                      <Button className="btn-primary" onClick={() => fileInputRef.current?.click()}>
                        <Upload /> {t('Choose files')}
                      </Button>
                    ) : q ? (
                      <Button onClick={() => setSearchInput('')}>{t('Reset search')}</Button>
                    ) : undefined
                  }
                />
              )}
            </div>
          ) : view === 'grid' ? (
            <div className="files-grid">
              {files.map((file) => (
                <div key={file.id} className={`file-card ${selected.has(file.id) ? 'selected' : ''}`}>
                  <div className="file-thumb" onClick={() => (PREVIEWABLE(file) ? setPreviewFile(file) : setDetailsFile(file))}>
                    {file.hasThumbnail && file.thumbnailUrl ? (
                      <Thumb url={file.thumbnailUrl} category={file.category} size={30} alt={file.name} />
                    ) : (
                      <FileTypeIcon category={file.category} size={30} />
                    )}
                    <span className="file-card-badges">
                      {!file.isPublic && <span className="badge neutral">{t('Private')}</span>}
                      {file.cacheTtl !== null && <span className="badge accent">TTL</span>}
                    </span>
                    <span className="file-check">
                      <input
                        type="checkbox"
                        checked={selected.has(file.id)}
                        onChange={() => toggleSelected(file.id)}
                        onClick={(event) => event.stopPropagation()}
                        aria-label={t('Select {{name}}', { name: file.name })}
                      />
                    </span>
                  </div>
                  <div className="file-info">
                    <div className="row" style={{ gap: 6 }}>
                      <span className="file-name grow" title={file.name}>{file.name}</span>
                      <ActionMenu
                        actions={[
                          { label: PREVIEWABLE(file) ? t('Preview') : t('Details'), icon: <Eye />, onClick: () => (PREVIEWABLE(file) ? setPreviewFile(file) : setDetailsFile(file)) },
                          { label: t('Copy URL'), icon: <Download />, onClick: () => void copyUrl(file) },
                          { label: t('Details & cache'), icon: <Info />, onClick: () => setDetailsFile(file) },
                          ...(hasUpload ? [{ label: t('Rename'), icon: <Pencil />, onClick: () => setRenameTarget({ type: 'file', item: file }) }] : []),
                          ...(hasUpload ? [{ label: t('Move'), icon: <Move />, onClick: () => setMoveTarget({ type: 'file', item: file }) }] : []),
                          ...(hasUpload ? [{ label: t('Purge cache'), icon: <Zap />, onClick: () => setPurgeTarget(file), separatorBefore: true }] : []),
                          ...(hasDelete ? [{ label: t('Delete'), icon: <Trash2 />, danger: true, onClick: () => setDeleteTarget({ type: 'file', item: file }), separatorBefore: true }] : []),
                        ]}
                      />
                    </div>
                    <div className="file-meta">
                      <span className="mono" style={{ fontSize: 10 }}>{fileTypeLabel(file.mimeType, file.extension)}</span>
                      <span>·</span>
                      <span>{formatBytes(file.size)}</span>
                      <span>·</span>
                      <span>{relativeTime(file.createdAt)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="file-list">
              {files.map((file) => (
                <div key={file.id} className="file-list-row" onDoubleClick={() => PREVIEWABLE(file) && setPreviewFile(file)}>
                  <input
                    type="checkbox"
                    checked={selected.has(file.id)}
                    onChange={() => toggleSelected(file.id)}
                    aria-label={t('Select {{name}}', { name: file.name })}
                    style={{ accentColor: 'var(--accent)' }}
                  />
                  <span className="file-list-thumb" onClick={() => PREVIEWABLE(file) && setPreviewFile(file)} style={{ cursor: 'pointer' }}>
                    {file.hasThumbnail && file.thumbnailUrl ? (
                      <Thumb url={file.thumbnailUrl} category={file.category} size={16} />
                    ) : (
                      <FileTypeIcon category={file.category} size={16} />
                    )}
                  </span>
                  <span className="file-list-name">
                    <span className="file-name" style={{ display: 'block' }}>{file.name}</span>
                    <span className="tiny muted truncate" style={{ display: 'block' }}>{file.path}</span>
                  </span>
                  <span className="file-list-meta">
                    {!file.isPublic && <span className="badge neutral">{t('Private')}</span>}
                    <span className="hide-sm">{fileTypeLabel(file.mimeType, file.extension)}</span>
                    <span>{formatBytes(file.size)}</span>
                    <span className="hide-sm">{relativeTime(file.createdAt)}</span>
                  </span>
                  <ActionMenu
                    actions={[
                      ...(PREVIEWABLE(file) ? [{ label: t('Preview'), icon: <Eye />, onClick: () => setPreviewFile(file) }] : []),
                      { label: t('Copy URL'), icon: <Download />, onClick: () => void copyUrl(file) },
                      { label: t('Details & cache'), icon: <Info />, onClick: () => setDetailsFile(file) },
                      ...(hasUpload ? [{ label: t('Rename'), icon: <Pencil />, onClick: () => setRenameTarget({ type: 'file', item: file }) }] : []),
                      ...(hasUpload ? [{ label: t('Move'), icon: <Move />, onClick: () => setMoveTarget({ type: 'file', item: file }) }] : []),
                      ...(hasDelete ? [{ label: t('Delete'), icon: <Trash2 />, danger: true, onClick: () => setDeleteTarget({ type: 'file', item: file }), separatorBefore: true }] : []),
                    ]}
                  />
                </div>
              ))}
            </div>
          )}

          <div className="row" style={{ marginTop: 10, justifyContent: 'space-between' }}>
            <span className="tiny muted">
              {q
                ? t((data?.total ?? 0) === 1 ? '{{count}} result' : '{{count}} results', { count: data?.total ?? 0 })
                : `${t(files.length === 1 ? '{{count}} file' : '{{count}} files', { count: files.length })} · ${t(foldersList.length === 1 ? '{{count}} folder' : '{{count}} folders', { count: foldersList.length })}`}
            </span>
            {data && data.total > files.length && (
              <span className="tiny muted">{t('Narrow down further results with search')}</span>
            )}
          </div>
        </>
      )}

      {selected.size > 0 && (
        <div className="action-bar">
          <span style={{ fontSize: 12.5 }}>{t('{{count}} selected', { count: selected.size })}</span>
          {hasDelete && (
            <button className="btn btn-sm" onClick={() => setBulkDeleteOpen(true)}>
              <Trash2 /> {t('Delete')}
            </button>
          )}
          <button className="btn btn-sm" onClick={() => setSelected(new Set())}>
            {t('Clear selection')}
          </button>
        </div>
      )}

      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-card">
            <Upload size={28} style={{ color: 'var(--accent)', marginBottom: 10 }} />
            <div style={{ fontSize: 16, fontWeight: 600 }}>{t('Drop files')}</div>
            <div className="muted small" style={{ marginTop: 4 }}>
              {t('Destination: {{target}}', { target: q ? t('Root directory') : data?.folder?.path || t('All files') })}
            </div>
          </div>
        </div>
      )}

      <Uploader ref={uploaderRef} onUploaded={onUploaded} onBatchFinished={onBatchFinished} />

      {previewFile && <PreviewModal file={previewFile} onClose={() => setPreviewFile(null)} onCopy={() => void copyUrl(previewFile)} />}

      {renameTarget && (
        <RenameModal
          target={renameTarget}
          onClose={() => setRenameTarget(null)}
          onDone={() => {
            setRenameTarget(null);
            invalidate();
          }}
        />
      )}

      {moveTarget && (
        <MoveModal
          target={moveTarget}
          folders={folderOptions(moveFolders, moveTarget.type === 'folder' ? (moveTarget.item as FolderType) : null)}
          onClose={() => setMoveTarget(null)}
          onDone={() => {
            setMoveTarget(null);
            invalidate();
          }}
        />
      )}

      {detailsFile && (
        <DetailsModal
          file={detailsFile}
          onClose={() => setDetailsFile(null)}
          onSaved={(updated) => {
            setDetailsFile(updated);
            invalidate();
          }}
          onPurge={() => {
            setPurgeTarget(detailsFile);
            setDetailsFile(null);
          }}
          onCopy={() => void copyUrl(detailsFile)}
        />
      )}

      {createFolderOpen && (
        <CreateFolderModal
          parentId={folderId}
          parentName={data?.folder?.name ?? t('All files')}
          onClose={() => setCreateFolderOpen(false)}
          onDone={() => {
            setCreateFolderOpen(false);
            invalidate();
          }}
        />
      )}

      {deleteTarget && (
        <DeleteModal
          target={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDone={() => {
            setDeleteTarget(null);
            invalidate();
          }}
        />
      )}

      {bulkDeleteOpen && (
        <ConfirmDialog
          title={t(selected.size === 1 ? 'Delete {{count}} file?' : 'Delete {{count}} files?', { count: selected.size })}
          message={t('The files will be permanently removed from the origin. Public URLs will return 404 afterwards. Access statistics are retained.')}
          confirmLabel={t('Delete permanently')}
          danger
          onConfirm={() => void bulkDelete()}
          onClose={() => setBulkDeleteOpen(false)}
        />
      )}

      {purgeTarget && (
        <ConfirmDialog
          title={t('Purge cache')}
          message={
            <>
              {t('All generated variants and thumbnails of')} <strong>{purgeTarget.name}</strong>{' '}
              {t('are discarded and regenerated. ETag and Last-Modified change, so clients revalidate the file.')}
            </>
          }
          confirmLabel={t('Run purge')}
          onConfirm={async () => {
            try {
              await api.purgeFile(purgeTarget.id);
              invalidate();
              toast.success(t('Cache purged'), purgeTarget.name);
            } catch (error) {
              toast.error(t('Purge failed'), error instanceof Error ? error.message : undefined);
            } finally {
              setPurgeTarget(null);
            }
          }}
          onClose={() => setPurgeTarget(null)}
        />
      )}
    </div>
  );
}

function PreviewModal({ file, onClose, onCopy }: { file: FileItem; onClose: () => void; onCopy: () => void }) {
  const { t } = useTranslation();
  const url = `/api/v1/files/${file.id}/preview`;
  return (
    <Modal
      title={file.name}
      subtitle={`${fileTypeLabel(file.mimeType, file.extension)} · ${formatBytes(file.size)}${file.width ? ` · ${file.width} × ${file.height}` : ''}`}
      onClose={onClose}
      size="wide"
      footer={
        <>
          <Button onClick={onCopy}>
            <Download /> {t('Copy URL')}
          </Button>
          <a className="btn btn-primary" href={file.downloadUrl} download>
            <Download /> {t('Download')}
          </a>
        </>
      }
    >
      <div className="preview-body">
        {file.category === 'image' && <img src={url} alt={file.name} />}
        {file.category === 'video' && <video src={url} controls preload="metadata" />}
        {file.category === 'audio' && <audio src={url} controls preload="metadata" />}
        {file.mimeType === 'application/pdf' && <iframe src={url} title={file.name} />}
        {file.mimeType.startsWith('text/plain') && <TextPreview url={url} />}
      </div>
      <div className="row" style={{ marginTop: 12, gap: 14, flexWrap: 'wrap' }}>
        {!file.isPublic && <span className="badge warn">{t('Signed URL')}</span>}
        <span className="tiny muted">
          {t('Path')} <code>/{file.path}</code>
        </span>
      </div>
    </Modal>
  );
}

function TextPreview({ url }: { url: string }) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch(url, { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      })
      .then((value) => setText(value.slice(0, 200_000)))
      .catch((err: Error) => setError(err.message));
  }, [url]);
  if (error) return <div className="preview-loading">{t('Preview unavailable: {{error}}', { error })}</div>;
  if (text === null) return <div className="preview-loading"><Spinner /> {t('Loading preview…')}</div>;
  return (
    <pre
      style={{
        margin: 0,
        padding: 18,
        width: '100%',
        maxHeight: '62vh',
        overflow: 'auto',
        fontFamily: 'var(--font-mono)',
        fontSize: 11.5,
        lineHeight: 1.6,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      }}
    >
      {text}
    </pre>
  );
}

function RenameModal({
  target,
  onClose,
  onDone,
}: {
  target: { type: 'file' | 'folder'; item: FileItem | FolderType };
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(target.item.name);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      if (target.type === 'file') await api.updateFile(target.item.id, { name });
      else await api.updateFolder(target.item.id, { name });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Rename failed.'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title={target.type === 'file' ? t('Rename file') : t('Rename folder')}
      subtitle={t('Keep the file extension so the MIME type stays correct.')}
      onClose={onClose}
      size="narrow"
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
          <Button className="btn-primary" onClick={() => void submit()} loading={saving}>{t('Save')}</Button>
        </>
      }
    >
      {error && <ErrorBox message={error} />}
      <div className="field" style={{ marginTop: error ? 14 : 0 }}>
        <label className="label">{t('New name')}</label>
        <input className="input" value={name} onChange={(event) => setName(event.target.value)} autoFocus onKeyDown={(event) => event.key === 'Enter' && void submit()} />
        <span className="hint">{t('Path: /{{path}}', { path: target.item.path })}</span>
      </div>
    </Modal>
  );
}

function MoveModal({
  target,
  folders,
  onClose,
  onDone,
}: {
  target: { type: 'file' | 'folder'; item: FileItem | FolderType };
  folders: FolderType[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const currentParent = target.type === 'file' ? (target.item as FileItem).folderId : (target.item as FolderType).parentId;
  const [folderId, setFolderId] = useState<string | null>(currentParent ?? null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      if (target.type === 'file') await api.updateFile(target.item.id, { folderId });
      else await api.updateFolder(target.item.id, { parentId: folderId });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Move failed.'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title={target.type === 'file' ? t('Move file') : t('Move folder')}
      subtitle={target.item.path}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
          <Button className="btn-primary" onClick={() => void submit()} loading={saving} disabled={folderId === (currentParent ?? null)}>
            {t('Move')}
          </Button>
        </>
      }
    >
      {error && <ErrorBox message={error} />}
      <div className="field" style={{ marginTop: error ? 14 : 0 }}>
        <label className="label">{t('Destination folder')}</label>
        <select className="select" value={folderId ?? ''} onChange={(event) => setFolderId(event.target.value || null)}>
          <option value="">{t('All files (root)')}</option>
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              /{folder.path}
            </option>
          ))}
        </select>
        <span className="hint">{t('When moving, public URLs only stay valid if the file name stays the same – the path changes.')}</span>
      </div>
    </Modal>
  );
}

function DetailsModal({
  file,
  onClose,
  onSaved,
  onPurge,
  onCopy,
}: {
  file: FileItem;
  onClose: () => void;
  onSaved: (file: FileItem) => void;
  onPurge: () => void;
  onCopy: () => void;
}) {
  const { t } = useTranslation();
  const [isPublic, setIsPublic] = useState(file.isPublic);
  const [customTtl, setCustomTtl] = useState(file.cacheTtl !== null);
  const [ttl, setTtl] = useState(String(file.cacheTtl ?? 3600));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const cacheTtl = customTtl ? Math.max(0, Math.min(31536000, Number.parseInt(ttl, 10) || 0)) : null;
      const result = await api.updateFile(file.id, { isPublic, cacheTtl });
      onSaved(result.file);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Save failed.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={t('File details')}
      subtitle={file.name}
      onClose={onClose}
      size="wide"
      footer={
        <div className="row-between" style={{ width: '100%' }}>
          <Button onClick={onPurge}><Zap /> {t('Purge cache')}</Button>
          <div className="row">
            <Button onClick={onClose}>{t('Close')}</Button>
            <Button className="btn-primary" onClick={() => void save()} loading={saving}>{t('Save changes')}</Button>
          </div>
        </div>
      }
    >
      {error && <ErrorBox message={error} />}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.2fr) minmax(0, 0.8fr)', gap: 24 }} className="details-cols">
        <div>
          <dl className="meta-grid">
            <dt>{t('Path')}</dt>
            <dd><code>/{file.path}</code></dd>
            <dt>{t('Size')}</dt>
            <dd>{formatBytes(file.size)} ({formatNumber(file.size)} Bytes)</dd>
            <dt>{t('MIME type')}</dt>
            <dd>{file.mimeType}</dd>
            {file.width && <><dt>{t('Dimensions')}</dt><dd>{file.width} × {file.height} px</dd></>}
            <dt>SHA-256</dt>
            <dd className="mono tiny">{file.checksum}</dd>
            <dt>{t('Owner')}</dt>
            <dd>{file.ownerName ?? '—'}</dd>
            <dt>{t('Created')}</dt>
            <dd>{formatDateTime(file.createdAt)}</dd>
            <dt>{t('Updated')}</dt>
            <dd>{formatDateTime(file.updatedAt)}</dd>
          </dl>
          <div style={{ marginTop: 16 }}>
            <div className="label" style={{ marginBottom: 6 }}>{t('CDN URL')}</div>
            <div className="row" style={{ gap: 6 }}>
              <input className="input mono" style={{ fontSize: 11 }} readOnly value={file.url} onFocus={(event) => event.target.select()} />
              <CopyButton text={file.url} compact />
            </div>
            <div className="hint" style={{ marginTop: 5 }}>
              {file.isPublic ? t('Publicly accessible as long as the file is not deleted.') : t('Signed URL with an expiry – regenerate after it expires.')}
            </div>
          </div>
          <div className="row" style={{ marginTop: 12, gap: 8 }}>
            <Button onClick={onCopy}><Download /> {t('Copy URL')}</Button>
            <a className="btn" href={file.downloadUrl}><Download /> {t('Download')}</a>
          </div>
        </div>
        <div>
          <div className="switch-row" style={{ paddingTop: 0 }}>
            <div>
              <div className="label">{t('Public access')}</div>
              <div className="hint">{t('Disabled = signed URLs required')}</div>
            </div>
            <Toggle checked={isPublic} onChange={setIsPublic} />
          </div>
          <div className="switch-row">
            <div>
              <div className="label">{t('Custom cache TTL')}</div>
              <div className="hint">{t('Overrides the global Cache-Control value')}</div>
            </div>
            <Toggle checked={customTtl} onChange={setCustomTtl} />
          </div>
          {customTtl && (
            <div className="field" style={{ marginTop: 12 }}>
              <label className="label">{t('TTL in seconds')}</label>
              <input
                className="input"
                type="number"
                min={0}
                max={31536000}
                value={ttl}
                onChange={(event) => setTtl(event.target.value)}
              />
              <span className="hint">{formatTtl(Number.parseInt(ttl, 10) || 0)} · {t('0 disables browser caching')}</span>
            </div>
          )}
          <div className="notice" style={{ marginTop: 16 }}>
            <Info />
            <span>
              {t('Changes apply immediately at the origin. Already cached clients keep seeing the old version until their TTL expires or a purge runs.')}
            </span>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function CreateFolderModal({
  parentId,
  parentName,
  onClose,
  onDone,
}: {
  parentId: string | null;
  parentName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!name.trim()) {
      setError(t('Please enter a folder name.'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.createFolder(name.trim(), parentId);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Folder could not be created.'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title={t('New folder')}
      subtitle={t('In {{folder}}', { folder: parentName })}
      onClose={onClose}
      size="narrow"
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('Cancel')}</Button>
          <Button className="btn-primary" onClick={() => void submit()} loading={saving}>{t('Create folder')}</Button>
        </>
      }
    >
      {error && <ErrorBox message={error} />}
      <div className="field" style={{ marginTop: error ? 14 : 0 }}>
        <label className="label">{t('Name')}</label>
        <input className="input" value={name} onChange={(event) => setName(event.target.value)} autoFocus placeholder={t('e.g. logos')} onKeyDown={(event) => event.key === 'Enter' && void submit()} />
        <span className="hint">{t('Letters, numbers, spaces, dots and hyphens are allowed. No slashes.')}</span>
      </div>
    </Modal>
  );
}

function DeleteModal({
  target,
  onClose,
  onDone,
}: {
  target: { type: 'file' | 'folder'; item: FileItem | FolderType };
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const isFolder = target.type === 'folder';
  const folder = isFolder ? (target.item as FolderType) : null;
  const file = !isFolder ? (target.item as FileItem) : null;
  const [recursive, setRecursive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      if (folder) {
        if (!recursive && folder.fileCount > 0) {
          setError(t('The folder contains files. Confirm recursive deletion.'));
          setLoading(false);
          return;
        }
        await api.deleteFolder(folder.id, recursive);
        toast.success(t('Folder deleted'), folder.path);
      } else if (file) {
        await api.deleteFile(file.id);
        toast.success(t('File deleted'), file.name);
      }
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'conflict') {
        setError(t('The folder is not empty. Enable recursive deletion.'));
      } else {
        setError(err instanceof Error ? err.message : t('Delete failed.'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title={isFolder ? t('Delete folder') : t('Delete file')}
      subtitle={target.item.path}
      onClose={onClose}
      size="narrow"
      footer={
        <>
          <Button onClick={onClose} disabled={loading}>{t('Cancel')}</Button>
          <Button className="btn-danger" onClick={() => void run()} loading={loading}>
            {t('Delete permanently')}
          </Button>
        </>
      }
    >
      {error && <ErrorBox message={error} />}
      <p className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
        {isFolder
          ? t('The folder and all files inside it will be permanently removed. Public URLs will then return 404.')
          : t('The file will be permanently removed from the origin. Cached copies at clients only expire with their TTL.')}
      </p>
      {isFolder && (
        <label className="check" style={{ marginTop: 16 }}>
          <input type="checkbox" checked={recursive} onChange={(event) => setRecursive(event.target.checked)} />
          <span className="check-text">
            <span>{t('Delete folder contents as well')}</span>
            <span className="hint">{t(folder?.fileCount === 1 ? '{{count}} file directly in this folder, including subfolders.' : '{{count}} files directly in this folder, including subfolders.', { count: folder?.fileCount ?? 0 })}</span>
          </span>
        </label>
      )}
    </Modal>
  );
}
