import { expect, it, vi } from "vitest";

vi.mock("./lib/api", () => ({ api: { backupCatalogueIfDue: vi.fn() } }));
vi.mock("./lib/dialogs", () => ({ toast: vi.fn(), confirm: vi.fn() }));

import { api } from "./lib/api";
import { toast } from "./lib/dialogs";
import { useStore } from "./store";

it("says when the day's catalogue backup fails", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(api.backupCatalogueIfDue).mockRejectedValue("the disk is full");
  await useStore.getState().takeDailyBackup();
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("the disk is full"), "error", expect.anything());
});
