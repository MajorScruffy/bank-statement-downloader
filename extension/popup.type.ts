import type { Account, Statement } from "../bank/bank.types";

export type LoadStatus = "idle" | "loading" | "ready" | "error";
export type DownloadStatus = "loading" | "done" | "error";

export interface StatementView {
  status: LoadStatus;
  items: Statement[];
  error?: { message: string; detail?: string };
}

export interface DownloadView {
  status: DownloadStatus;
  message?: string;
}

export type PopupScreen = "loading" | "ready" | "error" | "auth" | "reload";

export interface PopupState {
  screen: PopupScreen;
  accounts: Account[];
  statements: Record<string, StatementView>;
  expandedAccountId?: string;
  downloads: Record<string, DownloadView>;
  error?: { message: string; detail?: string };
  auth?: { bankName: string; message?: string; loginUrl?: string };
  reloadTabId?: number;
  bankName: string;
  profileName: string;
  tabId?: number;
}
