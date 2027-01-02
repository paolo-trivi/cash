import { createRoot } from 'react-dom/client';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { followNotifications } from './lib/push';
import { StoreProvider } from './lib/store';
import { trackKeyboard } from './lib/viewport';
import './styles.css';

// Chiaro o scuro come il dispositivo, anche quando cambia a pagina aperta.
const dark = matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () =>
  document.documentElement.classList.toggle('dark', dark.matches);
applyTheme();
dark.addEventListener('change', applyTheme);
trackKeyboard();
followNotifications();

createRoot(document.getElementById('app')!).render(
  <ErrorBoundary>
    <TooltipProvider>
      <Toaster>
        <StoreProvider>
          <App />
        </StoreProvider>
      </Toaster>
    </TooltipProvider>
  </ErrorBoundary>,
);
