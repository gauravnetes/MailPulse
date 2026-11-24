export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
}

export interface Sender {
  id: string;
  email: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  createdAt: string;
}

export type EmailStatus = 'scheduled' | 'processing' | 'sent' | 'failed';

export interface EmailRow {
  id: string;
  recipient: string;
  subject: string;
  scheduledAt: string;
  sentAt: string | null;
  status: EmailStatus;
  previewUrl: string | null;
  error: string | null;
  attempts: number;
}

export interface EmailDetail extends EmailRow {
  campaignId: string;
  senderId: string;
  messageId: string | null;
  campaign?: {
    bodyHtml: string;
    delaySeconds: number;
    hourlyLimit: number;
    startTime: string;
  };
  sender?: {
    id: string;
    email: string;
  };
}

export interface EmailListResponse {
  data: EmailRow[];
  total: number;
  page: number;
  pages: number;
}

export interface StatsResponse {
  scheduled: number;
  sent: number;
  failed: number;
}

export interface SlackStatusResponse {
  connected: boolean;
  channel?: string;
  teamName?: string;
  lastNotifiedAt?: string | null;
}

export interface CreateCampaignPayload {
  senderId: string;
  subject: string;
  bodyHtml: string;
  recipients: string[];
  startTime?: string;
  delaySeconds: number;
  hourlyLimit: number;
}
