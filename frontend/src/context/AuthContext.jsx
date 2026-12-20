import { createContext, useContext, useEffect, useState } from 'react';
import { apiFetch, getToken, setToken } from '../lib/api.js';
import { translations } from '../i18n/translations.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [site, setSite] = useState(null);
  const [loading, setLoading] = useState(Boolean(getToken()));
  const [lang, setLang] = useState(() => localStorage.getItem('crewpay_lang') || 'en');

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    apiFetch('/auth/me')
      .then((data) => {
        setUser(data.user);
        setSite(data.site || null);
      })
      .catch(() => {
        setToken('');
        setUser(null);
        setSite(null);
      })
      .finally(() => setLoading(false));
  }, []);

  function loginWithSession(token, nextUser) {
    setToken(token);
    setUser(nextUser);
    if (nextUser?.site_id) {
      apiFetch('/auth/me')
        .then((d) => setSite(d.site || null))
        .catch(() => {});
    }
  }

  function logout() {
    setToken('');
    setUser(null);
    setSite(null);
  }

  function toggleLang() {
    const next = lang === 'en' ? 'hi' : 'en';
    setLang(next);
    localStorage.setItem('crewpay_lang', next);
  }

  const t = translations[lang] || translations.en;

  return (
    <AuthContext.Provider value={{ user, site, loading, lang, t, toggleLang, loginWithSession, logout, setUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
