// Which person's data the app shows. Each profile has its own banks, categories and totals.
// (Not a login: it's for testing with a friend on your own Mac. Real accounts come later.)
import { createContext, createElement, useContext, useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { setApiProfile } from './api';

const KEY = 'profile';
const ProfileContext = createContext({ profileId: 1, setProfileId: () => {} });

export function ProfileProvider({ children }) {
  const [profileId, setId] = useState(null);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then(v => { const id = Number(v) > 0 ? Number(v) : 1; setApiProfile(id); setId(id); })
      .catch(() => { setApiProfile(1); setId(1); });
  }, []);

  const setProfileId = id => {
    setApiProfile(id);
    setId(id);
    AsyncStorage.setItem(KEY, String(id)).catch(() => {});
  };

  if (profileId === null) return null; // wait a moment so nothing loads the wrong person's data
  return createElement(ProfileContext.Provider, { value: { profileId, setProfileId } }, children);
}

export const useProfile = () => useContext(ProfileContext);
