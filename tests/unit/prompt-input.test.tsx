// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input";

const renderComposer = (
  onSubmit: (message: PromptInputMessage) => void | Promise<void>,
) =>
  render(
    <PromptInput onSubmit={onSubmit}>
      <PromptInputBody>
        <PromptInputTextarea name="message" aria-label="Message" />
      </PromptInputBody>
      <PromptInputFooter>
        <PromptInputSubmit />
      </PromptInputFooter>
    </PromptInput>,
  );

describe("conversation prompt composer", () => {
  it("submits an empty draft without breaking the form", async () => {
    const onSubmit = vi.fn();
    renderComposer(onSubmit);

    fireEvent.submit(screen.getByRole("textbox", { name: "Message" }).closest("form")!);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].text).toBe("");
  });

  it("preserves and submits multiline text", async () => {
    const onSubmit = vi.fn();
    renderComposer(onSubmit);
    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "First line\nSecond line\nThird line" },
    });
    fireEvent.submit(textarea.closest("form")!);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].text).toBe(
      "First line\nSecond line\nThird line",
    );
  });

  it("locks the submit action while an async request is pending", async () => {
    let resolveSubmit!: () => void;
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSubmit = resolve;
        }),
    );
    renderComposer(onSubmit);
    const textarea = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(textarea, { target: { value: "Send once" } });

    fireEvent.submit(textarea.closest("form")!);
    fireEvent.submit(textarea.closest("form")!);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect((screen.getByRole("button", { name: "Sending message" }) as HTMLButtonElement).disabled).toBe(true);

    resolveSubmit();
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it("exposes an accessible cancel action while a request is streaming", () => {
    const onStop = vi.fn();
    render(<PromptInputSubmit status="streaming" onStop={onStop} />);

    const cancelButton = screen.getByRole("button", { name: "Cancel request" });
    expect((cancelButton as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(cancelButton);
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
