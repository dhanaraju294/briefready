import { useState } from "react";
import { ClearAllDialog, Header } from "./ui/components/Chrome";
import { PasteScreen } from "./ui/components/PasteScreen";
import { Announcer, Notice, useAnnounce } from "./ui/components/primitives";
import { ReviewScreen } from "./ui/components/ReviewScreen";
import { useSession } from "./ui/useSession";
import { requestTitle } from "./ui/view";

function Shell() {
  const session = useSession();
  const announce = useAnnounce();
  const [confirmClear, setConfirmClear] = useState(false);
  const [justReviewed, setJustReviewed] = useState(false);
  const title = session.revised ? requestTitle(session.revised) : null;

  return (
    <div className="min-h-screen">
      <Header session={session} title={title} onClearAll={() => setConfirmClear(true)} />
      <main id="main">
        {session.notice ? (
          <div className="mx-auto max-w-[1480px] px-4 pt-4 sm:px-6 lg:px-8">
            <Notice onDismiss={session.dismissNotice}>{session.notice}</Notice>
          </div>
        ) : null}
        {session.screen === "review" && session.revised ? (
          <ReviewScreen session={session} focusOnMount={justReviewed} />
        ) : (
          <PasteScreen
            session={session}
            onReviewed={() => {
              setJustReviewed(true);
              announce("Review ready.");
            }}
          />
        )}
      </main>
      <ClearAllDialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        onConfirm={() => {
          setConfirmClear(false);
          session.clearAll();
          announce("Everything was cleared from this device.");
          requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("textarea")?.focus());
        }}
      />
    </div>
  );
}

export function App() {
  return (
    <Announcer>
      <Shell />
    </Announcer>
  );
}
