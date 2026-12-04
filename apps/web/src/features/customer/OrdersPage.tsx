import type { CustomerMenu, Order, OrderTicket } from '@brewmez/shared';
import { formatMoney, REJECT_REASONS } from '@brewmez/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Alert, Button, EmptyState, ErrorState, Loading, UnstableBanner } from '../../components/ui';
import { api, ApiError, errorMessage } from '../../lib/api';
import { fetchMenu } from '../../lib/customer-api';
import { useCustomerEvents } from '../../lib/events';
import { useOnline } from '../../lib/online';
import { loadSession } from '../../lib/table';
import { PrivacyFooter, ScanScreen } from './ScanScreen';
import { useCart } from './store';

const STATUS_LABEL: Record<Order['status'], string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  expired: 'Expired',
  completed: 'Completed',
};

const STATUS_TONE: Record<Order['status'], string> = {
  pending: 'bg-amber-100 text-amber-800',
  accepted: 'bg-blue-100 text-blue-800',
  rejected: 'bg-red-100 text-red-800',
  cancelled: 'bg-slate-200 text-slate-700',
  expired: 'bg-slate-200 text-slate-700',
  completed: 'bg-green-100 text-green-800',
};

const STATION_LABEL = { bar: 'Drinks', kitchen: 'Food' } as const;
const PROGRESS = [
  { status: 'new', label: 'Received' },
  { status: 'preparing', label: 'Preparing' },
  { status: 'ready', label: 'Ready' },
  { status: 'served', label: 'Served' },
] as const;

function when(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

function summary(order: Order): string {
  const names = order.items.map((line) => `${line.quantity}× ${line.itemName}`);
  if (names.length <= 2) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} +${names.length - 2} more`;
}

function countdown(expiresAt: string, now: number): string {
  const seconds = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function SessionExpired() {
  return (
    <ScanScreen
      title="Scan again"
      message="This table session ended, please scan the QR code on your table again."
    />
  );
}

function useOrders(session: ReturnType<typeof loadSession>, unstable: boolean) {
  return useQuery({
    queryKey: ['customer-orders'],
    queryFn: () => api.get<Order[]>('/api/c/orders'),
    enabled: Boolean(session),
    refetchInterval: unstable ? 10_000 : false,
  });
}

/** C5 list: this device's orders from the last 24 hours, newest first. */
export function OrdersPage() {
  const session = loadSession();
  const online = useOnline();
  const { unstable } = useCustomerEvents(Boolean(session));
  const orders = useOrders(session, unstable);
  const canSeeBill = orders.data?.some(
    (order) => order.status === 'accepted' || order.status === 'completed',
  );

  if (!session) return <Navigate to="/" replace />;
  if (orders.isError && orders.error instanceof ApiError && orders.error.code === 'session_expired') {
    return <SessionExpired />;
  }
  if (orders.isPending) {
    return (
      <main className="p-4">
        <Loading label="Loading your orders" />
      </main>
    );
  }
  if (orders.isError) {
    return (
      <main className="p-4">
        <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-full w-full max-w-2xl bg-white pb-8">
      {!online && (
        <div className="bg-slate-900 px-4 py-2 text-center text-sm text-white">
          You are offline. Some things may not update.
        </div>
      )}
      {unstable && <UnstableBanner />}
      <header className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
        <div>
          <Link to="/menu" className="text-sm text-slate-600 underline">
            Back to menu
          </Link>
          <h1 className="mt-1 text-lg font-semibold text-slate-900">Your orders</h1>
          <p className="text-xs text-slate-500">Table {session.tableLabel}</p>
        </div>
        <Button variant="secondary" onClick={() => void orders.refetch()}>
          Refresh
        </Button>
      </header>

      {canSeeBill && (
        <div className="px-4 pt-3">
          <Link
            to="/bill"
            className="inline-flex rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-100"
          >
            View table bill
          </Link>
        </div>
      )}

      {orders.data.length === 0 ? (
        <div className="p-4">
          <EmptyState>No orders yet.</EmptyState>
          <Link
            to="/menu"
            className="mt-4 inline-flex rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white"
          >
            Browse the menu
          </Link>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 px-4">
          {orders.data.map((order) => (
            <li key={order.id}>
              <Link to={`/orders/${order.id}`} className="block py-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{order.shortCode}</p>
                    <p className="text-sm text-slate-600">{summary(order)}</p>
                    <p className="mt-1 text-xs text-slate-500">{when(order.createdAt)}</p>
                  </div>
                  <div className="text-right">
                    <span
                      className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${STATUS_TONE[order.status]}`}
                    >
                      {STATUS_LABEL[order.status]}
                    </span>
                    <p className="mt-2 text-sm font-medium text-slate-900">
                      {formatMoney(order.totalMinor, session.currency)}
                    </p>
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <PrivacyFooter showPoweredBy={session.brand.showPoweredBy} />
    </main>
  );
}

