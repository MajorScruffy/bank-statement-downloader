export type LoadStatus = "idle" | "loading" | "ready" | "error";

export type BulkStatus = "idle" | "downloading" | "done" | "error";

export interface BulkView {
  status: BulkStatus;
  current: number;
  total: number;
  failed: number;
  message?: string;
}

export type PopupScreen = "loading" | "ready" | "error" | "auth" | "reload";

export interface PopupState {
  screen: PopupScreen;
  bulk: BulkView;
  error?: { message: string; detail?: string };
  auth?: { bankName: string; message?: string; loginUrl?: string };
  reloadTabId?: number;
  bankName: string;
  tabId?: number;
}
