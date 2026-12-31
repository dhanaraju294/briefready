import { Component, type ErrorInfo, type ReactNode } from "react";
import { DRAFT_KEY, browserStorage } from "../../state/storage";
import { Button } from "./primitives";

interface State {
  readonly failed: boolean;
}

/**
 * Last line of defence for a rendering error. The draft is saved as the user works, so the
 * fallback offers to try again with it, or to start over without it if the saved draft is
 * what breaks the screen. Nothing about the error is sent anywhere.
 */
export class ErrorBoundary extends Component<{ readonly children: ReactNode }, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("BriefReady screen error", error, info.componentStack);
  }

  private startOver = (): void => {
    browserStorage()?.removeItem(DRAFT_KEY);
    window.location.reload();
  };

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="mx-auto flex min-h-dvh max-w-[560px] flex-col justify-center gap-5 px-6 py-16">
        <h1 className="font-serif text-[26px] text-ink">This screen stopped working</h1>
        <p className="text-[15px] leading-relaxed text-ink-2">
          Your draft is saved in this browser. Try again to reopen it. If the same thing happens, start over: this clears the saved draft on this device only.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button variant="primary" onClick={() => this.setState({ failed: false })}>
            Try again
          </Button>
          <Button onClick={this.startOver}>Start over</Button>
        </div>
      </main>
    );
  }
}
