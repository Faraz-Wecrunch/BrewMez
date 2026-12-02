import type { AuthSession } from '@brewmez/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Alert, Button, Input, Loading } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { useMe } from '../../lib/session';

// A1 (Today) and A8 (Audit) arrive with their own chunks.
const NAV = [
  { to: '/admin/menu', label: 'Menu' },
  { to: '/admin/option-groups', label: 'Option groups' },
  { to: '/admin/tables', label: 'Tables' },
  { to: '/admin/staff', label: 'Staff' },
  { to: '/admin/settings', label: 'Settings' },
];

export function AdminLayout() {
  const me = useMe();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const logout = useMutation({
    mutationFn: () => api.post<{ ok: true }>('/api/s/auth/logout'),
    onSettled: () => {
      queryClient.clear();
      navigate('/admin/login', { replace: true });
    },
  });

  if (me.isPending) {
    return (
      <main className="p-8">
        <Loading />
      </main>
    );
  }
  if (me.isError) {
    return <Navigate to="/admin/login" replace state={{ from: location.pathname }} />;
  }
  if (me.data.user.mustChangePassword) return <ChangePasswordScreen />;

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <aside className="border-b border-slate-200 bg-white p-4 lg:flex lg:w-60 lg:flex-col lg:border-r lg:border-b-0">
        <div className="mb-4">
          <p className="text-xs tracking-wide text-slate-500 uppercase">{me.data.brand.name}</p>
          <p className="text-sm font-medium text-slate-900">{me.data.user.name}</p>
          <p className="text-xs text-slate-500 capitalize">{me.data.user.role}</p>
        </div>
        <nav className="flex flex-wrap gap-1 lg:flex-col">
          {NAV.map((entry) => (
            <NavLink
              key={entry.to}
              to={entry.to}
              className={({ isActive }) =>
                `rounded-md px-3 py-2 text-sm ${isActive ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'}`
              }
            >
              {entry.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-4 lg:mt-auto">
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
          >
            Sign out
          </Button>
        </div>
      </aside>
      <main className="flex-1 p-4 lg:p-8">
        <Outlet />
      </main>
    </div>
  );
}

/** Section 16.8: a temporary password must be replaced before any other screen works. */
function ChangePasswordScreen() {
  const queryClient = useQueryClient();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const change = useMutation({
    mutationFn: () =>
      api.post<{ ok: true }>('/api/s/auth/change-password', { currentPassword, newPassword }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    },
  });

  return (
    <main className="flex min-h-full items-center justify-center bg-slate-100 p-4">
      <form
        className="w-full max-w-sm space-y-4 rounded-xl bg-white p-6 shadow"
        onSubmit={(event) => {
          event.preventDefault();
          change.mutate();
        }}
      >
        <h1 className="text-xl font-semibold text-slate-900">Change your password</h1>
        <p className="text-sm text-slate-500">
          Your password was set by the owner. Choose your own before continuing.
        </p>
        <Input
          label="Temporary password"
          type="password"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
        />
        <Input
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          hint="At least 10 characters"
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
        />
        {change.isError && <Alert>{errorMessage(change.error)}</Alert>}
        <Button type="submit" className="w-full" disabled={change.isPending}>
          Save new password
        </Button>
      </form>
    </main>
  );
}
