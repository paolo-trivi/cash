import { Component, type ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Un errore mentre si disegna una sezione non deve lasciare lo schermo vuoto.
 * Non usa né i dati né gli avvisi dell'app: deve funzionare anche se sono loro
 * a essersi rotti.
 */
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(cause: unknown) {
    console.error(cause);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="mx-auto flex min-h-[50dvh] max-w-sm flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <p>Qualcosa è andato storto. I dati salvati sono al sicuro.</p>
        <Button onClick={() => location.reload()}>
          <RotateCw aria-hidden="true" />
          Ricarica
        </Button>
      </div>
    );
  }
}
