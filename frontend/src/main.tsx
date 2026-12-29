import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { AuthProvider } from './auth/AuthContext';
import { VisitorAuthProvider } from './auth/VisitorAuthContext';
import { ToastProvider } from './components/Toast';
import { ServerGate } from './components/ServerSettings';
import './styles.css';
import './visitor.css';

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <ServerGate>
            <VisitorAuthProvider>
              <App />
            </VisitorAuthProvider>
          </ServerGate>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
