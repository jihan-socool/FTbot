import { useSafeAreaInsets } from "react-native-safe-area-context";

export const HOME_BAR_HEIGHT = 62;

export function useHomeBarLayout() {
  const { bottom } = useSafeAreaInsets();
  const offset = Math.max(bottom - 10, 12);
  return { offset, space: offset + HOME_BAR_HEIGHT };
}
