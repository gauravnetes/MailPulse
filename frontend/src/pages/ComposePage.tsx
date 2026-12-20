import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Upload,
  Clock,
  X,
  Plus,
  Undo2,
  Redo2,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  List,
  ListOrdered,
  Quote,
} from 'lucide-react';
import { api } from '../api/endpoints';
import { Button } from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';
import { parseEmailsFromText } from '../lib/emailParser';

function getTomorrowPreset(hour: number): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  // Format for datetime-local input: YYYY-MM-DDTHH:mm
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}

export function ComposePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [senderId, setSenderId] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [recipientInput, setRecipientInput] = useState('');
  const [subject, setSubject] = useState('');
  const [delaySeconds, setDelaySeconds] = useState(2);
  const [hourlyLimit, setHourlyLimit] = useState(50);
  const [scheduledFor, setScheduledFor] = useState<string>(''); // datetime-local string
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [draftDate, setDraftDate] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const editorRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: senders = [], isLoading: loadingSenders } = useQuery({
    queryKey: ['senders'],
    queryFn: api.getSenders,
  });

  useEffect(() => {
    if (!senderId && senders.length > 0) {
      setSenderId(senders[0].id);
    }
  }, [senders, senderId]);

  const createSenderMutation = useMutation({
    mutationFn: api.createSender,
    onSuccess: (newSender) => {
      queryClient.invalidateQueries({ queryKey: ['senders'] });
      setSenderId(newSender.id);
      showToast(`Created Ethereal sender ${newSender.email}`);
    },
    onError: (err: Error) => showToast(err.message, 'error'),
  });

  const scheduleMutation = useMutation({
    mutationFn: (payload: Parameters<typeof api.createCampaign>[0]) =>
      api.createCampaign(payload, idempotencyKey),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['emails'] });
      queryClient.invalidateQueries({ queryKey: ['stats'] });
      showToast(`Scheduled ${res.emailCount ?? recipients.length} email(s)`);
      navigate('/scheduled');
    },
    onError: (err: Error) => {
      setIdempotencyKey(crypto.randomUUID());
      showToast(err.message, 'error');
    },
  });

  function addRecipientsFromText(text: string) {
    const parsed = parseEmailsFromText(text);
    if (parsed.length === 0) return;
    setRecipients((prev) => {
      const set = new Set(prev);
      for (const e of parsed) set.add(e);
      return Array.from(set);
    });
  }

  function handleRecipientKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',' || e.key === 'Tab') {
      if (recipientInput.trim()) {
        e.preventDefault();
        addRecipientsFromText(recipientInput);
        setRecipientInput('');
      }
    }
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      const parsed = parseEmailsFromText(text);
      addRecipientsFromText(text);
      showToast(`Detected ${parsed.length} unique email(s) from ${file.name}`);
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  function execCmd(cmd: string) {
    editorRef.current?.focus();
    document.execCommand(cmd, false);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!senderId) {
      showToast('Please select or create a sender', 'error');
      return;
    }
    const pending = recipientInput.trim() ? parseEmailsFromText(recipientInput) : [];
    const finalRecipients = Array.from(new Set([...recipients, ...pending]));
    if (finalRecipients.length === 0) {
      showToast('Add at least one recipient email', 'error');
      return;
    }
    if (!subject.trim()) {
      showToast('Subject is required', 'error');
      return;
    }
    const bodyHtml = editorRef.current?.innerHTML?.trim() ?? '';
    if (!bodyHtml || bodyHtml === '<br>') {
      showToast('Email body is required', 'error');
      return;
    }

    scheduleMutation.mutate({
      senderId,
      subject: subject.trim(),
      bodyHtml,
      recipients: finalRecipients,
      startTime: scheduledFor ? new Date(scheduledFor).toISOString() : undefined,
      delaySeconds: Number(delaySeconds) || 0,
      hourlyLimit: Number(hourlyLimit) || 200,
    });
  }

  const visibleChips = recipients.slice(0, 5);
  const overflowCount = Math.max(0, recipients.length - 5);

  return (
    <div className="min-h-full bg-white">
      {/* Top Compose bar */}
      <form onSubmit={handleSubmit}>
        <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <h1 className="text-base font-semibold text-gray-900">Compose New Email</h1>
          </div>

          <div className="relative flex items-center gap-2.5">
            {/* Send Later clock trigger */}
            <button
              type="button"
              onClick={() => {
                setDraftDate(scheduledFor || getTomorrowPreset(10));
                setPopoverOpen((o) => !o);
              }}
              title="Schedule for later"
              className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                scheduledFor
                  ? 'border-[#4F46E5] bg-[#EEF2FF] text-[#4F46E5]'
                  : 'border-slate-200 text-slate-500 hover:bg-slate-100'
              }`}
            >
              <Clock className="h-4 w-4" />
            </button>

            {popoverOpen && (
              <div className="absolute right-0 top-full z-30 mt-2 w-72 rounded-xl border border-gray-200 bg-white p-4 shadow-xl">
                <div className="mb-3 text-sm font-semibold text-gray-900">Send Later</div>
                <input
                  type="datetime-local"
                  value={draftDate}
                  onChange={(e) => setDraftDate(e.target.value)}
                  className="mb-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800 focus:border-[#4F46E5] focus:outline-none"
                />
                <div className="mb-4 flex flex-col gap-1">
                  {[
                    { label: 'Tomorrow, 10:00 AM', val: getTomorrowPreset(10) },
                    { label: 'Tomorrow, 11:00 AM', val: getTomorrowPreset(11) },
                    { label: 'Tomorrow, 3:00 PM', val: getTomorrowPreset(15) },
                  ].map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setDraftDate(p.val)}
                      className="rounded-lg px-2.5 py-1.5 text-left text-xs text-gray-700 hover:bg-gray-100 cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setScheduledFor('');
                      setPopoverOpen(false);
                    }}
                    className="text-xs text-gray-500 hover:text-gray-800 cursor-pointer"
                  >
                    Clear
                  </button>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setPopoverOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setScheduledFor(draftDate);
                        setPopoverOpen(false);
                      }}
                    >
                      Done
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <Button type="submit" loading={scheduleMutation.isPending}>
              {scheduledFor ? 'Send Later' : 'Send'}
            </Button>
          </div>
        </div>

        {/* Form body */}
        <div className="mx-auto max-w-4xl space-y-4 px-6 py-6">
          {scheduledFor && (
            <div className="flex items-center justify-between rounded-lg border border-orange-200 bg-orange-50 px-3.5 py-2 text-xs text-orange-800">
              <span>
                Scheduled for <strong>{new Date(scheduledFor).toLocaleString()}</strong>
              </span>
              <button
                type="button"
                onClick={() => setScheduledFor('')}
                className="text-orange-600 hover:text-orange-900 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* From */}
          <div className="flex items-center gap-4 border-b border-gray-100 pb-3">
            <label className="w-24 shrink-0 text-sm font-medium text-gray-500">From</label>
            <div className="flex flex-1 items-center gap-2">
              <select
                value={senderId}
                onChange={(e) => setSenderId(e.target.value)}
                disabled={loadingSenders}
                className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-[#4F46E5] focus:bg-white focus:outline-none"
              >
                {senders.length === 0 && <option value="">No senders — create one</option>}
                {senders.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.email}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={createSenderMutation.isPending}
                onClick={() => createSenderMutation.mutate()}
              >
                <Plus className="h-3.5 w-3.5" /> New Ethereal
              </Button>
            </div>
          </div>

          {/* To */}
          <div className="flex items-start gap-4 border-b border-gray-100 pb-3">
            <label className="w-24 shrink-0 pt-2 text-sm font-medium text-gray-500">To</label>
            <div className="flex flex-1 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 focus-within:border-[#4F46E5]">
                {visibleChips.map((email) => (
                  <span
                    key={email}
                    className="inline-flex items-center gap-1 rounded-full bg-[#EEF2FF] px-2.5 py-0.5 text-xs font-medium text-[#4F46E5]"
                  >
                    {email}
                    <button
                      type="button"
                      onClick={() => setRecipients((prev) => prev.filter((r) => r !== email))}
                      className="hover:text-indigo-900 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {overflowCount > 0 && (
                  <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-600">
                    +{overflowCount} more
                  </span>
                )}
                <input
                  type="text"
                  value={recipientInput}
                  onChange={(e) => setRecipientInput(e.target.value)}
                  onKeyDown={handleRecipientKeyDown}
                  onPaste={(e) => {
                    const text = e.clipboardData.getData('text');
                    if (text.includes(',') || text.includes('\n') || text.includes(' ')) {
                      e.preventDefault();
                      addRecipientsFromText(text);
                    }
                  }}
                  placeholder={recipients.length === 0 ? 'recipient@example.com' : 'Add more...'}
                  className="min-w-[180px] flex-1 py-1 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none"
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.txt"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold text-[#4F46E5] hover:bg-[#EEF2FF] cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload List
                </button>
              </div>
              {recipients.length > 0 && (
                <div className="flex items-center justify-between text-xs text-gray-500">
                  <span>{recipients.length} recipient(s) detected</span>
                  <button
                    type="button"
                    onClick={() => setRecipients([])}
                    className="text-red-500 hover:underline cursor-pointer"
                  >
                    Clear all
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Subject */}
          <div className="flex items-center gap-4 border-b border-gray-100 pb-3">
            <label className="w-24 shrink-0 text-sm font-medium text-gray-500">Subject</label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject"
              className="flex-1 py-1 text-sm font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none"
            />
          </div>

          {/* Delay & Hourly Limit */}
          <div className="flex flex-wrap items-center gap-8 border-b border-gray-100 pb-3">
            <div className="flex items-center gap-3">
              <label className="text-sm font-medium text-gray-500">Delay between 2 emails</label>
              <input
                type="number"
                min={0}
                value={delaySeconds}
                onChange={(e) => setDelaySeconds(Number(e.target.value))}
                className="w-20 rounded-lg border border-slate-200 px-2.5 py-1.5 text-center text-sm text-slate-900 focus:border-[#4F46E5] focus:outline-none"
              />
              <span className="text-xs text-slate-400">sec</span>
            </div>

            <div className="flex items-center gap-3">
              <label className="text-sm font-medium text-slate-500">
                Hourly Limit <span className="text-xs text-slate-400">(campaign cap)</span>
              </label>
              <input
                type="number"
                min={1}
                value={hourlyLimit}
                onChange={(e) => setHourlyLimit(Number(e.target.value))}
                className="w-20 rounded-lg border border-slate-200 px-2.5 py-1.5 text-center text-sm text-slate-900 focus:border-[#4F46E5] focus:outline-none"
              />
              {hourlyLimit > 200 && (
                <span className="text-xs text-amber-600">
                  Note: sender cap (200/hr) will still bind
                </span>
              )}
            </div>
          </div>

          {/* Rich text editor */}
          <div className="overflow-hidden rounded-xl border border-gray-200">
            <div className="flex flex-wrap items-center gap-1 border-b border-gray-200 bg-gray-50 px-3 py-2">
              {[
                { icon: Undo2, cmd: 'undo', label: 'Undo' },
                { icon: Redo2, cmd: 'redo', label: 'Redo' },
                { icon: Bold, cmd: 'bold', label: 'Bold' },
                { icon: Italic, cmd: 'italic', label: 'Italic' },
                { icon: Underline, cmd: 'underline', label: 'Underline' },
                { icon: Strikethrough, cmd: 'strikeThrough', label: 'Strikethrough' },
                { icon: List, cmd: 'insertUnorderedList', label: 'Bullet List' },
                { icon: ListOrdered, cmd: 'insertOrderedList', label: 'Numbered List' },
                { icon: Quote, cmd: 'formatBlock', label: 'Quote' },
              ].map(({ icon: Icon, cmd, label }) => (
                <button
                  key={cmd}
                  type="button"
                  title={label}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (cmd === 'formatBlock') {
                      editorRef.current?.focus();
                      document.execCommand('formatBlock', false, 'blockquote');
                    } else {
                      execCmd(cmd);
                    }
                  }}
                  className="rounded p-1.5 text-gray-600 hover:bg-gray-200 hover:text-gray-900 cursor-pointer"
                >
                  <Icon className="h-4 w-4" />
                </button>
              ))}
            </div>

            <div
              ref={editorRef}
              contentEditable
              data-placeholder="Type your email message here..."
              className="editor-content min-h-[260px] p-4 text-sm text-gray-800 focus:outline-none"
            />
          </div>
        </div>
      </form>
    </div>
  );
}
