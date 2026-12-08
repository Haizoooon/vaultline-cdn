import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Database, FileStack, Gauge, HardDrive, Radio, RefreshCw, TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import {
  formatBytes,
  formatBytesSplit,
  formatCompact,
  formatMbps,
  formatNumber,
  formatPercent,
  formatTime,
  relativeTime,
} from '../lib/format';
import { useAuth } from '../lib/auth';
import { FileTypeIcon, EmptyState, Spinner, Thumb } from '../components/ui';

const CATEGORY_LABELS: Record<string, string> = {
  image: 'Images',
  video: 'Videos',
  audio: 'Audio',
  document: 'Documents',
  archive: 'Archives',
  font: 'Fonts',
  other: 'Other',
};

const CATEGORY_COLORS = ['#0d5c4b', '#3b7a63', '#a8662a', '#5b7f8f', '#7d7460', '#9aa88f', '#b9b6a8'];

function ChartTooltip({ active, payload, label, unit }: { active?: boolean; payload?: Array<{ value: number; name: string }>; label?: string; unit: 'requests' | 'mbps' }) {
  const { t } = useTranslation();
  if (!active || !payload?.length) return null;
  const value = payload[0]?.value ?? 0;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{label ? formatTime(label) : ''}</div>
      <div className="chart-tooltip-row">
        <span className="chart-tooltip-swatch" style={{ background: 'var(--chart-accent)' }} />
        <span>{unit === 'requests' ? t('{{value}} requests', { value: formatNumber(value) }) : formatMbps(value)}</span>
      </div>
    </div>
  );
}

