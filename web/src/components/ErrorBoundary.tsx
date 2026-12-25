import { Component, type ReactNode } from 'react';
import { CenteredState, Shell } from './Shell';
import { Button, Notice } from './ui';

/**
 * Where a screen breaks, a way back instead of an empty page: an installed app has no reload button. It goes around
 * everything, so what it shows can't lean on the app's own state.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown; broken: boolean }> {
  override state = { error: null as unknown, broken: false };

  static getDerivedStateFromError(error: unknown) {
    return { error, broken: true };
  }

  override render() {
    if (!this.state.broken) return this.props.children;
    const { error } = this.state;
    return (
      <div className="pt-safe">
        <Shell>
          <CenteredState title="Something went wrong">
            <p className="text-muted">Reloading usually sorts it out.</p>
            <Button variant="primary" onClick={() => window.location.reload()}>
              Reload
            </Button>
            {/* The address itself may be what broke. */}
            <Button variant="ghost" onClick={() => window.location.assign('/')}>
              Start over
            </Button>
            <Notice>{error instanceof Error ? error.message : String(error)}</Notice>
          </CenteredState>
        </Shell>
      </div>
    );
  }
}
