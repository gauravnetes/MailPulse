import React, { useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { api } from './api/endpoints';
import { ToastProvider } from './components/ui/Toast';
import { DashboardLayout } from './components/layout/DashboardLayout';
import { LoginPage } from './pages/LoginPage';
import { EmailsListPage } from './pages/EmailsListPage';
import { ComposePage } from './pages/ComposePage';
import { EmailDetailPage } from './pages/EmailDetailPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function AppRoutes() {
  const [searchQuery, setSearchQuery] = useState('');

  const { data: user, isLoading, isError } = useQuery({
    queryKey: ['me'],
    queryFn: api.getMe,
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#F9FAFB]">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#00A859] border-t-transparent" />
      </div>
    );
  }

  if (isError || !user) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/scheduled" replace />} />
      <Route path="/compose" element={<ComposePage />} />
      <Route
        element={
          <DashboardLayout
            user={user}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
          />
        }
      >
        <Route path="/" element={<Navigate to="/scheduled" replace />} />
        <Route path="/dashboard" element={<Navigate to="/scheduled" replace />} />
        <Route
          path="/scheduled"
          element={<EmailsListPage mode="scheduled" searchQuery={searchQuery} />}
        />
        <Route
          path="/sent"
          element={<EmailsListPage mode="sent" searchQuery={searchQuery} />}
        />
        <Route path="/emails/:id" element={<EmailDetailPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/scheduled" replace />} />
    </Routes>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