export function DashboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [metric, setMetric] = useState<'requests' | 'mbps'>('requests');
  const stats = useQuery({ queryKey: ['stats'], queryFn: api.stats, refetchInterval: 30_000 });

  if (stats.isLoading) {
    return (
      <div className="center" style={{ height: 420 }}>
        <Spinner size={26} />
      </div>
    );
  }

  if (stats.isError || !stats.data) {
    return (
      <EmptyState
        icon={<Radio />}
        title={t("Couldn't load statistics")}
        description={stats.error instanceof Error ? stats.error.message : t('The origin is currently unreachable.')}
        action={
          <button className="btn" onClick={() => stats.refetch()}>
            <RefreshCw /> {t('Try again')}
          </button>
        }
      />
    );
  }

  const data = stats.data;
  const series = data.series.map((point) => ({
    ...point,
    label: point.bucket,
    mbps: (point.bytes * 8) / 3600 / 1e6,
  }));
  const storage = formatBytesSplit(data.storage.usedBytes);
  const totalTraffic = formatBytesSplit(data.traffic.totalBytes);
  const totalCategories = data.storageByCategory.reduce((sum, item) => sum + item.bytes, 0);
  const errorRate = data.traffic.requests24h ? (data.traffic.errors24h / data.traffic.requests24h) * 100 : 0;
  const quotaPercent = data.storage.percent;

  return (
    <div className="page-fade">
      <div className="page-head">
        <div>
          <h1 className="page-title">{t('Hello, {{name}}', { name: user?.name?.split(' ')[0] })}</h1>
          <div className="page-subtitle">
            {t(
              'Live data from your origin. All metrics come from the actual access logs of the last 24 hours.',
            )}
          </div>
        </div>
        <div className="page-actions">
          <span className="badge neutral mono" title={t('Public CDN domain')}>
            {data.cdn.domain}
          </span>
          <button className="btn btn-sm" onClick={() => stats.refetch()} disabled={stats.isFetching}>
            <RefreshCw className={stats.isFetching ? 'spin' : ''} /> {t('Refresh')}
          </button>
        </div>
      </div>

      <div className="stat-grid">
        <div className="panel stat">
          <div className="stat-top">
            <span className="stat-label">{t('Storage used')}</span>
            <span className="stat-icon"><HardDrive /></span>
          </div>
          <div className="stat-value">
            {storage.value}
            <small>{storage.unit}</small>
          </div>
          {quotaPercent !== null ? (
            <>
              <div className={`progress ${quotaPercent > 90 ? 'critical' : quotaPercent > 75 ? 'warn' : ''}`}>
                <span style={{ width: `${Math.min(100, quotaPercent)}%` }} />
              </div>
              <div className="stat-meta">
                {t('{{percent}} of {{total}} used', {
                  percent: formatPercent(quotaPercent),
                  total: formatBytes(data.storage.quotaBytes ?? 0),
                })}
              </div>
            </>
          ) : (
            <div className="stat-meta">
              {t(data.storage.fileCount === 1 ? '{{count}} file' : '{{count}} files', { count: data.storage.fileCount })}{' '}
              <span className="dot" /> {t('no limit set')}
            </div>
          )}
        </div>

        <div className="panel stat">
          <div className="stat-top">
            <span className="stat-label">{t('Stored files')}</span>
            <span className="stat-icon"><FileStack /></span>
          </div>
          <div className="stat-value">
            {formatNumber(data.storage.fileCount)}
            <small>{t(data.storage.fileCount === 1 ? 'file' : 'files')}</small>
          </div>
          <div className="stat-meta">
            {t('Ø {{size}} per file', {
              size: formatBytes(data.storage.fileCount ? data.storage.usedBytes / data.storage.fileCount : 0),
            })}
          </div>
        </div>

        <div className="panel stat">
          <div className="stat-top">
            <span className="stat-label">{t('Total requests')}</span>
            <span className="stat-icon"><Radio /></span>
          </div>
          <div className="stat-value">{formatCompact(data.traffic.totalRequests)}</div>
          <div className="stat-meta">
            {t('{{value}} in the last 24 hours', { value: formatNumber(data.traffic.requests24h) })}
          </div>
        </div>

        <div className="panel stat">
          <div className="stat-top">
            <span className="stat-label">{t('Total traffic')}</span>
            <span className="stat-icon"><TrendingUp /></span>
          </div>
          <div className="stat-value">
            {totalTraffic.value}
            <small>{totalTraffic.unit}</small>
          </div>
          <div className="stat-meta">
            {t('{{size}} in the last 24 hours', { size: formatBytes(data.traffic.bytes24h) })}
          </div>
        </div>
      </div>

      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{t('Requests & bandwidth')}</div>
              <div className="panel-sub">{t('Hourly aggregates, recorded in UTC')}</div>
            </div>
            <div className="segmented">
              <button className={metric === 'requests' ? 'active' : ''} onClick={() => setMetric('requests')}>
                {t('Requests')}
              </button>
              <button className={metric === 'mbps' ? 'active' : ''} onClick={() => setMetric('mbps')}>
                {t('Bandwidth')}
              </button>
            </div>
          </div>
          <div className="panel-body">
            <div className="chart-summary">
              <div className="chart-summary-item">
                <span className="chart-summary-label">{t('Requests 24 h')}</span>
                <span className="chart-summary-value">{formatNumber(data.traffic.requests24h)}</span>
              </div>
              <div className="chart-summary-item">
                <span className="chart-summary-label">{t('Transfer 24 h')}</span>
                <span className="chart-summary-value">{formatBytes(data.traffic.bytes24h)}</span>
              </div>
              <div className="chart-summary-item">
                <span className="chart-summary-label">{t('Avg. bandwidth')}</span>
                <span className="chart-summary-value">{formatMbps(data.traffic.avgMbps)}</span>
              </div>
              <div className="chart-summary-item">
                <span className="chart-summary-label">{t('Peak')}</span>
                <span className="chart-summary-value">{formatMbps(data.traffic.peakMbps)}</span>
              </div>
              <div className="chart-summary-item">
                <span className="chart-summary-label">{t('Error rate')}</span>
                <span className="chart-summary-value" style={{ color: errorRate > 5 ? 'var(--danger)' : undefined }}>
                  {formatPercent(errorRate, 1)}
                </span>
              </div>
            </div>
            <div className="chart-wrap">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series} margin={{ top: 4, right: 4, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="trafficFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--chart-accent)" stopOpacity={0.16} />
                      <stop offset="100%" stopColor="var(--chart-accent)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 4" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tickFormatter={(value: string) => formatTime(value)}
                    tick={{ fontSize: 10.5, fill: 'var(--chart-axis)' }}
                    axisLine={false}
                    tickLine={false}
                    interval={3}
                    minTickGap={20}
                  />
                  <YAxis
                    tick={{ fontSize: 10.5, fill: 'var(--chart-axis)' }}
                    axisLine={false}
                    tickLine={false}
                    width={52}
                    tickFormatter={(value: number) => (metric === 'requests' ? formatCompact(value) : `${value.toFixed(0)}`)}
                  />
                  <Tooltip content={<ChartTooltip unit={metric} />} cursor={{ stroke: 'var(--line-strong)', strokeDasharray: '3 3' }} />
                  <Area
                    type="monotone"
                    dataKey={metric}
                    stroke="var(--chart-accent)"
                    strokeWidth={1.8}
                    fill="url(#trafficFill)"
                    dot={false}
                    activeDot={{ r: 3.5, fill: 'var(--chart-accent)', stroke: 'var(--surface)', strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{t('Storage by type')}</div>
              <div className="panel-sub">{t('{{size}} total', { size: formatBytes(totalCategories) })}</div>
            </div>
            <span className="stat-icon"><Database /></span>
          </div>
          <div className="panel-body">
            {data.storageByCategory.length === 0 ? (
              <EmptyState
                icon={<HardDrive />}
                title={t('No files yet')}
                description={t('Upload your first file to see the breakdown.')}
                action={
                  <Link to="/dateien" className="btn btn-sm">
                    {t('Manage files')}
                  </Link>
                }
              />
            ) : (
              <div className="col" style={{ gap: 14 }}>
                {[...data.storageByCategory]
                  .sort((a, b) => b.bytes - a.bytes)
                  .map((entry, index) => {
                    const percent = totalCategories ? (entry.bytes / totalCategories) * 100 : 0;
                    const categoryLabel = CATEGORY_LABELS[entry.category];
                    return (
                      <div key={entry.category}>
                        <div className="row-between" style={{ marginBottom: 5 }}>
                          <span className="row" style={{ gap: 7 }}>
                            <span
                              style={{
                                width: 7,
                                height: 7,
                                borderRadius: 2,
                                background: CATEGORY_COLORS[index % CATEGORY_COLORS.length],
                                flex: 'none',
                              }}
                            />
                            <span style={{ fontSize: 12.5 }}>
                              {categoryLabel ? t(categoryLabel) : entry.category}
                            </span>
                          </span>
                          <span className="mono tiny muted">
                            {formatPercent(percent, 1)}
                          </span>
                        </div>
                        <div className="progress" style={{ marginTop: 0, height: 4 }}>
                          <span
                            style={{
                              width: `${Math.max(percent, 1.5)}%`,
                              background: CATEGORY_COLORS[index % CATEGORY_COLORS.length],
                            }}
                          />
                        </div>
                        <div className="row-between" style={{ marginTop: 3 }}>
                          <span className="tiny muted">{formatBytes(entry.bytes)}</span>
                          <span className="tiny muted">
                            {t(entry.files === 1 ? '{{count}} file' : '{{count}} files', { count: entry.files })}
                          </span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
            <div className="divider" />
            <div className="info-row">
              <span className="k">{t('Origin domain')}</span>
              <span className="v mono">{data.cdn.domain}</span>
            </div>
            <div className="info-row">
              <span className="k">{t('Hotlink protection')}</span>
              <span className="v">
                <span className={`status-pill ${data.cdn.hotlinkProtection ? '' : 'off'}`}>
                  {data.cdn.hotlinkProtection ? t('active') : t('off')}
                </span>
              </span>
            </div>
            <div className="info-row">
              <span className="k">{t('API')}</span>
              <span className="v">
                <span className={`status-pill ${data.cdn.apiEnabled ? '' : 'off'}`}>
                  {data.cdn.apiEnabled ? t('active') : t('disabled')}
                </span>
              </span>
            </div>
          </div>
          <div className="panel-foot">
            <span className="tiny muted">{t('Cache TTL')}</span>
            <span className="tiny mono">{data.cdn.cacheTtl === 0 ? t('disabled') : `${data.cdn.cacheTtl}s`}</span>
          </div>
        </section>
      </div>

      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{t('Most requested files')}</div>
              <div className="panel-sub">{t('Top 5 over the last 7 days')}</div>
            </div>
            <Link to="/api-keys" className="btn btn-ghost btn-sm" style={{ fontSize: 11.5 }}>
              <Gauge /> {t('Performance')}
            </Link>
          </div>
          {data.topFiles.length === 0 ? (
            <EmptyState
              icon={<Radio />}
              title={t('No requests recorded yet')}
              description={t('Once your files are publicly requested, the top files will appear here.')}
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 44 }}>#</th>
                    <th>{t('File')}</th>
                    <th className="num">{t('Requests')}</th>
                    <th className="num">{t('Traffic')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topFiles.map((file, index) => (
                    <tr key={file.id}>
                      <td>
                        <span className={`rank ${index === 0 ? 'top' : ''}`}>{index + 1}</span>
                      </td>
                      <td>
                        <Link to={`/dateien?q=${encodeURIComponent(file.name)}`} className="row" style={{ gap: 9 }}>
                          <span className="file-list-thumb" style={{ width: 28, height: 28 }}>
                            <FileTypeIcon category={file.mimeType.split('/')[0]} size={14} />
                          </span>
                          <span style={{ minWidth: 0 }}>
                            <span className="file-name" style={{ display: 'block' }}>{file.name}</span>
                            <span className="tiny muted truncate" style={{ display: 'block', maxWidth: 260 }}>{file.path}</span>
                          </span>
                        </Link>
                      </td>
                      <td className="num">{formatNumber(file.requests)}</td>
                      <td className="num">{formatBytes(file.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">{t('Recent uploads')}</div>
              <div className="panel-sub">{t('Recently added files')}</div>
            </div>
            <Link to="/dateien" className="btn btn-ghost btn-sm">
              {t('All')} <ArrowRight />
            </Link>
          </div>
          <div className="panel-body" style={{ padding: '8px 18px' }}>
            {data.recentUploads.length === 0 ? (
              <EmptyState
                icon={<FileStack />}
                title={t('No uploads yet')}
                action={
                  <Link to="/dateien" className="btn btn-sm btn-primary">
                    {t('Upload your first file')}
                  </Link>
                }
              />
            ) : (
              <div className="col">
                {data.recentUploads.map((file) => (
                  <Link
                    key={file.id}
                    to={`/dateien?q=${encodeURIComponent(file.name)}`}
                    className="row"
                    style={{ padding: '9px 0', borderBottom: '1px solid var(--line)', gap: 10 }}
                  >
                    <span className="file-list-thumb">
                      <Thumb url={file.thumbnailUrl} category={file.mimeType.split('/')[0]} size={15} />
                    </span>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="file-name" style={{ display: 'block' }}>{file.name}</span>
                      <span className="tiny muted">
                        {formatBytes(file.size)} · {relativeTime(file.createdAt)}
                      </span>
                    </span>
                    {!file.isPublic && <span className="badge neutral">{t('private')}</span>}
                  </Link>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
