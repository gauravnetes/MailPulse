import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Clock, CheckCircle2, AlertCircle, ExternalLink } from 'lucide-react';
import { api } from '../api/endpoints';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { TableSkeleton, EmptyState, ErrorState } from '../components/ui/States';
import { formatScheduledBadge } from '../lib/emailParser';

export function EmailsListPage({
  mode,
  searchQuery,
}: {
  mode: 'scheduled' | 'sent';
  searchQuery: string;
}) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);

  const isSearching = searchQuery.trim().length > 0;

  const listQuery = useQuery({
    queryKey: ['emails', mode, page],
    queryFn: () => api.getEmails(mode, page),
    enabled: !isSearching,
    refetchInterval: 8000,
  });

  const searchRes = useQuery({
    queryKey: ['emails-search', searchQuery, mode],
    queryFn: () => api.searchEmails(searchQuery.trim(), mode === 'scheduled' ? 'scheduled' : undefined),
    enabled: isSearching,
  });

  const activeQuery = isSearching ? searchRes : listQuery;
  const rows = isSearching ? searchRes.data?.data ?? [] : listQuery.data?.data ?? [];
  const totalPages = isSearching ? 1 : listQuery.data?.pages ?? 1;

  if (activeQuery.isLoading) {
    return (
      <div className="bg-white">
        <TableSkeleton rows={7} />
      </div>
    );
  }

  if (activeQuery.isError) {
    return (
      <div className="bg-white">
        <ErrorState
          message={(activeQuery.error as Error).message}
          onRetry={() => activeQuery.refetch()}
        />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="bg-white">
        <EmptyState
          title={
            isSearching
              ? `No results for "${searchQuery}"`
              : mode === 'scheduled'
                ? 'No scheduled emails'
                : 'No sent emails yet'
          }
          description={
            isSearching
              ? 'Try searching a different subject or recipient address.'
              : mode === 'scheduled'
                ? 'Click Compose to schedule your next email campaign.'
                : 'Sent and failed emails will appear here once processed by the worker.'
          }
          action={
            !isSearching && mode === 'scheduled' ? (
              <Button onClick={() => navigate('/compose')}>Compose Email</Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col bg-white">
      <div className="divide-y divide-gray-100">
        {rows.map((email) => (
          <div
            key={email.id}
            onClick={() => navigate(`/emails/${email.id}`)}
            className="flex items-center gap-4 px-6 py-3.5 transition-colors hover:bg-gray-50 cursor-pointer"
          >
            {/* Recipient */}
            <div className="w-56 shrink-0 truncate text-sm text-gray-700">
              <span className="text-gray-400">To: </span>
              <span className="font-medium text-gray-900">{email.recipient}</span>
            </div>

            {/* Status / Time badge */}
            <div className="w-44 shrink-0">
              {email.status === 'scheduled' || email.status === 'processing' ? (
                <Badge variant="orange">
                  <Clock className="h-3 w-3" />
                  {formatScheduledBadge(email.scheduledAt)}
                </Badge>
              ) : email.status === 'sent' ? (
                <Badge variant="neutral">
                  <CheckCircle2 className="h-3 w-3 text-[#4F46E5]" />
                  Sent
                </Badge>
              ) : (
                <Badge variant="red">
                  <AlertCircle className="h-3 w-3" />
                  Failed
                </Badge>
              )}
            </div>

            {/* Subject */}
            <div className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-900">
              {email.subject}
            </div>

            {/* Preview URL / Timestamp */}
            <div className="flex shrink-0 items-center gap-3 text-xs text-gray-400">
              {email.previewUrl && (
                <a
                  href={email.previewUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1 text-[#4F46E5] hover:underline"
                >
                  Ethereal <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <span>
                {new Date(email.sentAt ?? email.scheduledAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-gray-100 px-6 py-3 text-xs text-gray-500">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