function ProgressStrip({ ticket }: { ticket: OrderTicket }) {
  const current = PROGRESS.findIndex((step) => step.status === ticket.status);
  return (
    <div className="mt-3">
      <p className="text-sm font-medium text-slate-900">{STATION_LABEL[ticket.station]}</p>
      <ol className="mt-2 grid grid-cols-4 gap-1 text-center text-[11px]">
        {PROGRESS.map((step, index) => {
          const done = current >= index;
          return (
            <li
              key={step.status}
              className={`rounded px-1 py-1 ${
                done ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500'
              }`}
            >
              {step.label}
            </li>
          );
        })}
      </ol>
      {ticket.status === 'cancelled' && (
        <p className="mt-1 text-xs text-slate-500">This station was cancelled.</p>
      )}
    </div>
  );
}

function findLiveItem(menu: CustomerMenu, itemId: string) {
  for (const category of menu.categories) {
    const item = category.items.find((entry) => entry.id === itemId);
    if (item) return item;
  }
  return undefined;
}

/** C5 detail: pending countdown, reject/expire messages, station progress and reorder. */
export function OrderDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const session = loadSession();
  const online = useOnline();
  const { unstable } = useCustomerEvents(Boolean(session && id));
  const queryClient = useQueryClient();
  const [now, setNow] = useState(Date.now());
  const [cancelling, setCancelling] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);
  const [reorderNotice, setReorderNotice] = useState('');
  const [reordered, setReordered] = useState(false);

  const order = useQuery({
    queryKey: ['customer-order', id],
    queryFn: () => api.get<Order>(`/api/c/orders/${id}`),
    enabled: Boolean(session && id),
    refetchInterval: unstable ? 10_000 : false,
  });

  const status = order.data?.status;
  useEffect(() => {
    if (status !== 'pending') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);

  if (!session) return <Navigate to="/" replace />;
  if (
    (order.isError && order.error instanceof ApiError && order.error.code === 'session_expired') ||
    (actionError instanceof ApiError && actionError.code === 'session_expired')
  ) {
    return <SessionExpired />;
  }
  if (order.isPending) {
    return (
      <main className="p-4">
        <Loading label="Loading this order" />
      </main>
    );
  }
  if (order.isError) {
    return (
      <main className="p-4">
        <ErrorState error={order.error} onRetry={() => void order.refetch()} />
      </main>
    );
  }

  const data = order.data;
  const remaining = new Date(data.expiresAt).getTime() - now;
  const pendingExpired = data.status === 'pending' && remaining <= 0;
  const rejectReason =
    data.rejectReason &&
    (REJECT_REASONS[data.rejectReason as keyof typeof REJECT_REASONS] ?? data.rejectReason);

  async function cancelOrder() {
    setCancelling(true);
    setActionError(null);
    try {
      const updated = await api.post<Order>(`/api/c/orders/${data.id}/cancel`);
      queryClient.setQueryData(['customer-order', data.id], updated);
      await queryClient.invalidateQueries({ queryKey: ['customer-orders'] });
    } catch (caught) {
      setActionError(caught);
      if (caught instanceof ApiError && caught.code === 'invalid_transition') {
        void order.refetch();
      }
    } finally {
      setCancelling(false);
    }
  }

  async function reorder() {
    setReordering(true);
    setActionError(null);
    setReorderNotice('');
    try {
      const menu = await fetchMenu(session!.qrToken);
      useCart.getState().setTable(session!.qrToken);
      let added = 0;
      let skipped = 0;

      for (const line of data.items) {
        if (line.voided) continue;
        const item = findLiveItem(menu, line.itemId);
        const size = item?.sizes.find((entry) => entry.id === line.sizeId);
        if (!item || !item.available || !size) {
          skipped += 1;
          continue;
        }

        const chosen = item.optionGroups.flatMap((group) =>
          group.options.filter(
            (option) => line.optionIds.includes(option.id) && option.available,
          ),
        );
        const rulesHold = item.optionGroups.every((group) => {
          const count = chosen.filter((option) =>
            group.options.some((entry) => entry.id === option.id),
          ).length;
          return count >= group.minSelect && count <= group.maxSelect;
        });
        if (!rulesHold) {
          skipped += 1;
          continue;
        }

        const unitPriceMinor =
          size.priceMinor +
          chosen.reduce((sum, option) => sum + option.priceDeltaMinor, 0);
        useCart.getState().add({
          itemId: item.id,
          sizeId: size.id,
          quantity: line.quantity,
          optionIds: chosen.map((option) => option.id),
          note: line.note ?? '',
          itemName: item.name,
          sizeName: size.name,
          optionNames: chosen.map((option) => option.name),
          unitPriceMinor,
        });
        added += 1;
      }

      setReordered(added > 0);
      setReorderNotice(
        skipped > 0
          ? `${skipped} ${skipped === 1 ? 'item is' : 'items are'} no longer available and ${
              skipped === 1 ? 'was' : 'were'
            } skipped.`
          : added > 0
            ? 'Added to your cart.'
            : '',
      );
    } catch (caught) {
      setActionError(caught);
    } finally {
      setReordering(false);
    }
  }

  return (
    <main className="mx-auto min-h-full w-full max-w-2xl bg-white pb-8">
      {!online && (
        <div className="bg-slate-900 px-4 py-2 text-center text-sm text-white">
          You are offline. Some things may not update.
        </div>
      )}
      {unstable && <UnstableBanner />}
      <header className="flex items-start justify-between gap-2 border-b border-slate-200 px-4 py-3">
        <div>
          <Link to="/orders" className="text-sm text-slate-600 underline">
            Back to orders
          </Link>
          <h1 className="mt-1 text-lg font-semibold text-slate-900">{data.shortCode}</h1>
          <p className="text-xs text-slate-500">{when(data.createdAt)}</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span
            className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${STATUS_TONE[data.status]}`}
          >
            {STATUS_LABEL[data.status]}
          </span>
          <Button variant="secondary" onClick={() => void order.refetch()}>
            Refresh
          </Button>
        </div>
      </header>

      {Boolean(actionError) && (
        <div className="px-4 pt-3">
          <Alert tone="error">{errorMessage(actionError)}</Alert>
        </div>
      )}
      {reorderNotice && (
        <div className="px-4 pt-3">
          <Alert tone={reordered ? 'info' : 'warning'}>{reorderNotice}</Alert>
          {reordered && (
            <Link to="/cart" className="mt-2 inline-block text-sm text-slate-700 underline">
              Go to cart
            </Link>
          )}
        </div>
      )}

      {data.status === 'pending' && !pendingExpired && (
        <div className="px-4 pt-3">
          <Alert tone="info">
            Waiting for staff to confirm. Expires in {countdown(data.expiresAt, now)}.
          </Alert>
          <Button
            variant="secondary"
            className="mt-2"
            disabled={cancelling}
            onClick={() => void cancelOrder()}
          >
            {cancelling ? 'Cancelling…' : 'Cancel order'}
          </Button>
        </div>
      )}

      {(pendingExpired || data.status === 'expired') && (
        <div className="px-4 pt-3">
          <Alert tone="warning">
            This order was not confirmed, please try again or ask staff.
          </Alert>
          <Button className="mt-2" disabled={reordering} onClick={() => void reorder()}>
            {reordering ? 'Adding to cart…' : 'Reorder'}
          </Button>
        </div>
      )}

      {data.status === 'rejected' && (
        <div className="px-4 pt-3">
          <Alert tone="error">
            This order was rejected{rejectReason ? `: ${rejectReason}` : '.'}
          </Alert>
          <Button className="mt-2" disabled={reordering} onClick={() => void reorder()}>
            {reordering ? 'Adding to cart…' : 'Reorder'}
          </Button>
        </div>
      )}

      {data.status === 'cancelled' && (
        <div className="px-4 pt-3">
          <Alert tone="info">This order was cancelled.</Alert>
          <Button className="mt-2" disabled={reordering} onClick={() => void reorder()}>
            {reordering ? 'Adding to cart…' : 'Reorder'}
          </Button>
        </div>
      )}

      {data.status === 'completed' && (
        <div className="px-4 pt-3">
          <Alert tone="info">
            Served. Total {formatMoney(data.totalMinor, session.currency)}.
          </Alert>
        </div>
      )}

      {data.status === 'accepted' && data.tickets.length > 0 && (
        <section className="px-4 pt-4">
          {data.tickets.map((ticket) => (
            <ProgressStrip key={ticket.id} ticket={ticket} />
          ))}
        </section>
      )}

      <section className="mt-4 px-4">
        <h2 className="text-sm font-semibold text-slate-900">Order</h2>
        <ul className="mt-2 divide-y divide-slate-100">
          {data.items.map((line) => (
            <li key={line.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className={`font-medium ${line.voided ? 'text-slate-400 line-through' : 'text-slate-900'}`}>
                    {line.quantity}× {line.itemName}
                  </p>
                  <p className="text-sm text-slate-500">
                    {line.sizeName}
                    {line.options.length > 0 &&
                      ` · ${line.options.map((option) => option.name).join(', ')}`}
                  </p>
                  {line.note && <p className="mt-1 text-xs text-slate-500">{line.note}</p>}
                </div>
                <p className="shrink-0 text-sm font-medium text-slate-900">
                  {formatMoney(line.lineTotalMinor, session.currency)}
                </p>
              </div>
            </li>
          ))}
        </ul>
        {data.note && <p className="mt-2 text-sm text-slate-600">Note: {data.note}</p>}
        <div className="mt-3 flex items-center justify-between border-t border-slate-200 pt-3">
          <span className="text-sm text-slate-600">
            {data.paymentPref === 'table' ? 'Pay at table' : 'Pay at counter'}
          </span>
          <span className="text-lg font-semibold text-slate-900">
            {formatMoney(data.totalMinor, session.currency)}
          </span>
        </div>
      </section>

      <PrivacyFooter showPoweredBy={session.brand.showPoweredBy} />
    </main>
  );
}
