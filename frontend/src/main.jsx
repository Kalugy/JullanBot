import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './app/App.jsx';
import { PreferencesProvider } from './app/PreferencesContext.jsx';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <PreferencesProvider><App /></PreferencesProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
