import { createContext, useContext } from "react";

export const BottomBarInsetContext = createContext(0);
export const useBottomBarInset = () => useContext(BottomBarInsetContext);
