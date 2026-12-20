import React, { useState, useRef, useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Clock,
  Send,
  ChevronDown,
  LogOut,
  Hash,
  PenSquare,
  CheckCircle2,
} from 'lucide-react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/endpoints';
import { API_URL } from '../../api/client';
import { useToast } from '../ui/Toast';
import type { User } from '../../types';

export function Sidebar({ user }: { user: User }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const { data: stats } = useQuery({
    queryKey: ['stats'],
    queryFn: api.getStats,
    refetchInterval: 10000,
  });

  const { data: slack } = useQuery({
    queryKey: ['slack-status'],
    queryFn: api.getSlackStatus,
  });

  const logoutMutation = useMutation({
    mutationFn: api.logout,
    onSuccess: () => {
      queryClient.clear();
      navigate('/login');
    },
  });

  const disconnectSlackMutation = useMutation({
    mutationFn: api.disconnectSlack,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['slack-status'] });
      showToast('Slack disconnected');
    },
    onError: (err: Error) => showToast(err.message, 'error'),
  });

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const initials = user.name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200/80 bg-white px-4 py-5">
      {/* Brand logo */}
      <div className="mb-5 flex items-center gap-2.5 px-1">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-[#4F46E5] to-[#6366F1] text-xs font-bold tracking-tight text-white shadow-xs">
          MP
        </div>
        <span className="text-base font-bold tracking-tight text-slate-900">MailPulse</span>
      </div>

      {/* Account dropdown */}
      <div className="relative mb-5" ref={menuRef}>
        <button
          onClick={() => setMenuOpen((o) => !o)}
          className="flex w-full items-center gap-2.5 rounded-xl border border-gray-200 bg-gray-50/70 p-2.5 text-left transition-colors hover:bg-gray-100 cursor-pointer"
        >
          {user.avatarUrl && !avatarFailed ? (
            <img
              src={user.avatarUrl}
              alt={user.name}
              referrerPolicy="no-referrer"
              onError={() => setAvatarFailed(true)}
              className="h-8 w-8 rounded-full object-cover"
            />
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EEF2FF] text-xs font-semibold text-[#4F46E5]">
              {initials}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold text-gray-900">{user.name}</div>
            <div className="truncate text-[11px] text-gray-500">{user.email}</div>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
        </button>

        {menuOpen && (
          <div className="absolute left-0 right-0 top-full z-30 mt-1.5 rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg">
            {slack?.connected ? (
              <button
                onClick={() => {
                  setMenuOpen(false);
                  disconnectSlackMutation.mutate();
                }}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-100 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#4F46E5]" />
                  Slack ({slack.channel || 'connected'})
                </span>
                <span className="text-[11px] text-red-600">Disconnect</span>
              </button>
            ) : (
              <a
                href={`${API_URL}/api/slack/connect`}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-100"
              >
                <Hash className="h-3.5 w-3.5 text-gray-500" />
                Connect Slack
              </a>
            )}
            <div className="my-1 border-t border-gray-100" />
            <button
              onClick={() => logoutMutation.mutate()}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          </div>
        )}
      </div>

      {/* Compose button */}
      <button
        onClick={() => navigate('/compose')}
        className="mb-6 flex w-full items-center justify-center gap-2 rounded-xl border border-[#4F46E5] bg-white px-4 py-2.5 text-sm font-semibold text-[#4F46E5] transition-colors hover:bg-[#EEF2FF] cursor-pointer"
      >
        <PenSquare className="h-4 w-4" />
        Compose
      </button>

      {/* CORE navigation */}
      <div className="mb-2 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        CORE
      </div>
      <nav className="flex flex-col gap-1">
        <NavLink
          to="/scheduled"
          className={({ isActive }) =>
            `flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              isActive
                ? 'bg-[#EEF2FF] text-[#4F46E5]'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`
          }
        >
          <span className="flex items-center gap-2.5">
            <Clock className="h-4 w-4" />
            Scheduled
          </span>
          <span className="text-xs font-semibold">{stats?.scheduled ?? 0}</span>
        </NavLink>

        <NavLink
          to="/sent"
          className={({ isActive }) =>
            `flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              isActive
                ? 'bg-[#EEF2FF] text-[#4F46E5]'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`
          }
        >
          <span className="flex items-center gap-2.5">
            <Send className="h-4 w-4" />
            Sent
          </span>
          <span className="text-xs font-semibold">
            {(stats?.sent ?? 0) + (stats?.failed ?? 0)}
          </span>
        </NavLink>
      </nav>
    </aside>
  );
}
