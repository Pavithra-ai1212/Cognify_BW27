import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastOptions {
  message: string;
  tone?: ToastTone;
  durationMs?: number;
}

interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  showToast: (options: ToastOptions) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_STYLES: Record<
  ToastTone,
  {
    border: string;
    iconClass: string;
    label: string;
    Icon: typeof Info;
  }
> = {
  info: {
    border: 'border-sky-400/40',
    iconClass: 'text-sky-300',
    label: 'Notice',
    Icon: Info,
  },
  success: {
    border: 'border-emerald-400/40',
    iconClass: 'text-emerald-300',
    label: 'Completed',
    Icon: CheckCircle2,
  },
  warning: {
    border: 'border-amber-400/45',
    iconClass: 'text-amber-300',
    label: 'Warning',
    Icon: TriangleAlert,
  },
  error: {
    border: 'border-red-400/45',
    iconClass: 'text-red-300',
    label: 'Error',
    Icon: AlertCircle,
  },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const counterRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    ({ message, tone = 'info', durationMs = 4200 }: ToastOptions) => {
      counterRef.current += 1;
      const id = `rf-toast-${Date.now()}-${counterRef.current}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);

      if (durationMs > 0) {
        const timer = window.setTimeout(() => {
          dismissToast(id);
        }, durationMs);
        timersRef.current.set(id, timer);
      }
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const value = useMemo(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-relevant="additions text"
        className="fixed bottom-24 right-4 left-4 sm:left-auto z-[70] flex flex-col gap-2.5 sm:w-full sm:max-w-sm pointer-events-none"
      >
        {toasts.map((toast) => {
          const style = TONE_STYLES[toast.tone];
          const Icon = style.Icon;
          return (
            <div
              key={toast.id}
              role={toast.tone === 'error' ? 'alert' : 'status'}
              className={`rf-toast-in pointer-events-auto flex items-start gap-3 rounded-xl bg-[var(--bg-elevated)] border ${style.border} px-4 py-3 text-slate-100 shadow-2xl`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 mt-0.5 ${style.iconClass}`}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1 text-xs leading-relaxed">
                <span className="sr-only">{style.label}: </span>
                <p className="text-slate-100">{toast.message}</p>
              </div>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="min-w-[28px] min-h-[28px] -mr-1 -mt-0.5 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider.');
  }
  return ctx;
}
