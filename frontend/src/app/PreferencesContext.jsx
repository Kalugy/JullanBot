import { createContext, useContext, useEffect, useMemo, useState } from 'react';

const STORAGE_KEY = 'meet-notes.preferences.v1';
const defaults = {
  localAccessToken: '',
  transcriptionModel: 'gpt-live-transcribe',
  recordingConsent: false,
  appearance: 'light',
  fontSize: 'medium',
};
const PreferencesContext = createContext(null);

function readPreferences() {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') }; }
  catch { return defaults; }
}

export function PreferencesProvider({ children }) {
  const [preferences, setPreferences] = useState(readPreferences);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    document.documentElement.dataset.theme = preferences.appearance;
    document.documentElement.dataset.fontSize = preferences.fontSize;
  }, [preferences]);

  const value = useMemo(() => ({
    preferences,
    updatePreferences: patch => setPreferences(current => ({ ...current, ...patch })),
  }), [preferences]);

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences() {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error('usePreferences must be used inside PreferencesProvider.');
  return value;
}
