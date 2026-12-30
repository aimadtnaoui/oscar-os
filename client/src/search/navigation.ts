import { createContext, useContext } from "react";
import type { Section, Target } from "../../../shared/search";

const routes = {
  goals: "goals",
  monthly: "goals",
  finance: "finance",
  debts: "finance",
  habits: "discipline",
  moments: "vault",
  vision: "vault",
  ideas: "vault",
  future: "vault",
  reminders: "settings",
} as const satisfies Record<Section, string>;
export function destination(section: Section) {
  return routes[section];
}
export const SearchNavigation = createContext<{
  target: Target | undefined;
  jump: (target: Target) => void;
}>({ target: undefined, jump: () => {} });
export function useTarget() {
  return useContext(SearchNavigation).target;
}
