"use client";

import { createContext, useContext } from "react";
import { DEFAULT_LOCALE, type Locale, type Text } from ".";
import { formatFor } from "./format";

const Context = createContext<Locale>(DEFAULT_LOCALE);

export const LocaleProvider = ({ locale, children }: { locale: Locale; children: React.ReactNode }) => <Context.Provider value={locale}>{children}</Context.Provider>;
export const useLocale = () => useContext(Context);
export const useText = <T,>(words: Text<T>): T => words[useLocale()];
export const useFormat = () => formatFor(useLocale());
