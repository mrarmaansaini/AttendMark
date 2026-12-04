import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import './firebase';
import App from './App';
import './index.css';

registerSW({
  immediate: false,
  onRegisterError: () => {
    // Ignore SW registration failure in unsupported embedded contexts
  }
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
