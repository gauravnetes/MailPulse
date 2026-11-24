import { apiClient } from './client';
import type {
  User,
  Sender,
  EmailListResponse,
  EmailDetail,
  StatsResponse,
  SlackStatusResponse,
  CreateCampaignPayload,
  EmailRow,
} from '../types';

export const api = {
  getMe: () => apiClient.get<User>('/api/me').then((r) => r.data),
  logout: () => apiClient.post('/auth/logout').then((r) => r.data),

  getSenders: () => apiClient.get<Sender[]>('/api/senders').then((r) => r.data),
  createSender: () => apiClient.post<Sender>('/api/senders').then((r) => r.data),

  createCampaign: (payload: CreateCampaignPayload, idempotencyKey: string) =>
    apiClient
      .post<{ id: string; emailCount?: number; idempotent?: boolean }>(
        '/api/campaigns',
        payload,
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
      .then((r) => r.data),

  getEmails: (status: 'scheduled' | 'sent', page = 1) =>
    apiClient
      .get<EmailListResponse>('/api/emails', { params: { status, page } })
      .then((r) => r.data),

  getEmail: (id: string) => apiClient.get<EmailDetail>(`/api/emails/${id}`).then((r) => r.data),

  searchEmails: (q: string, status?: string) =>
    apiClient
      .get<{ data: EmailRow[] }>('/api/emails/search', { params: { q, status } })
      .then((r) => r.data),

  getStats: () => apiClient.get<StatsResponse>('/api/stats').then((r) => r.data),

  getSlackStatus: () =>
    apiClient.get<SlackStatusResponse>('/api/slack/status').then((r) => r.data),
  disconnectSlack: () => apiClient.delete('/api/slack').then((r) => r.data),
};
