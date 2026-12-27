import type { Customer } from "../ftbot/crm";
import { OPEN_STAGES, type OpenStage, waitingCustomers } from "./business";
import type { TodoRow } from "./dashboard";

export type HomeTask =
  | { kind: "chat"; key: string; todo: TodoRow }
  | { kind: "stage"; key: string; stage: OpenStage; count: number };

export function homeTasks(todos: readonly TodoRow[], customers: readonly Customer[]): HomeTask[] {
  const chat = (todo: TodoRow): HomeTask => ({ kind: "chat", key: todo.key, todo });
  return [
    ...todos.filter((todo) => todo.reason === "waiting").map(chat),
    ...OPEN_STAGES.flatMap((stage): HomeTask[] => {
      const count = waitingCustomers(customers, stage).length;
      return count ? [{ kind: "stage", key: `stage:${stage}`, stage, count }] : [];
    }),
    ...todos.filter((todo) => todo.reason === "unread").map(chat),
  ];
}

export type FollowUp =
  | { kind: "chat"; key: string; at: number; todo: TodoRow }
  | { kind: "customer"; key: string; at: number; customer: Customer };

export function followUps(todos: readonly TodoRow[], customers: readonly Customer[]): FollowUp[] {
  const oldest = (a: FollowUp, b: FollowUp) => a.at - b.at;
  const chats = (reason: TodoRow["reason"]) =>
    todos
      .filter((todo) => todo.reason === reason)
      .map((todo): FollowUp => ({ kind: "chat", key: todo.key, at: Date.parse(todo.at), todo }))
      .sort(oldest);
  return [
    ...chats("waiting"),
    ...customers
      .filter((customer) => (OPEN_STAGES as readonly unknown[]).includes(customer.stage))
      .map((customer): FollowUp => ({
        kind: "customer",
        key: `customer:${customer.id}`,
        at: customer.lastContactAt ?? customer.updatedAt,
        customer,
      }))
      .sort(oldest),
    ...chats("unread"),
  ];
}

export function weekOf(day: Date): Date[] {
  const monday = new Date(day.getFullYear(), day.getMonth(), day.getDate() - ((day.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index));
}
