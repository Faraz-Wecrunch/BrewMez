import type { ReactNode } from 'react';
import { useState } from 'react';
import { Dialog } from '../../components/ui';

/** C7 scan-again / small system screens. */
export function ScanScreen({
  title,
  message,
  children,
}: {
  title: string;
  message: string;
  children?: ReactNode;
}) {
  return (
    <main className="flex min-h-full items-center justify-center bg-slate-50 p-6">
      <div className="max-w-sm text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-900 text-2xl text-white">
          ☕
        </div>
        <h1 className="mt-4 text-lg font-semibold text-slate-900">{title}</h1>
        <p className="mt-2 text-sm text-slate-600">{message}</p>
        {children && <div className="mt-4 flex justify-center gap-2">{children}</div>}
        <PrivacyFooter />
      </div>
    </main>
  );
}

/** Section 10.1 and 16.10: the privacy note and the optional powered-by line. */
export function PrivacyFooter({ showPoweredBy = false }: { showPoweredBy?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <footer className="mt-8 text-center text-xs text-slate-500">
      <button type="button" className="underline" onClick={() => setOpen(true)}>
        Privacy
      </button>
      {showPoweredBy && <p className="mt-1">Powered by BrewMez</p>}
      <Dialog open={open} title="Privacy" onClose={() => setOpen(false)} footer={null}>
        <p className="text-sm text-slate-700">
          One cookie keeps your table session, and no personal data is stored.
        </p>
      </Dialog>
    </footer>
  );
}
