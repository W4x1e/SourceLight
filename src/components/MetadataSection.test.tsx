import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const own = vi.hoisted(() => ({ captions: {} as Record<number, string | null> }));
vi.mock("../lib/api", () => ({
  api: {
    iptcSelection: vi.fn(async (ids: number[]) => {
      const none = { value: null, mixed: false };
      const caption = { value: own.captions[ids[0]!] ?? null, mixed: false };
      return { title: none, caption, creator: none, copyright: none, credit: none, usageTerms: none };
    }),
    setIptcField: vi.fn(async (ids: number[], _field: string, value: string | null) => {
      for (const id of ids) own.captions[id] = value;
    }),
    listIptcTemplates: vi.fn(async () => []),
  },
  fileUrl: (p: string) => p,
}));

import MetadataSection from "./MetadataSection";

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 10))));

describe("MetadataSection", () => {
  it("shows the next photo's own caption after one is saved by clicking on to it", async () => {
    own.captions = { 1: null, 2: "The second photo's own" };
    const { rerender } = render(<MetadataSection ids={[1]} />);
    await settle();
    fireEvent.click(screen.getByRole("button"));
    await settle();
    const caption = () => screen.getByLabelText("Caption", { selector: "textarea" }) as HTMLTextAreaElement;
    fireEvent.change(caption(), { target: { value: "For the first" } });
    fireEvent.blur(caption());
    rerender(<MetadataSection ids={[2]} />);
    await settle();
    expect(own.captions).toEqual({ 1: "For the first", 2: "The second photo's own" });
    expect(caption().value).toBe("The second photo's own");
  });
});
