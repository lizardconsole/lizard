export interface SaveFooterState {
  dirty: boolean;
  save(): Promise<void>;
}
