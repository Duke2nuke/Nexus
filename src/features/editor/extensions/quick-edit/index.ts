import { Tooltip, showTooltip, keymap, EditorView, repositionTooltips, ViewPlugin } from "@codemirror/view";
import { StateField, EditorState, StateEffect } from "@codemirror/state";

import { fetcher } from "./fetcher";

export const showQuickEditEffect = StateEffect.define<boolean>();

export const quickEditState = StateField.define<boolean>({
  create() {
    return false;
  },

  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(showQuickEditEffect)) {
        return effect.value;
      }
    }
    if (transaction.selection) {
      const selection = transaction.state.selection.main;
      if (selection.empty) {
        return false;
      }
    }
    return value;
  },
});

/**
 * ViewPlugin that observes editor container and viewport resize events to
 * keep the quick-edit popover accurately anchored and prevent stale positioning.
 * If positioning becomes invalid (e.g. selection anchor coordinates unavailable),
 * it cleanly closes the quick-edit popover.
 */
export const quickEditResizePlugin = ViewPlugin.fromClass(
  class {
    private resizeObserver: ResizeObserver | null = null;
    private onWindowResize: (() => void) | null = null;
    private scheduledFrame: number | null = null;
    private destroyed = false;
    private currentGeneration = 0;

    readonly view: EditorView;

    constructor(view: EditorView) {
      this.view = view;
      this.handleResize = this.handleResize.bind(this);

      if (typeof ResizeObserver !== "undefined") {
        this.resizeObserver = new ResizeObserver(this.handleResize);
        if (this.view.dom) {
          this.resizeObserver.observe(this.view.dom);
        }
        if (this.view.dom.parentElement) {
          this.resizeObserver.observe(this.view.dom.parentElement);
        }
      }

      if (typeof window !== "undefined") {
        this.onWindowResize = this.handleResize;
        window.addEventListener("resize", this.onWindowResize);
      }
    }

    private handleResize(): void {
      if (this.destroyed) return;

      const isQuickEditActive = this.view.state.field(quickEditState, false);
      if (!isQuickEditActive) return;

      if (this.scheduledFrame !== null) {
        cancelAnimationFrame(this.scheduledFrame);
      }

      const generation = ++this.currentGeneration;

      this.scheduledFrame = requestAnimationFrame(() => {
        this.scheduledFrame = null;
        if (this.destroyed || generation !== this.currentGeneration) return;

        const stillActive = this.view.state.field(quickEditState, false);
        if (!stillActive) return;

        const selection = this.view.state.selection.main;
        if (selection.empty) {
          this.view.dispatch({ effects: showQuickEditEffect.of(false) });
          return;
        }

        // Verify if anchor coordinate can be resolved accurately
        let coords = null;
        try {
          coords = this.view.coordsAtPos(selection.to);
        } catch {
          coords = null;
        }

        if (!coords) {
          // If anchor coordinates are unavailable (e.g. scrolled or resized off-viewport),
          // dismiss popover cleanly rather than remaining visibly misplaced.
          this.view.dispatch({ effects: showQuickEditEffect.of(false) });
          return;
        }

        repositionTooltips(this.view);
      });
    }

    destroy(): void {
      this.destroyed = true;
      if (this.scheduledFrame !== null) {
        cancelAnimationFrame(this.scheduledFrame);
        this.scheduledFrame = null;
      }
      if (this.resizeObserver) {
        this.resizeObserver.disconnect();
        this.resizeObserver = null;
      }
      if (this.onWindowResize && typeof window !== "undefined") {
        window.removeEventListener("resize", this.onWindowResize);
        this.onWindowResize = null;
      }
    }
  }
);

