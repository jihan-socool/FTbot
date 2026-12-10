import { createContext, useContext } from "react";

/** True while the app lock or the app-switcher shield covers the screen; native modals must close then. */
export const Covered = createContext(false);

export const useCovered = () => useContext(Covered);
