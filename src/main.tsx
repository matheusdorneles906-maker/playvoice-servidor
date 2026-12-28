import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Segurar na tela não abre menu de copiar (só dentro dos campos de digitar).
document.addEventListener('contextmenu', (e) => {
  const t = e.target as HTMLElement | null;
  if (!t || !t.closest('input, textarea, select, [contenteditable="true"]')) {
    e.preventDefault();
  }
});

createRoot(document.getElementById('root')!).render(<App />);