const createQuickEditTooltip = (state: EditorState): readonly Tooltip[] => {
  const selection = state.selection.main;

  if (selection.empty) {
    return [];
  }

  const isQuickEditActive = state.field(quickEditState);
  if (!isQuickEditActive) {
    return [];
  }

  return [
    {
      pos: selection.to,
      above: false,
      strictSide: false,
      create(view: EditorView) {
        let currentAbortController: AbortController | null = null;
        let isSubmitting = false;

        const dom = document.createElement("div");
        dom.className =
          "bg-popover text-popover-foreground z-50 rounded-sm border border-input p-2 shadow-md flex flex-col gap-2 text-sm";

        const form = document.createElement("form");
        form.className = "flex flex-col gap-2";

        const input = document.createElement("input");
        input.type = "text";
        input.placeholder = "Edit selected code";
        input.className =
          "bg-transparent border-none outline-none px-2 py-1 font-sans w-100";
        input.autofocus = true;

        const buttonContainer = document.createElement("div");
        buttonContainer.className = "flex items-center justify-between gap-2";

        const cancelButton = document.createElement("button");
        cancelButton.type = "button";
        cancelButton.textContent = "Cancel";
        cancelButton.className =
          "font-sans p-1 px-2 text-muted-foreground hover:text-foreground hover:bg-foreground/10 rounded-sm";
        cancelButton.onclick = () => {
          if (currentAbortController) {
            currentAbortController.abort();
            currentAbortController = null;
          }
          view.dispatch({
            effects: showQuickEditEffect.of(false),
          });
        };

        const submitButton = document.createElement("button");
        submitButton.type = "submit";
        submitButton.textContent = "Submit";
        submitButton.className =
          "font-sans p-1 px-2 text-muted-foreground hover:text-foreground hover:bg-foreground/10 rounded-sm";

        form.onsubmit = async (e) => {
          e.preventDefault();

          if (isSubmitting) return;

          const instruction = input.value.trim();
          if (!instruction) return;

          const currentSelection = view.state.selection.main;
          if (currentSelection.empty) return;

          const selectedCode = view.state.doc.sliceString(
            currentSelection.from,
            currentSelection.to
          );
          const fullCode = view.state.doc.toString();

          isSubmitting = true;
          submitButton.disabled = true;
          submitButton.textContent = "Editing...";

          const abortController = new AbortController();
          currentAbortController = abortController;

          try {
            const editedCode = await fetcher(
              {
                selectedCode,
                fullCode,
                instruction,
              },
              abortController.signal
            );

            if (abortController.signal.aborted) {
              return;
            }

            if (editedCode) {
              // Ensure selection bounds are still valid within doc length
              const docLength = view.state.doc.length;
              if (
                currentSelection.from <= docLength &&
                currentSelection.to <= docLength
              ) {
                view.dispatch({
                  changes: {
                    from: currentSelection.from,
                    to: currentSelection.to,
                    insert: editedCode,
                  },
                  selection: { anchor: currentSelection.from + editedCode.length },
                  effects: showQuickEditEffect.of(false),
                });
              }
            } else {
              submitButton.disabled = false;
              submitButton.textContent = "Submit";
            }
          } catch {
            if (!abortController.signal.aborted) {
              submitButton.disabled = false;
              submitButton.textContent = "Submit";
            }
          } finally {
            if (currentAbortController === abortController) {
              currentAbortController = null;
            }
            isSubmitting = false;
          }
        };

        buttonContainer.appendChild(cancelButton);
        buttonContainer.appendChild(submitButton);

        form.appendChild(input);
        form.appendChild(buttonContainer);

        dom.appendChild(form);

        setTimeout(() => {
          input.focus();
        }, 0);

        return {
          dom,
          destroy() {
            if (currentAbortController) {
              currentAbortController.abort();
              currentAbortController = null;
            }
          },
        };
      },
    },
  ];
};

const quickEditTooltipField = StateField.define<readonly Tooltip[]>({
  create(state) {
    return createQuickEditTooltip(state);
  },

  update(tooltips, transaction) {
    if (transaction.docChanged || transaction.selection) {
      return createQuickEditTooltip(transaction.state);
    }
    for (const effect of transaction.effects) {
      if (effect.is(showQuickEditEffect)) {
        return createQuickEditTooltip(transaction.state);
      }
    }
    return tooltips;
  },
  provide: (field) => showTooltip.computeN(
    [field],
    (state) => state.field(field),
  ),
});

const quickEditKeymap = keymap.of([
  {
    key: "Mod-k",
    run: (view) => {
      const selection = view.state.selection.main;
      if (selection.empty) {
        return false;
      }

      view.dispatch({
        effects: showQuickEditEffect.of(true),
      });
      return true;
    },
  },
]);

export const quickEdit = (_fileName: string) => [
  quickEditState,
  quickEditTooltipField,
  quickEditKeymap,
  quickEditResizePlugin,
];
