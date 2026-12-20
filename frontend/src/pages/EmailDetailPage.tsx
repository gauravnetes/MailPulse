import React from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, Clock, CheckCircle2, AlertCircle } from 'lucide-react';
import { api } from '../api/endpoints';
import { Badge } from '../components/ui/Badge';
import { ErrorState } from '../components/ui/States';

export function EmailDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { data: email, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['email', id],
    queryFn: () => api.getEmail(id!),
    enabled: !!id,
  });

  if (isLoading) {
    return (
      <div className="p-8 animate-pulse space-y-4">
        <div className="h-6 w-64 rounded bg-gray-200" />
        <div className="h-4 w-48 rounded bg-gray-100" />
        <div className="h-40 rounded-xl bg-gray-100" />
      </div>
    );
  }

  if (isError || !email) {
    return <ErrorState message={(error as Error)?.message ?? 'Not found'} onRetry={() => refetch()} />;
  }

  return (
    <div className="mx-auto max-w-3xl p-6">
      <button
        onClick={() => navigate(-1)}
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-gray-900 cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4" />
        Back
      </button>

      <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-gray-100 pb-4">
          <div>
            <h1 className="text-xl font-bold text-gray-900">{email.subject}</h1>
            <div className="mt-2 space-y-1 text-sm text-gray-600">
              {email.sender && (
                <div>
                  <span className="text-gray-400">From: </span>
                  <span className="font-medium text-gray-900">{email.sender.email}</span>
                </div>
              )}
              <div>
                <span className="text-gray-400">To: </span>
                <span className="font-medium text-gray-900">{email.recipient}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col items-end gap-2">
            {email.status === 'sent' ? (
              <Badge variant="green">
                <CheckCircle2 className="h-3.5 w-3.5" /> Sent
              </Badge>
            ) : email.status === 'failed' ? (
              <Badge variant="red">
                <AlertCircle className="h-3.5 w-3.5" /> Failed
              </Badge>
            ) : (
              <Badge variant="orange">
                <Clock className="h-3.5 w-3.5" /> {email.status}
              </Badge>
            )}
            <span className="text-xs text-gray-400">
              SMTP attempts: {email.attempts}
            </span>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-6 text-xs text-gray-500">
          <div>
            <span className="font-medium text-gray-700">Scheduled: </span>
            {new Date(email.scheduledAt).toLocaleString()}
          </div>
          {email.sentAt && (
            <div>
              <span className="font-medium text-gray-700">Sent: </span>
              {new Date(email.sentAt).toLocaleString()}
            </div>
          )}
          {email.previewUrl && (
            <a
              href={email.previewUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium text-[#4F46E5] hover:underline"
            >
              View in Ethereal <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>

        {email.error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
            <strong>Error:</strong> {email.error}
          </div>
        )}

        <div className="mt-6 rounded-xl border border-gray-100 bg-gray-50/50 p-5">
          {email.campaign?.bodyHtml ? (
            <div
              className="prose prose-sm max-w-none text-gray-800"
              dangerouslySetInnerHTML={{ __html: email.campaign.bodyHtml }}
            />
          ) : (
            <p className="text-sm text-gray-400">No body content available.</p>
          )}
        </div>
      </div>
    </div>
  );
}
