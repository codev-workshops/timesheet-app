import React, { useState, useEffect, useRef, type ReactNode } from 'react';
import { type User } from '../types/api';
import apiClient, { AUTH_TOKEN_KEY } from '../api/client';
import { AuthContext, type AuthContextType } from './AuthContextValue';

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const checked = useRef(false);

  useEffect(() => {
    if (checked.current) return;
    checked.current = true;
    const checkAuth = async () => {
      try {
        const location = new URL(window.location.href);
        if (location.pathname === '/login' && location.searchParams.get('oidc') === 'complete') {
          const response = await apiClient.completeSsoLogin();
          localStorage.setItem(AUTH_TOKEN_KEY, response.token);
          setUser(response.user);
        } else if (localStorage.getItem(AUTH_TOKEN_KEY)) {
          const response = await apiClient.getCurrentUser();
          setUser(response.user);
        }
      } catch {
        localStorage.removeItem(AUTH_TOKEN_KEY);
      } finally {
        setIsLoading(false);
      }
    };

    checkAuth();
  }, []);

  const login = async (email: string) => {
    try {
      const response = await apiClient.login(email);
      localStorage.setItem(AUTH_TOKEN_KEY, response.token);
      setUser(response.user);
    } catch (error) {
      console.error('Login failed:', error);
      throw error;
    }
  };

  const logout = () => {
    setUser(null);
    localStorage.removeItem(AUTH_TOKEN_KEY);
  };

  const value: AuthContextType = {
    user,
    login,
    logout,
    isLoading,
    isAuthenticated: !!user,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
